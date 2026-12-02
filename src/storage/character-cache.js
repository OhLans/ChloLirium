import fs from 'node:fs';
import path from 'node:path';
import storage from 'node-persist';

/** Include file identity: an external tool can replace a PNG while preserving its mtime and size. */
export function getCharacterCacheKey(file, stat = fs.statSync(file, { throwIfNoEntry: false })) {
    return stat ? [file, stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('-') : file;
}

/** Chat files can grow without their directory mtime changing. Read their live sizes and times. */
export function getCharacterListState(file, chatDir) {
    const stat = fs.statSync(file);
    const cardKey = getCharacterCacheKey(file, stat);
    let chatSize = 0, dateLastChat = 0;
    if (fs.existsSync(chatDir)) {
        for (const chat of fs.readdirSync(chatDir)) {
            const entry = fs.statSync(path.join(chatDir, chat), { throwIfNoEntry: false });
            if (!entry) continue;
            chatSize += entry.size;
            dateLastChat = Math.max(dateLastChat, entry.mtimeMs);
        }
    }
    return { cardKey, dateAdded: stat.ctimeMs, chatSize, dateLastChat };
}

export class CharacterDiskCache {
    #ready;
    #interval;
    syncQueue = new Set();

    constructor(directory, allProfiles, enabled) {
        this.directory = directory;
        this.allProfiles = allProfiles;
        this.enabled = enabled;
    }

    get cachePath() { return this.directory(); }
    get hashedKeys() { return fs.readdirSync(this.cachePath); }

    /** All concurrent first readers wait for the same initialization. Retry after a failed init. */
    instance() {
        return this.#ready ??= this.#open().catch(error => {
            this.#ready = undefined;
            throw error;
        });
    }

    async #open() {
        const cache = storage.create({ dir: this.cachePath, ttl: false, forgiveParseErrors: true, expiredInterval: 0, maxFileDescriptors: 100 });
        await cache.init();
        this.#interval = setInterval(async () => {
            if (!this.syncQueue.size) return;
            this.syncQueue.clear();
            try {
                await this.verify(await this.allProfiles());
            } catch (err) {
                console.warn('Could not refresh the character cache', err);
            }
        }, 5 * 60 * 1000);
        this.#interval.unref();
        return cache;
    }

    /** Requires a complete profile list. Only derived SHA-256 files in this cache can be retired. */
    async verify(profiles) {
        if (!this.enabled) return;
        try {
            const cache = await this.instance();
            // Snapshot candidates first: leave cache files created during the scan for a later pass.
            const candidates = new Set(this.hashedKeys.filter(key => /^[a-f0-9]{64}$/.test(key)));
            if (!candidates.size) return;
            for (const profile of profiles) {
                for (const entry of await fs.promises.readdir(profile.characters, { withFileTypes: true })) {
                    if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.png') {
                        const key = getCharacterCacheKey(path.join(profile.characters, entry.name));
                        candidates.delete(path.basename(cache.getDatumPath(key)));
                    }
                }
            }
            // removeItem expects the *original* key and hashes it. These are already cache filenames.
            for (const name of candidates) await fs.promises.rm(path.join(this.cachePath, name), { force: true });
        } catch (error) {
            console.error('Could not verify the character cache', error);
        }
    }

    dispose() { clearInterval(this.#interval); }
}
