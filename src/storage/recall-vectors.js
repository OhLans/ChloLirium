import { qdrantIndex } from './memory-qdrant.js';
import { Buffer } from 'node:buffer';
import { lstat, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import writeFileAtomic from 'write-file-atomic';
import { digest } from './chat-recall.js';
import { FileSummaryCache } from './file-summary-cache.js';

const cache = new FileSummaryCache(48, 48 * 1024 * 1024);
const jobs = new Map();

function chatIndexPath(vectorsDirectory, owner, file) {
    return path.join(vectorsDirectory, 'chlo-recall-v1', digest(owner), digest(file));
}

export async function removeRecallVectors(vectorsDirectory, owner, file) {
    await rm(chatIndexPath(vectorsDirectory, owner, file), { force: true, recursive: true });
}

function normalize(vector) {
    if (!Array.isArray(vector) || !vector.length || vector.length > 8192 || vector.some(value => !Number.isFinite(value))) throw new Error('Invalid embedding');
    const length = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    if (!Number.isFinite(length) || !length) throw new Error('Empty embedding');
    return Float32Array.from(vector, value => value / length);
}

function pack(vector) {
    const bytes = Buffer.alloc(vector.length * 4);
    for (let i = 0; i < vector.length; i++) bytes.writeFloatLE(vector[i], i * 4);
    return bytes.toString('base64');
}

function similarity(encoded, vector) {
    if (typeof encoded !== 'string') return 0;
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length !== vector.length * 4) return 0;
    let score = 0;
    for (let i = 0; i < vector.length; i++) score += bytes.readFloatLE(i * 4) * vector[i];
    return Number.isFinite(score) ? score : 0;
}

async function load(file) {
    try {
        const stat = await lstat(file);
        if (!stat.isFile()) return null;
        const cached = cache.get(file, stat);
        if (cached) return cached;
        const value = JSON.parse(await readFile(file, 'utf8'));
        cache.set(file, stat, value);
        return value;
    } catch (error) {
        if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
        return null;
    }
}

export function recallVectorIndex({ vectorsDirectory, owner, provider }) {
    function fileFor(name) {
        return path.join(chatIndexPath(vectorsDirectory, owner, name), digest(provider.key) + '.json');
    }

    async function prepare(file, snapshot, signal, stillCurrent) {
        const indexFile = fileFor(file);
        // Keep only one writer per transcript/model. Automatic recall can use
        // existing vectors while the background update finishes.
        const previous = jobs.get(indexFile) ?? Promise.resolve();
        const job = previous.catch(() => {}).then(async () => {
            signal.throwIfAborted();
            const old = await load(indexFile);
            const next = Object.create(null);
            const missing = new Map();
            for (const { key, text, index } of snapshot.passages) {
                if (typeof old?.[key] === 'string' && old[key].length) next[key] = old[key];
                else missing.set(key, (snapshot.messages[index].name + ': ' + text).trim());
            }
            const entries = Array.from(missing);
            if (!entries.length && Object.keys(old ?? {}).length === Object.keys(next).length) return next;
            for (let i = 0; i < entries.length; i += 32) {
                signal.throwIfAborted();
                const batch = entries.slice(i, i + 32);
                const vectors = await provider.embed(batch.map(([, text]) => text), signal);
                if (vectors.length !== batch.length) throw new Error('Incomplete embedding batch');
                for (let j = 0; j < vectors.length; j++) next[batch[j][0]] = pack(normalize(vectors[j]));
            }
            signal.throwIfAborted();
            if (await stillCurrent()) {
                await mkdir(path.dirname(indexFile), { recursive: true });
                await writeFileAtomic(indexFile, JSON.stringify(next));
                cache.set(indexFile, await lstat(indexFile), next);
            }
            return next;
        });
        jobs.set(indexFile, job);
        try {
            return await job;
        } finally {
            if (jobs.get(indexFile) === job) jobs.delete(indexFile);
        }
    }

    // Inspect the exact set for this transcript and embedding model. This must
    // never embed, upload or repair anything just because a panel was opened.
    async function status(file, snapshot, remote, signal) {
        const keys = new Set(snapshot.passages.map(p => p.key));
        const total = keys.size;
        if (!total) return { state: 'empty', total };
        const indexFile = fileFor(file);
        if (jobs.has(indexFile)) return { state: 'indexing', total };
        const entries = await load(indexFile);
        const local = !!entries && Object.keys(entries).length === total
            && [...keys].every(key => typeof entries[key] === 'string' && entries[key].length > 0);
        if (!local) return { state: 'missing', total };
        if (!remote) return { state: 'indexed', total };
        try {
            const points = await remote.count(file, keys, signal);
            return { state: points === total ? 'indexed' : 'incomplete', points, total };
        } catch {
            signal.throwIfAborted();
            return { state: 'offline', total };
        }
    }

    return { prepare, status, read: file => load(fileFor(file)) };
}

export function recallEmbeddingSearch({ vectorsDirectory, owner, provider, query, automatic, signal, qdrant }) {
    const index = recallVectorIndex({ vectorsDirectory, owner, provider });
    let remote = qdrant && qdrantIndex(vectorsDirectory, owner, provider.key);
    let queryVector;
    return async (file, snapshot, stillCurrent) => {
        signal.throwIfAborted();
        const entries = automatic ? await index.read(file) : await index.prepare(file, snapshot, signal, stillCurrent);
        if (!entries || !snapshot.passages.some(passage => Object.hasOwn(entries, passage.key))) return () => 0;
        queryVector ??= Promise.resolve(provider.embed([query], signal)).then(result => normalize(result[0]));
        const vector = await queryVector;
        if (remote) {
            try {
                return await remote.search(file, entries, vector, signal);
            } catch {
                remote = null;
                signal.throwIfAborted();
            }
        }
        return key => similarity(entries[key], vector);
    };
}
