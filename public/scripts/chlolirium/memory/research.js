import { dialogueQuestion } from './context-plan.js';
import { chapterNumber, mentionedChapters } from './chapter-request.js';
import { sourceDigest } from '../../../shared/story-memory.js';

// The caller restricts this list to the active origin. Older replies already
// stored message ranges, even though they have no saved section notes.
export function reviewKey(item) {
    if (item?.reviewId) return item.reviewId;
    if (item?.readings?.length || item?.books?.length || item?.reviewed || item?.sources?.length) {
        return sourceDigest([item.question, item.answer]);
    }
}

const coverage = [
    /\b(?:reading (?:log|history|coverage)|review coverage|chapter coverage|what (?:have|did) you (?:already )?(?:read|review|cover|process)(?:ed)?(?: so far| last time)?(?=[?.! ]*$)|(?:did|have) you (?:finish(?:ed)?|manage(?:d)? to) (?:reading|reviewing|read|review|checking|analy[sz]ing|processing))\b/i,
    /\b(?:did|have|had) you (?:really |actually |already |fully |previously )*(?:read|review(?:ed)?|cover(?:ed)?|process(?:ed)?|check(?:ed)?|skip(?:ped)?|miss(?:ed)?|look(?:ed)? at|go through|analy[sz]ed?)\b[^.?!]{0,80}\b(?:all|every\w*|each|everything|it|them|chapters?|messages?|sources?|lorebooks?|entries|files?|whole|entire|full|last time)\b/i,
    /\b(?:which|what|how many) (?:\w+ ){0,3}(?:chapters?|messages?|sources?|lorebooks?|entries|files?|citations?)\b.{0,30}\b(?:(?:did|have) you|were|was) (?:\w+ ){0,3}(?:review|read|cover|check|process|includ|us|consult|skip|miss|list|analy[sz])\w*\b/i,
    /\b(?:were|was) (?:chapters?|messages?|sources?|lorebooks?|entries|files?)\b.{0,50}\b(?:reviewed|read|included|processed|covered|skipped|missed)\b/i,
    /\b(?:citations?|source (?:links?|references?)|clickable (?:links?|references?))\b[^?!.]{0,70}\b(?:stop|end|limit|missing|cut|only|truncat)\w*|\b(?:missing|only \d+|where are (?:the|your)) (?:citations?|source links?)\b/i,
    /\b(?:confirm|verify|whether|sure|if|that)\s+(?:that |whether )?you (?:actually |really |already )*(?:read|reviewed|checked|covered|processed|skipped|missed|analy[sz]ed)\b/i,
    /(?:ты |вы )(?:точно |уже |действительно )?(?:прочитал|проч[её]л|проверил|пропустил|изучил)|какие (?:главы|источники).*(?:чит|использ|провер)/iu,
];
const noRead = [
    /\b(?:don['’]t|do not|never|avoid|without|no need to|no need for|skip)\b[^,.!?;\n]{0,90}\b(?:re[- ]?read(?:ing)?|read(?:ing)?|re-?check(?:ing)?|reopen(?:ing)?|retriev\w*|search(?:ing)?|open(?:ing)? (?:the )?(?:originals?|sources?|chapters?)|go(?:ing)? (?:through|back to)|repeat(?:ing)? (?:the |your )?(?:review|analysis)|new (?:reads?|lookups?|searches?))\b/i,
    /\b(?:no (?:new )?(?:(?:source|chapter|book|transcript) )?(?:re[- ]?)?read(?:s|ing)?|no further (?:reading|searches)|skip the (?:originals?|sources?)|(?:avoid|without|don['’]t|do not) (?:fetch|pull|load|access|consult|scan|check|open)(?:ing)? (?:the |any )?(?:originals?|chapters?|books?|sources?|files?|transcripts?))\b/i,
    /\b(?:only (?:use|rely on)|(?:use|from|using|based on) only|stick to)\b.{0,70}\b(?:notes?|report|answer|findings|analysis|conversation|history|results?)\b/i,
    /\b(?:notes?|findings|saved results?|previous (?:analysis|answer|report)) only\b/i,
    /(?:без (?:повторного чтения|перечитывания)|не (?:надо |нужно )?(?:перечитыва|чита[йт]|читай|открыва|прочитыва)|только (?:по |из )?(?:замет|вывод|предыдущ))/iu,
];
const follow = /\b(?:your|previous|last|earlier|above|saved|existing|those|these|that|this|prior) (?:\w+ ){0,2}(?:findings|notes|analysis|results?|report|recommendations?|suggestions?|conclusions?|review|assessment|answer|response)\b|\b(?:you (?:said|wrote|mentioned|suggested|recommended|found|concluded)|what you (?:said|found)|based on (?:that|this)|explain (?:point|item|number|that|this)|elaborate on|expand on|what did you mean|which (?:ones|of these|of those)|why did you|can you clarify|what about (?:point|item|number|the first|the second))\b|^(?:and |then )?(?:why|how so|tell me more|anything else|what else|go on|почему|подробнее)[?!. ]*$|(?:предыдущ|прошл)\p{L}* (?:анализ|ответ|вывод|замет|отч[её]т)/iu;
const fresh = /\b(?:please |now |can you |could you |would you |^)(?:re[- ]?read|read|review|recheck|search|open|look up|check|compare|verify|inspect)\b|\b(?:read again|from scratch|fresh (?:review|read|analysis)|against (?:the |my )?(?:original|source|chapter|lorebook)|apply|delete|overwrite|save changes)\b/i;

// Decide before catalog, transcript, search, book, tool or preference lookup.
// An explicit prohibition also wins over automatic drawer context.
export function researchRequest(question, thread, options = {}) {
    const target = options.target?.kind === 'review' && options.target;
    const restricted = noRead.some(pattern => pattern.test(question));
    if (!target && !restricted && dialogueQuestion(question)) return;
    const status = coverage.some(pattern => pattern.test(question))
        || /\bhow many (?:model )?(?:requests|tokens) (?:were (?:used|made)|did (?:you|that|it|the review) (?:make|use|take|cost))\b/i.test(question);
    if (!status && !restricted && !target && (options.target || options.force || options.share || options.routine)) return;
    if (!target && !restricted && fresh.test(question) && !status) return;
    const last = thread.at(-1);
    const key = target?.key || last?.followUpTo;
    let item = key ? thread.find(row => reviewKey(row) === key) : reviewKey(last) && last;
    if (!key && !item && (restricted || status || /\b(?:previous|earlier|saved|prior)\b/i.test(question))) {
        item = thread.findLast(row => reviewKey(row));
    }
    if (status && !target && /\b(?:chapters?|story|reading (?:log|history|coverage))\b/i.test(question)
        && !item?.readings?.length && !item?.sources?.some(row => row.file)) {
        item = thread.findLast(row => row.readings?.length || row.sources?.some(ref => ref.file)) || item;
    }
    if (!target && !restricted && !status && item?.bookFocus && !item.parts && !item.readings?.length) return;
    if (!target && !restricted && !status && (!item || !follow.test(question))) return;
    if (!item) return { answer: 'I can’t find a saved review here. No sources were opened. Select a review in its original chat to ask about it.' };
    if (status) return { item, answer: coverageAnswer(item, question, options.expectedFiles) };
    return { item };
}

function compactNumbers(numbers) {
    const ranges = [];
    for (const n of numbers) {
        const last = ranges.at(-1);
        if (last && last.end + 1 === n) last.end = n;
        else ranges.push({ start: n, end: n });
    }
    return ranges.map(({ start, end }) => '#' + start + (end === start ? '' : '–#' + end)).join(', ');
}

// Record actual payloads after successful calls. Titles and message pointers
// suffice for inspection. Keep original text out of the execution record.
export function recordActivity(input) {
    const chapters = new Map(), books = new Map();
    function message(row, excerpt = false) {
        const file = row.file || input.current;
        if (!file || !Number.isSafeInteger(row.index)) return;
        if (!chapters.has(file)) chapters.set(file, { file, ids: [], excerpt: false });
        const chapter = chapters.get(file);
        chapter.ids.push(row.index);
        if (excerpt || row.fragment) chapter.excerpt = true;
    }
    function entry(book, row) {
        if (!book) return;
        if (!books.has(book)) books.set(book, new Set());
        books.get(book).add('#' + row.uid + (row.title ? ' · ' + row.title : '') + (row.truncated || row.fragment ? ' (excerpt)' : ''));
    }
    for (const row of input.passages ?? []) message(row, input.stage === 'search');
    for (const row of input.recent ?? []) message(row, true);
    for (const { book, entries } of input.books ?? []) for (const row of entries) entry(book, row);
    for (const row of input.bookEntries ?? []) entry(row.book, row);
    if (input.summary?.book && input.summary.uid != null) entry(input.summary.book, input.summary);
    for (const row of input.entries ?? input.contents ?? []) entry(input.selectedBook, row);
    for (const row of input.revisited ?? []) {
        if (row.file) message(row);
        else entry(row.book, row);
    }
    const label = input.revisited ? 'Checked originals' : input.stage === 'section' ? input.notes ? 'Combined notes' : 'Read section'
        : input.stage === 'followup' ? 'Used saved findings' : input.notes ? 'Combined findings' : 'Answered';
    return {
        label,
        chapters: Array.from(chapters.values(), ({ file, ids, excerpt }) => ({ file, messages: compactNumbers(ids), excerpt })),
        books: Array.from(books, ([book, entries]) => ({ book, entries: [...entries] })),
    };
}

export function reviewScope(item) {
    const full = [], partial = [];
    const entire = new Set();
    for (const { file, kind, count, start, end } of item.readings ?? []) {
        const label = file.replace(/\.jsonl$/, '');
        if (kind === 'chapter' && Number.isSafeInteger(count) && count > 0) {
            if (!entire.has(file)) full.push(label + ' (' + count + (count === 1 ? ' message)' : ' messages)'));
            entire.add(file);
        } else partial.push(label + ' #' + start + '–#' + end);
    }
    for (const { file, index } of item.sources ?? []) if (file && !entire.has(file)) partial.push(file.replace(/\.jsonl$/, '') + ' #' + index);
    const books = new Set(item.books ?? []);
    if (item.reviewed) books.add(item.reviewed.book);
    for (const step of item.receipt?.activity ?? []) {
        for (const row of step.books ?? []) books.add(row.book);
        for (const row of step.chapters ?? []) {
            if (!(item.readings ?? []).some(range => range.file === row.file) && !(item.sources ?? []).some(ref => ref.file === row.file)) {
                partial.push(row.file.replace(/\.jsonl$/, '') + ' ' + row.messages);
            }
        }
    }
    return { full, partial, books: [...books] };
}

function coverageAnswer(item, question, expectedFiles = []) {
    const { full, partial, books } = reviewScope(item);
    const lines = ['Saved review · “' + item.question.slice(0, 65) + (item.question.length > 65 ? '…' : '') + '”. No new reading or model request was needed.'];
    if (full.length) lines.push('The review covered ' + full.length + ' full ' + (full.length === 1 ? 'chapter' : 'chapters') + ', counting story messages only.\n' + full.join(', ') + '.');
    const covered = new Set((item.readings ?? []).filter(row => row.kind === 'chapter' && Number.isSafeInteger(row.count) && row.count > 0).map(row => row.file));
    const requested = mentionedChapters(question);
    if (requested.length) {
        const files = [...new Set([...expectedFiles, ...covered])];
        const missing = requested.filter(n => {
            const matches = files.filter(file => chapterNumber(file) === n);
            return matches.length !== 1 || !covered.has(matches[0]);
        });
        lines.unshift(missing.length ? 'I can’t confirm full coverage of ' + missing.map(n => 'Chapter ' + n).join(', ') + '.'
            : 'Confirmed in full — ' + requested.map(n => 'Chapter ' + n).join(', ') + '.');
    } else if (expectedFiles.length && !item.remote && /chapters?|all|entire|everything|reading (?:log|history|coverage)/i.test(question)) {
        const missing = expectedFiles.filter(file => !covered.has(file)).map(file => file.replace(/\.jsonl$/, ''));
        if (missing.length) lines.unshift('No full coverage recorded for ' + missing.join(', ') + '.');
        else if (expectedFiles.length > 1) lines.unshift('This run included the current chapter and all ' + (expectedFiles.length - 1) + ' verified links as they were then.');
    }
    if (partial.length) lines.push('Selected messages or excerpts only — ' + partial.join(', ') + '.');
    if (!full.length && !partial.length) lines.push('This record does not confirm any full chapters.');
    if (books.length) lines.push('Lorebooks consulted — ' + books.join(', ') + '.');
    const usage = item.receipt?.usage;
    if (usage?.requests) lines.push('Original task · ' + usage.requests + (usage.requests === 1 ? ' request' : ' requests')
        + ' · ' + (usage.estimated ? '≈' : '') + usage.tokens.toLocaleString() + ' tokens.');
    if (/\b(?:messages?|entries|exact|numbers?)\b/i.test(question)) {
        const sources = new Set();
        for (const step of item.receipt?.activity ?? []) {
            for (const row of step.chapters) sources.add(row.file.replace(/\.jsonl$/, '') + ' · ' + row.messages + (row.excerpt ? ' (excerpt)' : ''));
            for (const row of step.books) sources.add(row.book + ' · ' + row.entries.join(', '));
        }
        if (sources.size) lines.push([...sources].join('\n'));
    }
    if (item.citations?.length === 30 && !item.receipt?.activity) lines.push('The older version kept at most 30 citations. This answer reached that limit.');
    if (full.length || partial.length) lines.push('Coverage records what was submitted then. Citations show only selected references.');
    return lines.join('\n\n');
}
