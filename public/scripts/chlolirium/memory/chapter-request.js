// Resolve only explicit chapter references against the open chat and verified
// links. Numbers in dates, message citations and summary schedules are unrelated.
const chapterList = /(?:\b(?:chapters?|ch\.)|глав[аыуе]?)\s*#?\s*(\d+(?:\s*(?:,\s*(?:and\s+)?|and|&|vs\.?|versus|with|и|с|[-–—]|through|to)\s*\d+)*)/giu;
const currentChapter = /\b(?:this|current|active|open|whole|entire|full|my) (?:whole |entire |full )?(?:chapter|chat)\b|(?:этой|эту|текущую|текущей) глав/iu;
const recap = /\b(?:summari[sz]e|summary|summaries|recap|retell|overview|synopsis|events?|timeline|compare|comparison|differences?|review|reread|read|look through|go through|check|search|reconstruct|whole|entire|full|what happened|what happens|tell me about|walk me through)\b|перескаж|резюме|что (?:произошло|случилось|было)|сравни|событи|прочита/iu;
const messageRange = /(?:\b(?:messages?|msgs?\.?)|сообщени(?:ях|я|е|й))\s*(?:(?:from|с)\s*)?#?\s*(\d+)(?:\s*(?:[-–—]|to|through|thru|and|по|до)\s*(?:message\s*)?#?\s*(\d+))?|#(\d+)\s*[-–—]\s*#?(\d+)/giu;

// Chapter titles in Additional references belong to the Lorebook. Resolving
// their numbers as linked chats would send the wrong originals to the model.
const referenceField = /\b(?:additional references?|summary (?:references?|context)|references? for (?:my |the )?(?:future |new )?summaries)\b|дополнительн\p{L}* (?:контекст|источник\p{L}*)/iu;
const referenceAction = /\b(?:pin|unpin|include|exclude|incorporate|add|remove|use|check|uncheck|select|deselect|tick|untick)\b|добавь|закрепи|убери|используй|отметь/iu;
const futureSummaries = /\b(?:every|each|all|future|subsequent|new) (?:new |future )?summar(?:y|ies)\b|\bas additional context for (?:my |the )?summaries\b|\balways\b.*\b(?:summari[sz]ing|summaries)\b|(?:кажд|будущ|нов)\p{L}* (?:сводк|резюме|саммари)/iu;

export function mentionedChapters(question) {
    const requested = new Set();
    for (const [, list] of question.matchAll(chapterList)) {
        const numbers = list.match(/\d+/g).map(Number);
        if (/[-–—]|through|to/i.test(list) && numbers.length === 2 && numbers[1] - numbers[0] <= 100) {
            for (let i = numbers[0]; Number.isSafeInteger(i) && i <= numbers[1]; i++) requested.add(i);
        } else {
            for (const n of numbers) requested.add(n);
        }
    }
    return [...requested];
}

export function chapterNumber(file) {
    const title = file.replace(/\.jsonl$/, '');
    return Number((title.match(/\bchapter\s*#?\s*(\d+)/i) ?? title.match(/(\d+)\D*$/))?.[1]);
}

export function referenceRequest(question) {
    return referenceAction.test(question) && (referenceField.test(question) || futureSummaries.test(question));
}

export function chapterRequest(question, current, linked) {
    if (referenceRequest(question)) return { references: true };
    const files = new Set();
    const rest = question.replace(chapterList, (_, list) => {
        let numbers = list.match(/\d+/g).map(Number);
        if (/[-–—]|through|to/i.test(list)) {
            if (numbers.length !== 2 || numbers[1] < numbers[0] || numbers[1] - numbers[0] > linked.length) {
                throw new Error('Check the chapter range and saved links.');
            }
            const [start, end] = numbers;
            numbers = Array.from({ length: end - start + 1 }, (_, i) => start + i);
        }
        for (const n of numbers) {
            const matches = [current, ...linked.map(row => row.file)].filter(file => chapterNumber(file) === n);
            if (!matches.length) throw new Error('Chapter ' + n + ' is not linked. Review Linked chapters in Memory settings.');
            if (matches.length > 1) throw new Error('More than one linked chapter has number ' + n + '. Check Linked chapters.');
            files.add(matches[0]);
        }
        return '';
    });
    if (currentChapter.test(rest) && recap.test(question) && !/\b(?:schedule|settings|reminders?|interval)\b/i.test(question)) files.add(current);

    const ranges = [...rest.matchAll(messageRange)];
    if (ranges.length > 1) throw new Error('Ask about one message range at a time.');
    if (ranges.length) {
        const [, first, last, from, to] = ranges[0];
        const start = Number(first ?? from);
        const end = Number(last ?? to ?? first);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start) {
            throw new Error('Use an ascending message range, for example messages 15–30.');
        }
        if (!files.size) files.add(current);
        return { files: [...files], range: { start, end } };
    }

    if (!files.size) return {};
    if (files.size > 1 || recap.test(question) || files.has(current) || !/[\p{L}\d]/u.test(rest)) {
        return { files: [...files] };
    }
    // A focused lookup such as “When did Lee mention Osaka in Chapter 2?”
    // still uses ranked passages within the named file.
    return { chapter: [...files][0] };
}
