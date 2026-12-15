import { chat } from '../../../script.js';
import { getTokenCountAsync } from '../../tokenizers.js';
import { readWorldInfoRevision } from '../../world-info.js';
import { sourceDigest, storyMessages } from '../../../shared/story-memory.js';
import { memoryEntries } from '../memory-books/book.js';
import { entryTier } from '../memory-books/model.js';
import { flashbackTurn, recentFlashbacks } from './flashback-state.js';
import { selectFlashbacks } from './flashbacks.js';
import { chatLabel, recallRequest, recallScope } from '../recall/generation.js';
import { preferences } from './story.js';

const noise = new Set('about after again also back been before being come could even from have here into just more other over said some than that their them then there they this through what when where which while with would your'.split(' '));
const terms = text => new Set((text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).filter(term => !noise.has(term)));
const normalize = text => text.toLowerCase().replace(/\s+/g, ' ').trim();

function overlap(a, b) {
    const words = terms(a);
    const other = terms(b);
    return [...words].filter(word => other.has(word)).length;
}

export function sourceKey(row) {
    return JSON.stringify([row.file, row.index, row.hash, row.book, row.uid, row.thread]);
}

export async function summaries(session, name, query, signal, { chapter, data, review = false, scene } = {}) {
    if (!name) return [];
    data ??= (await readWorldInfoRevision(name, signal)).data;
    const linked = new Set(recallScope(session).links.map(link => link.file));
    const owner = scene?.owner ?? 'character:' + session.avatar;
    const cues = terms(query);
    const normalized = normalize(query);
    const entries = [];
    for (const entry of memoryEntries(data)) {
        const meta = entry.chloMemory;
        if (!meta?.sourceDigest || meta.owner !== owner || !entry.content || (!scene && !review && entry.constant) || entry.disabledBySummaryId !== undefined) continue;
        const file = meta.chatId + '.jsonl';
        if ((chapter && file !== chapter) || (file !== session.file && !linked.has(file))) continue;
        const range = { file, start: entry.STMB_start, end: entry.STMB_end, digest: meta.sourceDigest };
        if (scene && (entry.chloExcludeFromSummaryContext || entry.stmbSummary || entryTier(entry) || !Number.isInteger(range.start) || !Number.isInteger(range.end)
            || range.start < 0 || range.end < range.start || (file === session.file && range.end >= scene.start)
            || scene.excluded.has(sourceKey({ file, book: name, uid: entry.uid })))) continue;
        const hit = scene?.hits.some(row => row.file === file && row.index >= range.start && row.index <= range.end);
        const matches = [...terms(entry.content)].filter(word => cues.has(word)).length;
        const exact = meta.keywords?.some(key => key.length > 3 && normalized.includes(normalize(key)));
        if (!review && !chapter && !exact && !hit && matches < 3) continue;
        entries.push({ file, book: name, uid: entry.uid, title: entry.comment, text: entry.content, reason: 'Story Memory',
            rank: matches + (hit ? 8 : 0) + (exact ? 5 : 0) + (review ? Math.min(entry.content.length / 3000, 1) : 0), range });
    }
    const best = chapter
        ? entries.sort((a, b) => a.range.start - b.range.start).slice(0, 32)
        : entries.sort((a, b) => b.rank - a.rank).slice(0, scene ? 24 : 8);
    const archived = best.filter(item => item.file !== session.file);
    let valid = [];
    if (archived.length) {
        try {
            const result = await recallRequest(session, 'check', { ranges: archived.map(item => item.range) }, signal);
            valid = result.valid;
        } catch (error) {
            if (!scene || signal.aborted) throw error;
            scene.notice = 'Could not verify linked chapters. Only matches from this chat were used.';
        }
    }
    return best.filter(item => item.file === session.file
        ? item.range.digest === sourceDigest(storyMessages(chat, item.range.start, item.range.end))
        : valid.includes(archived.indexOf(item)));
}

// Use chapter hits as evidence for matching saved memories. Never forward the
// raw passages, the live chat's prompt budget, or its pending manual attachment.
export async function relevantSceneMemories(change, name, data, signal) {
    const { owner, id, metadata } = change.session;
    const avatar = owner.startsWith('character:') ? owner.slice('character:'.length) : null;
    const session = { avatar, file: id + '.jsonl', metadata };
    const scope = recallScope(session);
    const excluded = new Set(metadata.chloMemory?.exclusions ?? []);
    const query = change.source.map(turn => turn.text).join('\n');
    const scene = { owner, start: change.range.start, hits: [], excluded };
    // Skip the embedding request when there is no linked summary it could find.
    const linked = new Set(scope.links.map(link => link.file));
    if (avatar && linked.size && ['words', 'meaning'].includes(scope.automatic) && memoryEntries(data).some(entry => {
        const meta = entry.chloMemory;
        return meta?.owner === owner && meta.sourceDigest && linked.has(meta.chatId + '.jsonl')
            && !entry.chloExcludeFromSummaryContext && !entry.stmbSummary && !entryTier(entry) && entry.disabledBySummaryId === undefined;
    })) {
        try {
            const archive = await recallRequest(session, 'search', { automatic: true, query: query.slice(-12000) }, signal);
            scene.hits = archive.results.filter(row => !excluded.has(sourceKey(row)));
            if (archive.fallback) scene.notice = 'Meaning search was unavailable. Used keywords instead.';
        } catch {
            signal.throwIfAborted();
            scene.notice = 'Chapter search was unavailable. Used saved summary text instead.';
        }
    }
    const rows = await summaries(session, name, query, signal, { data, scene });
    return { memories: rows.map(row => ({ title: row.title || 'Memory #' + row.uid, memory: row.text })), notice: scene.notice };
}

async function flashbacks(session, options, recent, signal) {
    if (!options.flashbacks || !options.flashbook) return [];
    const turns = recent.map(row => ({ speaker: row.name, role: row.is_user ? 'user' : 'character', text: row.mes.slice(-4200) }));
    const prompts = options.flashPrompt ? { flashbacks: options.flashPrompt } : {};
    const recentIds = new Set(recentFlashbacks(session.metadata, chat, options.flashbook)
        .filter(row => row.age > 0 && row.age <= options.flashCooldown).map(row => row.uid));
    const eligible = ({ id }) => !recentIds.has(id) && !options.exclusions.includes(sourceKey({ book: options.flashbook, uid: id }));
    const entries = await selectFlashbacks(session.metadata, options.flashbook, options.flashRoute ?? options.profile ?? options.flashProfile, prompts, turns, signal,
        { maximum: options.flashMax, eligible });
    return entries.map(row => ({ title: row.title, era: row.era, text: row.text, book: options.flashbook, uid: row.id, reason: 'Flashbacks' }));
}

function duplicate(row, previous) {
    if (previous.range && row.file === previous.file && row.index >= previous.range.start && row.index <= previous.range.end) return true;
    const size = Math.min(terms(row.text).size, terms(previous.text).size);
    return normalize(previous.text).includes(normalize(row.text)) || (size >= 6 && overlap(row.text, previous.text) / size > 0.84);
}

function excerpt(row, query) {
    if (row.text.length < 640) return row;
    const sentences = row.text.match(/[^.!?。！？\n]+[.!?。！？”’"']*/gu) ?? [];
    const scores = sentences.map(text => overlap(text, query));
    const best = scores.indexOf(Math.max(...scores));
    if (best < 0 || !scores[best]) return row;
    const text = sentences.slice(Math.max(0, best - 1), best + 2).join(' ').trim();
    return text && text.length < row.text.length ? { ...row, original: row.text, text } : row;
}

export async function collectMemory(session, signal, wrap, type) {
    const options = preferences(session);
    const replacing = type === 'swipe' && !chat.at(-1)?.is_user;
    const active = replacing ? chat.slice(0, -1) : chat;
    const recent = active.filter(row => !row.is_system && row.mes?.trim()).slice(-3);
    const query = recent.map(row => row.mes.slice(-900)).join('\n');
    if (!query || !options.budget) return { sources: [], skipped: [], tokens: 0, budget: options.budget, notes: [] };
    const cues = terms(query);
    const scope = recallScope(session);
    const auto = scope.automatic !== 'off';
    const turn = options.flashbacks ? flashbackTurn(active) : null;
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(1700)]);
    const notes = [];
    const [archive, scenes, memories] = await Promise.all([
        auto && scope.links.length ? recallRequest(session, 'search', { automatic: true, query }, deadline)
            .catch(() => { notes.push('Chapter search unavailable'); return null; }) : null,
        auto ? summaries(session, options.book, query, deadline).catch(() => { notes.push('Summary search unavailable'); return []; }) : [],
        flashbacks(session, options, recent, signal).catch(() => { notes.push('Flashbacks unavailable'); return []; }),
    ]);
    if (archive?.fallback) notes.push('Using keyword fallback');
    if (archive?.missingLinks) notes.push('Check missing chapter links');
    const threads = auto ? options.threads.filter(row => !row.done && overlap(query, row.text) >= 2)
        .map(row => ({ thread: row.id, title: 'Open storyline', text: row.text, reason: 'Unresolved storyline' })) : [];
    const sources = [], skipped = [];
    let tokens = 0;
    for (const candidate of [...memories, ...scenes, ...threads, ...(archive?.results ?? [])]) {
        signal.throwIfAborted();
        const row = excerpt(candidate, query);
        if (row.range?.file === session.file && row.range.end >= active.length) continue;
        const skip = options.exclusions.includes(sourceKey(row)) ? 'Excluded'
            : recent.some(turn => normalize(turn.mes).includes(normalize(row.text))) ? 'Already in chat'
                : sources.some(other => duplicate(row, other)) ? 'Duplicate' : '';
        if (skip) {
            skipped.push({ ...row, skip });
            continue;
        }
        const total = await getTokenCountAsync(wrap([...sources, row]));
        if (total > options.budget) {
            skipped.push({ ...row, skip: 'Over budget' });
            continue;
        }
        if (row.original) {
            [row.before, row.after] = await Promise.all([getTokenCountAsync(row.original), getTokenCountAsync(row.text)]);
            row.saved = Math.max(0, row.before - row.after);
        }
        row.matches = [...terms(row.text)].filter(word => cues.has(word)).slice(0, 5);
        row.tokens = total - tokens;
        tokens = total;
        sources.push(row);
    }
    return { sources, skipped, tokens, budget: options.budget, notes, turn };
}

export function sourceTitle(row) {
    return row.title || chatLabel(row.file) + ' · #' + row.index;
}
