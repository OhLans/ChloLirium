import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { isRecallFile } from './chat-recall.js';
import { withChatFileWrite } from './chat-edit.js';

export function bookRevision(data) {
    return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

// Serialize with normal chat saves. Once the lock is held, check every
// revision and perform all replacements without yielding to another request.
// Originals only live in memory during the operation.
export async function saveLorebookPlan(directory, worlds, { scope, file, integrity, books, previous, references }, write = writeFileAtomicSync) {
    const frontend = scope === 'frontend';
    if (frontend ? directory !== null || [file, integrity, previous, references].some(v => v !== undefined)
        : !isRecallFile(file) || sanitize(file) !== file || typeof integrity !== 'string' || !integrity) return 400;
    if (!Array.isArray(books) || !books.length || books.length > 8) return 400;
    if (references && (!Array.isArray(references) || references.some(ref => typeof ref?.lorebookName !== 'string' || typeof ref.uid !== 'string'))) return 400;
    const chat = frontend ? null : path.join(directory, file);
    return withChatFileWrite(chat ?? worlds, () => {
        const changes = [];
        const seen = new Set();
        for (const book of books) {
            const name = book?.name;
            if (typeof name !== 'string' || !name || sanitize(name + '.json') !== name + '.json'
                || seen.has(name.toLowerCase()) || !book.data?.entries || typeof book.data.entries !== 'object') return 400;
            seen.add(name.toLowerCase());
            const target = path.join(worlds, name + '.json');
            if (!lstatSync(target, { throwIfNoEntry: false })?.isFile()) return 409;
            const before = readFileSync(target, 'utf8');
            if (bookRevision(JSON.parse(before)) !== book.revision) return 409;
            changes.push({ target, before, after: JSON.stringify(book.data, null, 4) });
        }
        if (chat) {
            if (!lstatSync(chat, { throwIfNoEntry: false })?.isFile()) return 409;
            const before = readFileSync(chat, 'utf8');
            const line = before.match(/^[^\n\r]+/u)?.[0];
            if (!line) return 409;
            const header = JSON.parse(line.trim());
            const metadata = header.chat_metadata;
            if (metadata?.integrity !== integrity || JSON.stringify(metadata.chloMemoryBooks?.referenceEntries) !== JSON.stringify(previous)) return 409;
            if (references) {
                (metadata.chloMemoryBooks ??= {}).referenceEntries = references;
                changes.push({ target: chat, before, after: JSON.stringify(header) + before.slice(line.length) });
            }
        }
        const written = [];
        try {
            for (const change of changes) {
                write(change.target, change.after);
                written.push(change);
            }
        } catch (error) {
            for (const change of written.reverse()) {
                try { writeFileAtomicSync(change.target, change.before); } catch (rollback) { console.error('Could not restore a Lorebook change', rollback.code); }
            }
            throw error;
        }
        return { ok: true };
    });
}
