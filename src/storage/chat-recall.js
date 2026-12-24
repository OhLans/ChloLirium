import { isCarry } from '../../public/shared/story-memory.js';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { FileSummaryCache } from './file-summary-cache.js';

const snapshots = new FileSummaryCache(96, 48 * 1024 * 1024);
const identities = new FileSummaryCache();
const reading = new Map();
const passageSize = 1400;
export const MAX_FULL_RECALL_LENGTH = 24_000;
const noise = new Set(('about after again all also am an and any are as at back be because been before being but by can could did do does doing down for from get go had has have he her here him his how i if in into is it its just know like look me more my need no not now of off on one only or other our out over really said say see she so some still than that the their them then there these they thing think this those through time to too up us very want was we well were what when where which who will with would yeah you your').split(' '));

export const digest = value => createHash('sha256').update(value).digest('hex');
const tokens = text => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const salient = word => !noise.has(word) && (word.length >= 3 || /[^\p{Script=Latin}\p{N}]/u.test(word));

export function isRecallFile(value, extension = '.jsonl') {
    return typeof value === 'string' && value.length > extension.length && value.endsWith(extension)
        && !/[\\/\x00-\x1f]/u.test(value) && path.basename(value) === value;
}

async function safeStat(file) {
    try {
        return await lstat(file);
    } catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        return null;
    }
}

export async function recallDirectory(directories, avatar) {
    if (!isRecallFile(avatar, '.png')) return null;
    const owner = avatar.replace('.png', '');
    if (owner === '.' || owner === '..') return null;
    const directory = path.join(directories.chats, owner);
    const [card, chats] = await Promise.all([
        safeStat(path.join(directories.characters, avatar)),
        safeStat(directory),
    ]);
    if (!card?.isFile() || (chats && !chats.isDirectory())) return null;
    return directory;
}

/** Prefer natural boundaries but keep exact offsets into the original, including unformatted prose. */
export function splitRecallPassages(text) {
    const passages = [];
    let start = 0;
    while (start < text.length) {
        const window = text.slice(start, start + passageSize);
        let width = window.length;
        if (start + width < text.length) {
            for (const boundary of [/\r?\n\s*\r?\n/gu, /[.!?…。！？]["”’)]*\s+/gu, /\s+/gu]) {
                let edge = 0;
                for (const match of window.matchAll(boundary)) edge = match.index + match[0].length;
                if (edge >= passageSize * 0.45) {
                    width = edge;
                    break;
                }
            }
            // Avoid slicing a surrogate pair at a hard boundary.
            if (/[\uD800-\uDBFF]/u.test(window[width - 1])) width--;
        }
        const raw = text.slice(start, start + width);
        const passage = raw.trim();
        if (passage) {
            const from = start + raw.indexOf(passage);
            passages.push({ start: from, end: from + passage.length, text: passage });
        }
        start += width;
    }
    return passages;
}

function readIdentity(header, anchors) {
    const integrity = header?.chat_metadata?.integrity;
    return [
        ...(typeof integrity === 'string' && integrity ? ['id:' + digest(integrity)] : []),
        'old:' + digest(JSON.stringify([header?.create_date ?? '', anchors])),
    ];
}

function revision(stat) {
    return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

function sameStat(a, b) {
    return a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}

function chapterSettings(meta = {}) {
    const { book, auto, remind, summaryContext, referenceEntries, interval, tokenWarningThreshold } = meta.chloMemoryBooks ?? {};
    const workspace = { ...meta.chloMemory };
    delete workspace.snooze;
    delete workspace.dismissed;
    delete workspace.threads; // Leave retired storyline notes in their original chat.
    return { persona: meta.persona, world_info: meta.world_info, chloMemory: workspace,
        chloMemoryBooks: { book, auto, remind, summaryContext, referenceEntries, interval, tokenWarningThreshold } };
}

async function scan(file, stat, headerOnly) {
    // Refuse the symlink at open time too if a transcript was moved while listing.
    const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    let input;
    try {
        if (!sameStat(stat, await handle.stat())) return null;
        input = handle.createReadStream({ encoding: 'utf8', autoClose: false });
        const lines = createInterface({ input, crlfDelay: Infinity });
        let header, lastDate;
        let index = 0;
        const anchors = [];
        const messages = [];
        const passages = [];
        for await (const line of lines) {
            if (!line.trim()) continue;
            let turn;
            try {
                turn = JSON.parse(header === undefined ? line.replace(/^\uFEFF/, '') : line);
            } catch {
                // Core load also skips malformed lines.
                continue;
            }
            if (!turn || typeof turn !== 'object') continue;
            if (header === undefined) {
                header = turn;
                continue;
            }
            const position = index++;
            if (turn.is_system || typeof turn.mes !== 'string' || !turn.mes.trim()) continue;
            const name = typeof turn.name === 'string' ? turn.name.slice(0, 200) : '';
            const role = turn.is_user ? 'user' : 'character';
            const hash = digest(JSON.stringify([role, name, turn.mes]));
            if (anchors.length < 2) anchors.push([turn.send_date ?? '', hash]);
            if (headerOnly) {
                if (anchors.length >= 2) break;
                continue;
            }

            lastDate = turn.send_date;
            const carry = isCarry(turn);
            messages[position] = { name, role, text: turn.mes, hash, ...(carry && { carry }) };
            if (carry) continue;
            for (const passage of splitRecallPassages(turn.mes)) {
                const words = tokens(passage.text);
                if (!words.length) continue;
                const key = passage.text === turn.mes ? hash : digest(JSON.stringify([role, name, passage.text]));
                passages.push({ ...passage, index: position, words, key });
            }
        }
        const live = await safeStat(file);
        if (!live || !sameStat(stat, live)) return null;
        const ids = readIdentity(header, anchors);
        const scope = header?.chat_metadata?.chloRecall;
        return { ids, scope, messages, passages, lastDate, integrity: header?.chat_metadata?.integrity,
            memory: header?.chat_metadata?.chloMemory, summaries: header?.chat_metadata?.chloMemoryBooks,
            chapterSettings: chapterSettings(header?.chat_metadata ?? {}), revision: revision(stat) };
    } finally {
        input?.destroy();
        await handle.close();
    }
}

export async function readRecallChat(directory, file, headerOnly = false) {
    if (!isRecallFile(file)) return null;
    const fullPath = path.join(directory, file);
    const stat = await safeStat(fullPath);
    if (!stat?.isFile()) return null;
    const cache = headerOnly ? identities : snapshots;
    const cached = snapshots.get(fullPath, stat) ?? (headerOnly ? identities.get(fullPath, stat) : undefined);
    if (cached) return cached;
    const key = JSON.stringify([fullPath, stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size, headerOnly]);
    if (reading.has(key)) return reading.get(key);

    const job = scan(fullPath, stat, headerOnly).then(value => {
        if (value) cache.set(fullPath, stat, value);
        return value;
    }).catch(error => {
        if (['ELOOP', 'ENOENT', 'ENOTDIR'].includes(error.code)) return null;
        throw error;
    }).finally(() => reading.delete(key));
    reading.set(key, job);
    return job;
}

export async function listRecallFiles(directory) {
    try {
        const children = await readdir(directory, { withFileTypes: true });
        return children.filter(file => file.isFile() && isRecallFile(file.name)).map(file => file.name)
            .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return [];
    }
}

export async function* readRecallBatch(directory, files, headerOnly, signal) {
    for (let start = 0; start < files.length; start += 4) {
        if (signal?.aborted) return;
        const batch = await Promise.all(files.slice(start, start + 4).map(async file => ({
            file,
            snapshot: await readRecallChat(directory, file, headerOnly),
        })));
        for (const item of batch) if (item.snapshot) yield item;
    }
}

export function recallSource(file, snapshot, passage) {
    const turn = snapshot.messages[passage.index];
    return {
        file, identity: snapshot.ids[0], index: passage.index,
        start: passage.start, end: passage.end, hash: turn.hash,
        name: turn.name, role: turn.role, text: passage.text,
    };
}

export async function resolveRecallSource(directory, source, full) {
    const { file, identity, index, start, end, hash } = source;
    if (!Number.isSafeInteger(index) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) return null;
    const snapshot = await readRecallChat(directory, file);
    const message = snapshot?.messages[index];
    if (!snapshot?.ids.includes(identity) || !message || message.hash !== hash || end > message.text.length || end - start > passageSize) return null;
    return {
        file, identity, index, start, end, hash, name: message.name, role: message.role,
        text: full ? message.text : message.text.slice(start, end),
        canAttachFull: message.text.length <= MAX_FULL_RECALL_LENGTH,
    };
}

// A near match is a candidate for the selector or manual search. Only strong
// evidence can send a passage directly to a writer without a selection step.
export function recallMatch(word, similarity, automatic, shortlist) {
    const hasMeaning = automatic && !shortlist
        ? similarity >= 0.76 || (similarity >= 0.63 && word.matched >= 2)
        : similarity >= 0.38;
    const score = Math.max(word.score, hasMeaning ? Math.min(0.95, similarity * 0.88 + word.matched * 0.025) : 0);
    const reason = word.score && hasMeaning ? 'Keywords and meaning' : word.score ? 'Keyword match' : 'Semantic match';
    return { score, reason };
}

/** Rank literal matches, favoring a phrase or a pair of distinctive words near each other. */
export function recallWordMatcher(query, automatic = false, shortlist = false) {
    const terms = tokens(query);
    const wanted = new Set(terms.filter(salient));
    const latest = shortlist ? new Set(terms.slice(-60)) : null;
    const matchPhrase = terms.length > 1 && terms.length <= 8;
    const singleCommonWord = terms.length === 1 && !wanted.size;
    const pairs = new Set();
    if (automatic) {
        for (let i = 1; i < terms.length; i++) {
            if (salient(terms[i - 1]) && salient(terms[i])) pairs.add(terms[i - 1] + ' ' + terms[i]);
        }
    }

    return words => {
        const matched = new Set();
        let hits = 0;
        let longest = 0;
        let sharedPair = false;
        for (let i = 0; i < words.length; i++) {
            const word = words[i];
            if (!wanted.has(word)) continue;
            matched.add(word);
            hits++;
            longest = Math.max(longest, word.length);
            if (automatic && i && pairs.has(words[i - 1] + ' ' + word)) sharedPair = true;
        }

        // Compare tokens in place. Joining every passage rebuilt a second
        // copy of the searchable text for each short query.
        let exact = singleCommonWord && words.includes(terms[0]);
        if (matchPhrase) {
            for (let i = words.indexOf(terms[0]); i !== -1; i = words.indexOf(terms[0], i + 1)) {
                if (terms.every((term, j) => words[i + j] === term)) {
                    exact = true;
                    break;
                }
            }
        }
        const strong = matched.size >= 2 && sharedPair && longest >= 5;
        if (automatic && !strong && !(exact && matched.size >= 2)) {
            // Loose matches can only nominate a passage for review. Favor distinct
            // details in the latest text over a name repeated throughout a scene.
            if (!shortlist || (matched.size < 2 && longest < 6)) return { exact, matched: matched.size, score: 0 };
            const recent = [...matched].filter(word => latest.has(word)).length;
            const score = Math.min(0.44, 0.06 + matched.size * 0.04 + recent * 0.06);
            return { exact, matched: matched.size, score };
        }
        const score = exact ? 1 : matched.size
            ? 0.12 + 0.30 * Math.min(1, matched.size / Math.max(2, wanted.size))
                + 0.03 * Math.min(hits - matched.size, 4) + (strong ? 0.35 : 0)
            : 0;
        return { exact, matched: matched.size, score };
    };
}

// A private, titles-only index for explicit story lookups. Skip orphan folders
// and symlinks. No transcript is opened to build the list.
export async function storyCatalog(directories, signal) {
    const stories = [];
    for (const entry of await readdir(directories.chats, { withFileTypes: true })) {
        signal.throwIfAborted();
        if (!entry.isDirectory()) continue;
        const avatar = entry.name + '.png';
        const directory = await recallDirectory(directories, avatar);
        if (!directory || path.basename(directory) !== entry.name) continue;
        const files = await listRecallFiles(directory);
        if (files.length) stories.push({ avatar, files });
    }
    return { stories };
}
