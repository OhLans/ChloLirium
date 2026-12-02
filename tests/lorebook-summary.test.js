import { jest } from '@jest/globals';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getLorebookSummary } from '../src/storage/lorebook-summary.js';

test('a warm lorebook listing reads no entries; an external replacement refreshes its public metadata', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chlo-world-summary-'));
    const file = path.join(dir, 'Atlas.json');
    const write = (target, name) => fs.writeFile(target, JSON.stringify({ name, extensions: { mark: 7 }, entries: { 0: { content: 'Private lore text' } } }));
    const reads = jest.spyOn(fs, 'readFile');
    try {
        await write(file, 'Atlas A');
        const result = await getLorebookSummary(file);
        expect(result).toEqual({ name: 'Atlas A', file_id: 'Atlas', extensions: { mark: 7 } });
        result.extensions.mark = 42;
        reads.mockClear();
        expect((await getLorebookSummary(file)).extensions.mark).toBe(7);
        expect(reads).not.toHaveBeenCalled();
        await write(file + '.new', 'Atlas B');
        await fs.rename(file + '.new', file);
        expect((await getLorebookSummary(file)).name).toBe('Atlas B');
        expect(reads).toHaveBeenCalledTimes(1);
    } finally {
        reads.mockRestore();
        await fs.rm(dir, { recursive: true, force: true });
    }
});
