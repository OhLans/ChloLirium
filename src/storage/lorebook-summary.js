import fs from 'node:fs/promises';
import path from 'node:path';
import { tryParse } from '../util.js';
import { FileSummaryCache } from './file-summary-cache.js';

const summaries = new FileSummaryCache();

/** Return the public list projection, never the lore entries. Re-stat to see external replacements. */
export async function getLorebookSummary(file) {
    const stat = await fs.stat(file);
    let summary = summaries.get(file, stat);
    if (!summary) {
        const book = tryParse(await fs.readFile(file, 'utf8')) || {};
        const id = path.parse(file).name;
        summary = { file_id: id, name: book.name || id, extensions: book.extensions && typeof book.extensions === 'object' ? book.extensions : {} };
        summaries.set(file, stat, summary);
    }
    return structuredClone(summary);
}
