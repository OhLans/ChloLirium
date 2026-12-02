import fs from 'node:fs';
import { Worker } from 'node:worker_threads';
import { sync as writeFileAtomicSync } from 'write-file-atomic';

// Only paths/options wait in the queue. Decode at most one full image at a time.
let tail = Promise.resolve();
let worker = null, idleTimer = null, active = null;
const pending = new Map();

function encode(job) {
    clearTimeout(idleTimer);
    if (!worker) {
        const current = new Worker(new URL('./thumbnail-worker.js', import.meta.url));
        worker = current;
        const stopped = error => {
            if (worker !== current) return;
            worker = null;
            active?.reject(error);
            active = null;
        };
        current.on('error', stopped);
        current.on('exit', code => stopped(new Error('Thumbnail worker exited: ' + code)));
        current.on('message', result => {
            if (worker !== current || !active) return;
            const request = active;
            active = null;
            if (result?.error) request.reject(new Error(result.error));
            else request.resolve(result);
            current.unref();
            idleTimer = setTimeout(() => {
                if (worker === current && !active) {
                    worker = null;
                    void current.terminate();
                }
            }, 15000).unref();
        });
    }
    worker.ref();
    return new Promise((resolve, reject) => {
        active = { resolve, reject };
        worker.postMessage(job);
    });
}

function sameFile(a, b) {
    return b && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

export function hasCurrentThumbnail(inputStat, output) {
    if (!inputStat) return false;
    const cache = fs.statSync(output, { throwIfNoEntry: false });
    return Boolean(cache && cache.size > 0 && Math.max(inputStat.mtimeMs, inputStat.ctimeMs) <= cache.ctimeMs);
}

export function removeThumbnail(output) {
    pending.delete(output);
    fs.rmSync(output, { force: true });
}

/** Paths are resolved by the authenticated caller. Only the server thread commits a still-current result. */
export function createThumbnail(input, output, stat, options) {
    const existing = pending.get(output);
    if (existing && sameFile(stat, existing.stat)) return existing.result;
    const entry = { stat, result: null };
    pending.set(output, entry);
    const isCurrent = () => pending.get(output) === entry && sameFile(stat, fs.statSync(input, { throwIfNoEntry: false }));
    entry.result = tail.then(async () => {
        if (!isCurrent()) return null;
        const encoded = await encode({ input, ...options });
        if (!encoded || !isCurrent()) return null;
        writeFileAtomicSync(output, encoded.pixels);
        return encoded.aspectRatio;
    }).finally(() => {
        if (pending.get(output) === entry) pending.delete(output);
    });
    tail = entry.result.catch(() => {});
    return entry.result;
}
