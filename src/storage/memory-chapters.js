import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import sanitize from 'sanitize-filename';
import { getStringHash } from '../../public/shared/string-hash.js';
import { sourceDigest, storyMessages } from '../../public/shared/story-memory.js';
import { isRecallFile, listRecallFiles, readRecallChat } from './chat-recall.js';
import { withChatFileWrite } from './chat-edit.js';

export async function createChapter(directory, { title, file, avatar, integrity, text, index, persona }) {
    if (!isRecallFile(file) || typeof title !== 'string' || !title || title !== title.trim()
        || /[. ]$/.test(title) || sanitize(title + '.jsonl') !== title + '.jsonl' || sanitize(file) !== file) return 400;
    const target = title + '.jsonl';
    const output = path.join(directory, target);
    if ((await listRecallFiles(directory)).some(name => name.toLowerCase() === target.toLowerCase())) return 409;
    const input = await readRecallChat(directory, file);
    const message = input?.messages[index];
    if (!input || input.integrity !== integrity || !message || message.text !== text || input.messages.length - 1 !== index) return 412;
    const settings = input.chapterSettings;
    const scope = input.scope;
    const links = scope?.avatar === avatar && scope.file === file && Array.isArray(scope.links) ? scope.links : [];
    const chloRecall = { ...scope, file: target, avatar, links: [...links.filter(link => link.file !== file && link.file !== target), { file, identity: input.ids[0] }] };
    const metadata = { ...settings, integrity: randomUUID(), chloRecall };
    if (!metadata.persona && typeof persona === 'string') metadata.persona = persona;
    const turn = { name: message.name, is_user: message.role === 'user', is_system: false, mes: text, send_date: input.lastDate,
        extra: { chloContinuation: { file, index, digest: getStringHash(text) } } };
    const data = JSON.stringify({ user_name: 'unused', character_name: 'unused', chat_metadata: metadata }) + '\n' + JSON.stringify(turn);
    return withChatFileWrite(output, async () => {
        if ((await readRecallChat(directory, file, true))?.revision !== input.revision) return 412;
        await mkdir(directory, { recursive: true });
        try {
            await writeFile(output, data, { flag: 'wx' });
        } catch (error) {
            if (error.code === 'EEXIST') return 409;
            throw error;
        }
        return { title, integrity: metadata.integrity };
    });
}

export function snapshotDigest(snapshot, start, end) {
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end < start || end >= snapshot.messages.length) return null;
    const rows = snapshot.messages.slice(start, end + 1).map(row => row && !row.carry
        ? { name: row.name, mes: row.text, is_user: row.role === 'user' } : null);
    return sourceDigest(storyMessages(rows).map(row => ({ ...row, index: row.index + start })));
}

// Verify every range from one chapter against the same revision. Keep only
// one chapter in use at a time and return indexes in the caller's order.
export async function validMemoryRanges(directory, links, ranges, signal) {
    const chapters = new Map();
    for (const [index, range] of ranges.entries()) {
        if (!links?.has(range?.file) || !range.digest) continue;
        if (!chapters.has(range.file)) chapters.set(range.file, []);
        chapters.get(range.file).push(index);
    }
    const valid = [];
    for (const [file, indexes] of chapters) {
        signal.throwIfAborted();
        const snapshot = await readRecallChat(directory, file);
        if (!snapshot?.ids.includes(links.get(file))) continue;
        for (const i of indexes) {
            const { start, end, digest } = ranges[i];
            if (snapshotDigest(snapshot, start, end) === digest) valid.push(i);
        }
    }
    return valid.sort((a, b) => a - b);
}
