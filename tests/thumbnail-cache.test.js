import fs from 'node:fs/promises';
import { renameSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { imageSize } from 'image-size';
import { createThumbnail, hasCurrentThumbnail, removeThumbnail } from '../src/storage/thumbnail-cache.js';
import { isAnimatedApng, isAnimatedWebP } from '../src/storage/image-headers.js';

const art = fileURLToPath(new URL('../default/content/default_Seraphina.png', import.meta.url));
const options = { dimensions: [96, 144], background: false, pngFormat: false, quality: 95, checkAnimation: true };
let dir;
beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chlo-portraits-')); });
afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }); });

test('concurrent renders share a real encoded portrait; a changed file no longer qualifies as cached', async () => {
    const input = path.join(dir, 'test.png'), output = path.join(dir, 'thumb');
    await fs.copyFile(art, input);
    const stat = await fs.stat(input);
    const first = createThumbnail(input, output, stat, options);
    expect(createThumbnail(input, output, stat, options)).toBe(first);
    expect(await first).toBeGreaterThan(0);
    expect(imageSize(await fs.readFile(output))).toMatchObject({ width: 96, height: 144, type: 'jpg' });
    expect(hasCurrentThumbnail(stat, output)).toBe(true);
    await fs.writeFile(input, 'a newer source');
    const future = new Date(Date.now() + 2000);
    await fs.utimes(input, future, future);
    expect(hasCurrentThumbnail(await fs.stat(input), output)).toBe(false);
    expect(hasCurrentThumbnail(undefined, output)).toBe(false);
});

test('invalidating pending work cannot resurrect it; a failed decode does not block a later background', async () => {
    const input = path.join(dir, 'A.png'), out = path.join(dir, 'thumb');
    await fs.copyFile(art, input);
    const discarded = createThumbnail(input, out, await fs.stat(input), options);
    removeThumbnail(out);
    expect(await discarded).toBeNull();
    await expect(fs.stat(out)).rejects.toMatchObject({ code: 'ENOENT' });

    const bad = path.join(dir, 'bad.png');
    await fs.writeFile(bad, 'not a PNG');
    const corrupt = createThumbnail(bad, out, await fs.stat(bad), options);
    await expect(corrupt).rejects.toThrow();
    const ratio = await createThumbnail(input, out, await fs.stat(input), { ...options, dimensions: [160, 90], background: true, pngFormat: true });
    const parsed = imageSize(await fs.readFile(out));
    expect(parsed).toMatchObject({ type: 'png', width: Math.round(Math.sqrt(14400 * ratio)), height: Math.round(Math.sqrt(14400 / ratio)) });
});

test('a replaced source cannot be published by an already-started job', async () => {
    const input = path.join(dir, 'card.png'), out = path.join(dir, 'thumb'), replacement = input + '.new';
    await fs.copyFile(art, input);
    const newArt = await fs.readFile(fileURLToPath(new URL('../default/content/user-default.png', import.meta.url)));
    await fs.writeFile(replacement, newArt);
    const former = createThumbnail(input, out, await fs.stat(input), options);
    // Let the queue dispatch the old job before atomically replacing its source.
    await Promise.resolve();
    renameSync(replacement, input);
    const current = createThumbnail(input, out, await fs.stat(input), options);
    expect(await former).toBeNull();
    const { width, height } = imageSize(newArt);
    expect(await current).toBeCloseTo(width / height);
    expect(imageSize(await fs.readFile(out))).toMatchObject({ width: 96, height: 144 });
});

test.each([['.png', 'acTL', isAnimatedApng], ['.webp', 'ANIM', isAnimatedWebP]])('the encoder skips the same animation headers as the gallery (%s)', async (ext, marker, animated) => {
    const input = path.join(dir, 'animated' + ext), out = path.join(dir, 'thumb');
    const header = Buffer.concat([Buffer.alloc(32), Buffer.from(marker), Buffer.alloc(250)]);
    expect(animated(header)).toBe(true);
    await fs.writeFile(input, header);
    expect(await createThumbnail(input, out, await fs.stat(input), options)).toBeNull();
    await expect(fs.stat(out)).rejects.toMatchObject({ code: 'ENOENT' });
});
