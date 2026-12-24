import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { tryParse, tryReadFileSync } from '../util.js';

function appendRows(text, rows) {
    for (const line of text.split('\n')) {
        const row = tryParse(rows.length ? line : line.replace(/^\uFEFF/, ''));
        if (row) rows.push(row);
    }
}

/** Synchronous compatibility API for server plugins. */
export function getChatData(file) {
    const rows = [];
    appendRows(tryReadFileSync(file) ?? '', rows);
    return rows;
}

export async function readChat(file) {
    let text;
    try {
        text = await readFile(file, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }

    // Let other requests run between large batches. Split only on complete
    // lines, even when a single turn (including all its swipes) is very long.
    const rows = [];
    const batchSize = 512 * 1024;
    let start = 0;
    while (start + batchSize < text.length) {
        const end = text.indexOf('\n', start + batchSize);
        if (end === -1) break;
        appendRows(text.slice(start, end), rows);
        start = end + 1;
        await setImmediate();
    }
    appendRows(text.slice(start), rows);
    if (!rows.length && text.trim()) throw new Error('Chat contains no readable records');
    return rows;
}
