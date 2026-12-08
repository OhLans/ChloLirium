import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';
import { chatFontType } from '../../public/shared/chat-fonts.js';

export async function listChatFonts(directory) {
    const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    return entries.filter(entry => entry.isFile() && chatFontType(entry.name)).map(entry => entry.name)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

export async function findChatFont(directory, name) {
    const mimeType = chatFontType(name);
    if (!mimeType) return null;
    const file = path.resolve(directory, name);
    const stats = await lstat(file).catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
    });
    return stats?.isFile() ? { file, mimeType } : null;
}
