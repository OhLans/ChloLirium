import path from 'node:path';
import express from 'express';
import { isRecallFile, listRecallFiles, MAX_FULL_RECALL_LENGTH, readRecallBatch, readRecallChat, recallDirectory, recallSource, recallWordMatcher, resolveRecallSource } from '../storage/chat-recall.js';
import { recallEmbeddingSearch, recallVectorIndex } from '../storage/recall-vectors.js';
import { getConfigValue } from '../util.js';
import { getTransformersBatchVector } from '../vectors/embedding.js';
import { getOpenAIBatchVector } from '../vectors/openai-vectors.js';

export const router = express.Router();

function boundedSignal(parent, timeout) {
    const controller = new AbortController();
    for (const signal of [parent, AbortSignal.timeout(timeout)]) {
        if (signal.aborted) {
            controller.abort(signal.reason);
            break;
        }
        signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true, signal: controller.signal });
    }
    return controller.signal;
}

function resolveProvider(directories, config) {
    if (config?.source === 'transformers') {
        const model = getConfigValue('extensions.models.embedding', 'Xenova/all-mpnet-base-v2') || 'Xenova/all-mpnet-base-v2';
        return {
            key: 'local:' + model,
            embed: (texts, signal) => getTransformersBatchVector(texts, signal),
        };
    }

    const source = config?.source;
    if (source !== 'openai' && source !== 'openrouter') return null;
    const fallback = source === 'openai' ? 'text-embedding-ada-002' : 'openai/text-embedding-3-large';
    const model = typeof config.model === 'string' && config.model.length <= 160 ? config.model.trim() || fallback : fallback;
    return {
        key: source + ':' + model,
        embed: (texts, signal) => getOpenAIBatchVector(texts, source, directories, model, null, boundedSignal(signal, 25_000)),
    };
}

function handle(action) {
    return async (request, response) => {
        response.set('Cache-Control', 'no-store');
        if (!request.body || typeof request.body !== 'object') return response.sendStatus(400);
        const directories = request.user.directories;
        const body = request.body;
        const controller = new AbortController();
        const signal = controller.signal;
        response.once('close', () => controller.abort());
        try {
            const directory = await recallDirectory(directories, body.avatar);
            if (!directory) return response.sendStatus(404);
            const outcome = await action(body, { directories, directory, signal });
            if (signal.aborted) return;
            if (typeof outcome === 'number') return response.sendStatus(outcome);
            return response.json(outcome);
        } catch (error) {
            if (signal.aborted) return;
            console.warn('Recall request failed:', error.code ?? error.name);
            return response.sendStatus(500);
        }
    };
}

router.post('/chats', handle(async (body, { directory, signal }) => {
    if (body.scopeOnly === true) {
        if (!isRecallFile(body.file)) return 400;
        return { saved: (await readRecallChat(directory, body.file, true))?.scope ?? null };
    }
    const chats = [];
    for await (const { file, snapshot } of readRecallBatch(directory, await listRecallFiles(directory), true, signal)) {
        chats.push({ file, identity: snapshot.ids[0], matches: snapshot.ids });
    }
    return { chats };
}));

async function savedScope(body, directory) {
    if (!isRecallFile(body.file)) return null;
    const current = await readRecallChat(directory, body.file, true);
    const scope = current?.scope;
    if (scope?.file !== body.file || scope.avatar !== body.avatar || !Array.isArray(scope.links)) return null;
    const links = new Map();
    for (const ref of scope.links) {
        if (isRecallFile(ref?.file) && ref.file !== body.file && typeof ref.identity === 'string') links.set(ref.file, ref.identity);
    }
    return { links, mode: scope.automatic, embedding: scope.embedding };
}

function isCurrent(directory, file, snapshot) {
    return async () => (await readRecallChat(directory, file, true))?.revision === snapshot.revision;
}

router.post('/prepare', handle(async (body, { directory, directories, signal }) => {
    const scope = await savedScope(body, directory);
    if (!scope?.links.size || !['words', 'meaning'].includes(scope.mode)) return { ready: false };
    const provider = scope.mode === 'meaning' && resolveProvider(directories, scope.embedding);
    const index = provider && recallVectorIndex({ vectorsDirectory: directories.vectors, owner: path.basename(directory), provider });
    for await (const { file, snapshot } of readRecallBatch(directory, [...scope.links.keys()], false, signal)) {
        if (!snapshot.ids.includes(scope.links.get(file))) continue;
        if (index && snapshot.passages.length) {
            try {
                await index.prepare(file, snapshot, signal, isCurrent(directory, file, snapshot));
            } catch {
                return { ready: false };
            }
        }
    }
    return { ready: scope.mode === 'words' || !!index };
}));

function addResult(best, entry, limit) {
    if (best.length === limit && best.at(-1).score > entry.score) return;
    const same = best.find(item => item.key === entry.key || (item.file === entry.file && item.index === entry.index));
    if (same?.score >= entry.score) return;
    if (same) best.splice(best.indexOf(same), 1);
    best.push(entry);
    best.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file, undefined, { numeric: true }) || a.index - b.index);
    if (best.length > limit) best.pop();
}

async function beforeDeadline(run, signal) {
    signal.throwIfAborted();
    let onAbort;
    const stopped = new Promise((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
        return await Promise.race([run(), stopped]);
    } finally {
        signal.removeEventListener('abort', onAbort);
    }
}

function recentCue(value, limit) {
    if (typeof value !== 'string') return '';
    return value.trim().slice(-limit).trim();
}

router.post('/search', handle(async (body, { directory, directories, signal }) => {
    const automatic = body.automatic === true;
    const query = recentCue(body.query, automatic ? 12_000 : 2000);
    if (!query) return { results: [] };

    const linked = automatic || body.linked === true;
    const scope = linked ? await savedScope(body, directory) : null;
    const mode = automatic ? scope?.mode : body.mode;
    const files = linked ? [...(scope?.links.keys() ?? [])] : await listRecallFiles(directory);
    if (!files.length || (automatic && mode !== 'words' && mode !== 'meaning')) return { results: [] };

    const embeddingProvider = mode === 'meaning' ? resolveProvider(directories, automatic ? scope.embedding : body.embedding) : null;
    const meaningSignal = automatic ? boundedSignal(signal, 320) : signal;
    let meaning = embeddingProvider && recallEmbeddingSearch({
        vectorsDirectory: directories.vectors, owner: path.basename(directory), provider: embeddingProvider,
        query: automatic ? query.slice(-2000) : query, automatic, signal: meaningSignal,
    });
    let fallback = mode === 'meaning' && !meaning;
    const scoreWords = recallWordMatcher(query, automatic);
    const best = [];
    const limit = automatic ? 8 : 16;
    let matchedChats = 0;
    for await (const { file, snapshot } of readRecallBatch(directory, files, false, signal)) {
        if (linked && !snapshot.ids.includes(scope.links.get(file))) continue;
        matchedChats++;
        let scoreMeaning = () => 0;
        if (meaning && snapshot.passages.length) {
            try {
                scoreMeaning = await beforeDeadline(() => meaning(file, snapshot, isCurrent(directory, file, snapshot)), meaningSignal);
            } catch {
                if (signal.aborted) break;
                fallback = true;
                meaning = null;
            }
        }

        for (const passage of snapshot.passages) {
            const word = scoreWords(passage.words);
            const similarity = scoreMeaning(passage.key);
            // Automatic recall is deliberately stricter and can fall back to words.
            const hasMeaning = automatic
                ? similarity >= 0.76 || (similarity >= 0.63 && word.matched >= 2)
                : similarity >= 0.38;
            const score = Math.max(word.score, hasMeaning ? Math.min(0.95, similarity * 0.88 + word.matched * 0.025) : 0);
            if (score > 0) addResult(best, { ...recallSource(file, snapshot, passage), score, key: passage.key }, limit);
        }
    }
    return {
        results: best.map(({ score, key, ...source }) => source),
        fallback,
        missingLinks: linked ? files.length - matchedChats : 0,
    };
}));

router.post('/source', handle(async (body, { directory }) => {
    if (!isRecallFile(body.source?.file)) return 400;
    const result = await resolveRecallSource(directory, body.source, body.full === true);
    if (!result) return 404;
    if (body.forReply && result.text.length > MAX_FULL_RECALL_LENGTH) return 413;
    return result;
}));
