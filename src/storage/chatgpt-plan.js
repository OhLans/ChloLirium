import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import lockfile from 'proper-lockfile';
import writeFileAtomic from 'write-file-atomic';
import { DEFAULT_USER } from '../constants.js';

// Keep credentials outside all downloadable profile directories and exports.
// The built-in, single-user profile gets a new creation timestamp at startup.
export function planFile(user) {
    const { handle, created } = user.profile;
    const owner = JSON.stringify([handle, user.profile === DEFAULT_USER ? 'local' : created]);
    const name = createHash('sha256').update(owner).digest('hex') + '.json';
    return path.join(path.dirname(path.resolve(user.directories.root)), '.chatgpt', name);
}

export async function readPlan(file) {
    try {
        return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return { accounts: [] };
    }
}

// Serialize rotating refresh tokens across tabs and local server processes.
// The lock ends before inference, even for long answers.
export async function withPlan(file, action) {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const release = await lockfile.lock(file, {
        realpath: false, stale: 60000,
        retries: { retries: 48, minTimeout: 40, maxTimeout: 500 },
    });
    try {
        const data = await readPlan(file);
        const save = () => writeFileAtomic(file, JSON.stringify(data), { mode: 0o600 });
        if (!data.host) {
            data.host = 'urn:uuid:' + randomUUID();
            await save();
        }
        return await action(data, save);
    } finally {
        await release();
    }
}
