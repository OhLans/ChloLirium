// The same restricted local WASM loader used by the server, in this worker's own realm.
import '../fetch-patch.js';
import { readFile } from 'node:fs/promises';
import { parentPort } from 'node:worker_threads';
import path from 'node:path';
import { Jimp, JimpMime } from '../jimp.js';
import { ResizeStrategy } from '@jimp/plugin-resize';
import { isAnimatedApng, isAnimatedWebP } from './image-headers.js';

parentPort.on('message', async ({ input, dimensions: [width, height], background, pngFormat, quality, checkAnimation }) => {
    try {
        const bytes = await readFile(input);
        const ext = path.extname(input).toLowerCase();
        if (checkAnimation && ((ext === '.png' && isAnimatedApng(bytes)) || (ext === '.webp' && isAnimatedWebP(bytes)))) {
            parentPort.postMessage(null);
            return;
        }
        const image = await Jimp.read(bytes);
        const aspectRatio = image.bitmap.height ? image.bitmap.width / image.bitmap.height : 1;
        if (background) {
            const area = width * height;
            image.resize({ w: Math.round(Math.sqrt(area * aspectRatio)), h: Math.round(Math.sqrt(area / aspectRatio)), mode: ResizeStrategy.BILINEAR });
        } else {
            image.cover({ w: width, h: height });
        }
        const buffer = pngFormat ? await image.getBuffer(JimpMime.png) : await image.getBuffer(JimpMime.jpeg, { quality, jpegColorSpace: 'ycbcr' });
        // Transfer only this thumbnail, never a shared Node buffer pool.
        const pixels = Uint8Array.from(buffer);
        parentPort.postMessage({ pixels, aspectRatio }, [pixels.buffer]);
    } catch (error) {
        parentPort.postMessage({ error: error.message });
    }
});
