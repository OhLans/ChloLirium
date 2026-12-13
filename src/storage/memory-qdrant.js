import { Buffer } from 'node:buffer';
import { digest } from './chat-recall.js';

// Fixed loopback endpoint. Never send text, API keys, or filenames to the vector store.
const root = 'http://127.0.0.1:6333/collections';
async function request(path, signal, method = 'GET', body) {
    const response = await fetch(path ? root + '/' + path : root, { signal, redirect: 'error', method,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (response.status === 404 && (method === 'GET' || path.endsWith('/points/count'))) return null;
    if (!response.ok) throw new Error('Local Qdrant unavailable');
    return (await response.json()).result;
}

export async function qdrantStatus() {
    try {
        return { connected: Array.isArray((await request('', AbortSignal.timeout(1500)))?.collections) };
    } catch {
        return { connected: false };
    }
}

export function qdrantIndex(directory, owner, provider) {
    const collection = 'chlo_' + digest(JSON.stringify([directory, owner, provider])).slice(0, 32);
    const archive = (file, keys) => digest(JSON.stringify([file, keys]));
    const batchFilter = batch => ({ must: [{ key: 'batch', match: { value: batch } }] });
    async function countBatch(batch, signal) {
        const result = await request(collection + '/points/count', signal, 'POST', { filter: batchFilter(batch), exact: true });
        return result?.count ?? 0;
    }
    function count(file, keys, signal) {
        return countBatch(archive(file, [...keys].sort()), signal);
    }
    async function prepare(file, entries, signal) {
        const keys = Object.keys(entries).sort();
        if (!keys.length) return;
        const batch = archive(file, keys);
        const size = Buffer.from(entries[keys[0]], 'base64').length / 4;
        if (!await request(collection, signal)) {
            await request(collection, signal, 'PUT', { vectors: { size, distance: 'Cosine' } });
        }
        if (await countBatch(batch, signal) === keys.length) return;
        for (let i = 0; i < keys.length; i += 64) {
            const points = keys.slice(i, i + 64).map(key => {
                const bytes = Buffer.from(entries[key], 'base64');
                const vector = Array.from({ length: size }, (_, j) => bytes.readFloatLE(j * 4));
                const id = digest(batch + key).slice(0, 32).replace(/(.{8})(.{4})(.{4})(.{4})(.+)/, '$1-$2-$3-$4-$5');
                return { id, vector, payload: { batch, key, file: digest(file) } };
            });
            await request(collection + '/points?wait=true', signal, 'PUT', { points });
        }
        await request(collection + '/points/delete?wait=true', signal, 'POST', { filter: {
            must: [{ key: 'file', match: { value: digest(file) } }], must_not: batchFilter(batch).must,
        } });
    }
    async function search(file, entries, vector, signal) {
        const batch = archive(file, Object.keys(entries).sort());
        const result = await request(collection + '/points/query', signal, 'POST', {
            query: Array.from(vector), limit: 32, with_payload: true,
            filter: batchFilter(batch),
        });
        if (!result.points?.length) throw new Error('Chapter not yet indexed');
        const scores = new Map(result.points.map(row => [row.payload.key, row.score]));
        return key => scores.get(key) ?? 0;
    }
    return { prepare, search, count };
}
