import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import sanitize from 'sanitize-filename';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { isRecallFile } from './chat-recall.js';
import { migrateCharacterFilter, validCharacterFilter } from '../../public/shared/world-info-character-filter.js';
import { writeNewFile } from './new-file.js';
import { withChatFileWrite } from './chat-edit.js';

export function bookRevision(data) {
    return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

// Validate before writing. Legacy inputs are checked on a copy, never rewritten by a read or import.
export function validBookFilters(book) {
    if (!book?.entries || typeof book.entries !== 'object') return false;
    try {
        for (const row of Object.values(book.entries)) {
            if (row?.characterFilter != null) migrateCharacterFilter({ characterFilter: row.characterFilter });
        }
        return true;
    } catch {
        return false;
    }
}

// Back up the entire original, including unknown fields and divider metadata, before the first
// format change. A snapshot error must stop the write. A subsequent save of the new format is free.
export function backupLegacyBook(directory, filename, current, next, original) {
    const replacing = Object.entries(current.entries ?? {}).some(([id, entry]) => {
        const filter = entry?.characterFilter;
        return filter != null && !validCharacterFilter(filter)
            && JSON.stringify(filter) !== JSON.stringify(next.entries[id]?.characterFilter);
    });
    if (!replacing) return;
    mkdirSync(directory, { recursive: true });
    const label = path.parse(filename).name.slice(0, 40);
    writeNewFile(directory, 'lorebook_before_filters_' + label + '_' + Date.now(), '.json', original);
}

// Serialize with normal chat saves. Once the lock is held, check every
// revision and perform all replacements without yielding to another request.
// Prepare any filter migration snapshots before replacing even the first file.
export async function saveLorebookPlan(directory, worlds, { scope, file, integrity, books, previous, references }, write = writeFileAtomicSync, backups = path.join(path.dirname(worlds), 'backups')) {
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
                || seen.has(name.toLowerCase()) || !validBookFilters(book.data)) return 400;
            seen.add(name.toLowerCase());
            const target = path.join(worlds, name + '.json');
            if (!lstatSync(target, { throwIfNoEntry: false })?.isFile()) return 409;
            const before = readFileSync(target, 'utf8');
            const current = JSON.parse(before);
            if (bookRevision(current) !== book.revision) return 409;
            if (!Object.hasOwn(book.data, 'chloEntryDividers') && Array.isArray(current.chloEntryDividers)) {
                book.data.chloEntryDividers = current.chloEntryDividers;
            }
            changes.push({ target, before, after: JSON.stringify(book.data, null, 4), current, next: book.data });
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
        for (const change of changes) {
            if (change.current) backupLegacyBook(backups, change.target, change.current, change.next, change.before);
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
