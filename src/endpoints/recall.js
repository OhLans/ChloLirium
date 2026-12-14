import { saveLorebookPlan } from '../storage/memory-lorebooks.js';
import { assistantState } from '../storage/memory-assistant.js';
import { personalMemory } from '../storage/damon-memory.js';
import { qdrantIndex, qdrantStatus } from '../storage/memory-qdrant.js';
import { createChapter, snapshotDigest } from '../storage/memory-chapters.js';
import path from 'node:path';
import express from 'express';
import { storyCatalog, isRecallFile, listRecallFiles, MAX_FULL_RECALL_LENGTH, readRecallBatch, readRecallChat, recallDirectory, recallSource, recallWordMatcher, resolveRecallSource } from '../storage/chat-recall.js';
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

function handle(action, allowFrontend = false) {
    return async (request, response) => {
        response.set('Cache-Control', 'no-store');
        if (!request.body || typeof request.body !== 'object') return response.sendStatus(400);
        const directories = request.user.directories;
        const body = request.body;
        const controller = new AbortController();
        const signal = controller.signal;
        response.once('close', () => controller.abort());
        try {
            const frontend = allowFrontend && body.scope === 'frontend';
            const directory = frontend ? null : await recallDirectory(directories, body.avatar);
            if (!frontend && !directory) return response.sendStatus(404);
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

router.post('/lorebooks', handle((body, { directories, directory }) => saveLorebookPlan(directory, directories.worlds, body), true));

router.post('/assistant', handle((body, { directories }) => assistantState(directories.root, body), true));

router.post('/personal', handle((body, { directories, directory }) =>
    personalMemory(directories.root, body, () => savedScope(body, directory)), true));

router.post('/qdrant', handle(() => qdrantStatus()));

router.post('/chapter', handle((body, { directory }) => createChapter(directory, body)));

router.post('/check', handle(async (body, { directory, signal }) => {
    const scope = await savedScope(body, directory);
    if (!Array.isArray(body.ranges) || body.ranges.length > 64) return 400;
    const valid = [];
    for (const [i, range] of body.ranges.entries()) {
        signal.throwIfAborted();
        if (!scope?.links.has(range?.file)) continue;
        const snapshot = await readRecallChat(directory, range.file);
        if (snapshot?.ids.includes(scope.links.get(range.file)) && range.digest && snapshotDigest(snapshot, range.start, range.end) === range.digest) valid.push(i);
    }
    return { valid };
}));

router.post('/scene', handle(async (body, { directory }) => {
    const range = body.range;
    const scope = await savedScope(body, directory);
    if (!scope?.links.has(range?.file) || !range.digest) return 404;
    const snapshot = await readRecallChat(directory, range.file);
    if (!snapshot?.ids.includes(scope.links.get(range.file)) || snapshotDigest(snapshot, range.start, range.end) !== range.digest) return 404;
    const turns = [];
    let length = 0;
    for (let index = range.start; index <= range.end; index++) {
        const row = snapshot.messages[index];
        if (!row || row.carry) continue;
        length += row.text.length;
        if (length > 1000000) return 413;
        turns.push({ index, speaker: row.name, text: row.text });
    }
    return { turns };
}));

router.post('/chats', handle(async (body, { directory, signal }) => {
    if (body.scopeOnly === true) {
        if (!isRecallFile(body.file)) return 400;
        const snapshot = await readRecallChat(directory, body.file, true);
        return { saved: snapshot?.scope ?? null, memory: snapshot?.memory, summaries: snapshot?.summaries };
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
    return { integrity: current.integrity, links, mode: scope.automatic, embedding: scope.embedding, qdrant: scope.qdrant === true };
}

// A chapter read must use the active chat's saved link and the same chapter
// identity the reader saw. Never substitute search results for missing text.
router.post('/transcript', handle(async (body, { directory }) => {
    const { chapter, range, integrity, identity } = body;
    const scope = await savedScope(body, directory);
    if (!scope || !integrity || scope.integrity !== integrity || !identity || scope.links.get(chapter) !== identity) return 404;
    const snapshot = await readRecallChat(directory, chapter);
    if (!snapshot?.ids.includes(identity)) return 404;
    return storyTurns(snapshot, range);
}));

// Explicit read-only Damon lookups do not create or bypass links for
// automatic recall, scene injection, embeddings, or any writing operation.
router.post('/story-catalog', handle((body, { directories, signal }) =>
    body.scope === 'frontend' ? storyCatalog(directories, signal) : 400, true));

router.post('/story-read', handle(async ({ file, identity, range, settingsOnly }, { directory }) => {
    const snapshot = await readRecallChat(directory, file, settingsOnly === true);
    if (!identity || !snapshot?.ids.includes(identity)) return 404;
    if (settingsOnly === true) {
        const { auto, interval, remind, book } = snapshot.summaries ?? {};
        const { budget, threshold, flashbacks, flashbook } = snapshot.memory ?? {};
        const { automatic, qdrant } = snapshot.scope ?? {};
        const values = { auto, interval, remind, book, budget, threshold, flashbacks, flashbook, automatic, qdrant };
        return { settings: Object.fromEntries(Object.entries(values).filter(([, value]) =>
            ['number', 'boolean'].includes(typeof value) || typeof value === 'string' && value.length < 512)) };
    }
    return storyTurns(snapshot, range);
}));

function storyTurns(snapshot, range) {
    const { start, end } = range ?? { start: 0, end: snapshot.messages.length - 1 };
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= snapshot.messages.length) return 416;
    const turns = [];
    for (let index = start; index <= end; index++) {
        const row = snapshot.messages[index];
        if (!row || row.carry) continue;
        turns.push({ index, speaker: row.name, user: row.role === 'user', text: row.text });
    }
    return { turns };
}

function isCurrent(directory, file, snapshot) {
    return async () => (await readRecallChat(directory, file, true))?.revision === snapshot.revision;
}

function chapterIndexes(scope, directory, directories) {
    const provider = scope.mode === 'meaning' && resolveProvider(directories, scope.embedding);
    const owner = path.basename(directory);
    const index = provider && recallVectorIndex({ vectorsDirectory: directories.vectors, owner, provider });
    const remote = index && scope.qdrant && qdrantIndex(directories.vectors, owner, provider.key);
    return { index, remote };
}

// Only the active chat's saved links may be inspected. Include unavailable
// links in the denominator so a missing chapter cannot yield an all-clear.
router.post('/index-status', handle(async (body, { directory, directories, signal }) => {
    const scope = await savedScope(body, directory);
    if (!scope?.links.size || scope.mode !== 'meaning') return { chapters: [] };
    const { index, remote } = chapterIndexes(scope, directory, directories);
    // Keep an unresponsive loopback service from costing one timeout per link.
    const checkSignal = remote ? boundedSignal(signal, 3500) : signal;
    const chapters = [];
    for (const [file, identity] of scope.links) {
        signal.throwIfAborted();
        try {
            const snapshot = await readRecallChat(directory, file);
            if (!snapshot?.ids.includes(identity)) {
                chapters.push({ file, state: 'unavailable' });
                continue;
            }
            const result = index ? await index.status(file, snapshot, remote, checkSignal) : { state: 'provider' };
            chapters.push({ file, ...result });
        } catch {
            signal.throwIfAborted();
            chapters.push({ file, state: checkSignal.aborted ? 'offline' : 'error' });
        }
    }
    return { chapters, qdrant: scope.qdrant };
}));

router.post('/prepare', handle(async (body, { directory, directories, signal }) => {
    const scope = await savedScope(body, directory);
    if (!scope?.links.size || !['words', 'meaning'].includes(scope.mode)) return { ready: false };
    const { index, remote } = chapterIndexes(scope, directory, directories);
    let ready = scope.mode === 'words' || !!index;
    let qdrant = Boolean(remote);
    let found = 0;
    for await (const { file, snapshot } of readRecallBatch(directory, [...scope.links.keys()], false, signal)) {
        if (!snapshot.ids.includes(scope.links.get(file))) continue;
        found++;
        if (index && snapshot.passages.length) {
            try {
                const current = isCurrent(directory, file, snapshot);
                const entries = await index.prepare(file, snapshot, signal, current);
                if (qdrant && await current()) {
                    try {
                        await remote.prepare(file, entries, boundedSignal(signal, 30_000));
                    } catch {
                        signal.throwIfAborted();
                        qdrant = false;
                    }
                }
            } catch {
                signal.throwIfAborted();
                ready = false;
            }
        }
    }
    return { ready: ready && found === scope.links.size, qdrant };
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

// Preserve the strongest matches. Fill the rest from different parts of
// the conversation so long replies cannot crowd out the other speaker.
function conversationSamples(file, snapshot, matches) {
    const chosen = matches.slice(0, 3);
    const used = new Set(chosen.map(row => row.index));
    const remaining = 6 - chosen.length;
    for (let i = 0; i < remaining; i++) {
        const target = i * (snapshot.messages.length - 1) / (remaining - 1);
        const users = chosen.filter(row => row.role === 'user').length;
        let best, distance = Infinity;
        for (const passage of snapshot.passages) {
            if (used.has(passage.index)) continue;
            const user = snapshot.messages[passage.index].role === 'user';
            const overrepresented = user ? users * 2 > chosen.length : users * 2 < chosen.length;
            const cost = Math.abs(passage.index - target) + (overrepresented ? snapshot.messages.length : 0);
            if (cost < distance) {
                best = passage;
                distance = cost;
            }
        }
        if (!best) break;
        used.add(best.index);
        chosen.push(matches.find(row => row.index === best.index) ?? { ...recallSource(file, snapshot, best), reason: 'Chapter sample' });
    }
    return chosen.sort((a, b) => a.index - b.index);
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
    let files = linked ? [...(scope?.links.keys() ?? [])] : await listRecallFiles(directory);
    if (linked && !automatic && body.chapter) files = files.filter(file => file === body.chapter);
    if (!files.length || (automatic && mode !== 'words' && mode !== 'meaning')) return { results: [] };

    const embeddingProvider = mode === 'meaning' ? resolveProvider(directories, automatic ? scope.embedding : body.embedding) : null;
    const meaningSignal = automatic ? boundedSignal(signal, scope?.qdrant ? 1100 : 650) : signal;
    let meaning = embeddingProvider && recallEmbeddingSearch({
        vectorsDirectory: directories.vectors, owner: path.basename(directory), provider: embeddingProvider,
        query: automatic ? query.slice(-2000) : query, automatic, signal: meaningSignal, qdrant: scope?.qdrant,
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
            if (score > 0) addResult(best, { ...recallSource(file, snapshot, passage), score, reason: word.score && hasMeaning ? 'Keywords and meaning' : word.score ? 'Keyword match' : 'Semantic match', key: passage.key }, limit);
        }
        // A request for a chapter recap often contains no distinctive search terms.
        if (linked && !automatic && body.chapter && body.overview && snapshot.passages.length) {
            if (body.overview === 'conversation') {
                const samples = conversationSamples(file, snapshot, best);
                return { results: samples.map(({ score, key, ...source }) => source), fallback, missingLinks: 0 };
            }
            const count = Math.min(6, snapshot.passages.length);
            for (let i = 0; i < count; i++) {
                const passage = snapshot.passages[Math.round(i * (snapshot.passages.length - 1) / Math.max(1, count - 1))];
                addResult(best, { ...recallSource(file, snapshot, passage), score: 0, reason: 'Chapter sample', key: passage.key }, limit);
            }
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
