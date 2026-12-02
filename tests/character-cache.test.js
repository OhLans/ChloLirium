import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CharacterDiskCache, getCharacterCacheKey } from '../src/storage/character-cache.js';

test('concurrent cache startup waits for readiness; an atomic replacement expires only that card', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'chlo-cards-'));
    const profiles = ['one', 'two'].map(name => ({ characters: path.join(root, name) }));
    const disk = new CharacterDiskCache(() => path.join(root, 'cache'), async () => profiles, true);
    try {
        for (const { characters } of profiles) {
            await fs.mkdir(characters);
            await fs.writeFile(path.join(characters, 'A.png'), 'aaa');
        }
        const [store, second] = await Promise.all([disk.instance(), disk.instance()]);
        expect(store).toBe(second);
        const firstFile = path.join(profiles[0].characters, 'A.png');
        const old = getCharacterCacheKey(firstFile);
        const other = getCharacterCacheKey(path.join(profiles[1].characters, 'A.png'));
        await store.setItem(old, 'one');
        await store.setItem(other, 'two');
        const time = (await fs.stat(firstFile)).mtime;
        await fs.writeFile(firstFile + '.new', 'bbb');
        await fs.utimes(firstFile + '.new', time, time);
        await fs.rename(firstFile + '.new', firstFile);
        expect(getCharacterCacheKey(firstFile)).not.toBe(old);
        await fs.writeFile(path.join(disk.cachePath, 'readme.txt'), 'untouched');
        await disk.verify(profiles);
        expect(await store.getItem(old)).toBeUndefined();
        expect(await store.getItem(other)).toBe('two');
        expect(await fs.readFile(path.join(disk.cachePath, 'readme.txt'), 'utf8')).toBe('untouched');
    } finally {
        disk.dispose();
        await fs.rm(root, { force: true, recursive: true });
    }
});
