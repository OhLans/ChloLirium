import path from 'node:path';
import { Buffer } from 'node:buffer';

/** Process-local LRU for derived summaries and validated listing text. Never used to decide writes.
 * Callers stat the file on every read so external edits and atomic replacements are visible.
 * Consumers must not mutate returned summaries. Keys include the full user directory.
 */
export class FileSummaryCache {
    #entries = new Map();
    #bytes = 0;

    constructor(maxEntries = 512, maxBytes = 8 * 1024 * 1024) {
        this.maxEntries = maxEntries;
        this.maxBytes = maxBytes;
    }

    #stamp(stat) {
        return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
    }

    get(file, stat) {
        const key = path.resolve(file);
        const entry = this.#entries.get(key);
        if (!entry) return undefined;
        this.#entries.delete(key);
        if (entry.stamp !== this.#stamp(stat)) {
            this.#bytes -= entry.bytes;
            return undefined;
        }
        this.#entries.set(key, entry);
        return entry.value;
    }

    set(file, stat, value) {
        const key = path.resolve(file);
        const old = this.#entries.get(key);
        if (old) {
            this.#entries.delete(key);
            this.#bytes -= old.bytes;
        }
        const bytes = Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value)) + Buffer.byteLength(key);
        if (bytes > this.maxBytes || !this.maxEntries) return;
        this.#entries.set(key, { value, bytes, stamp: this.#stamp(stat) });
        this.#bytes += bytes;
        while (this.#entries.size > this.maxEntries || this.#bytes > this.maxBytes) {
            const oldest = this.#entries.keys().next().value;
            this.#bytes -= this.#entries.get(oldest).bytes;
            this.#entries.delete(oldest);
        }
    }
}
