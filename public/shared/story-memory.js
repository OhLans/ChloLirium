import { getStringHash } from './string-hash.js';

/** A series is deliberately narrow. Other stories about this character are separate. */
export function chapterSeries(file, chats) {
    const title = file.replace(/\.jsonl$/, '');
    const matches = [...title.matchAll(/\d+/g)];
    const parts = matches.map(match => ({
        prefix: title.slice(0, match.index), suffix: title.slice(match.index + match[0].length),
        digits: match[0], number: Number(match[0]),
    })).reverse();
    for (const part of parts) {
        part.rows = chats.flatMap(row => {
            const name = row.file.replace(/\.jsonl$/, '');
            if (!name.startsWith(part.prefix) || !name.endsWith(part.suffix)) return [];
            const middle = name.slice(part.prefix.length, name.length - part.suffix.length);
            return /^\d+$/.test(middle) ? [{ ...row, number: Number(middle) }] : [];
        });
    }
    const best = parts.sort((a, b) => b.rows.length - a.rows.length)[0];
    if (!best || !Number.isSafeInteger(best.number)) return { next: title + ' - 2', earlier: [], label: title };
    const { prefix, suffix, digits, number, rows } = best;
    const label = (prefix.replace(/[\s|—–:-]+$/, '') || suffix.replace(/^[\s|—–:-]+/, '')) || 'Chapters';
    const width = digits.startsWith('0') ? digits.length : 1;
    return {
        label, next: prefix + String(number + 1).padStart(width, '0') + suffix,
        earlier: rows.filter(row => row.number < number).sort((a, b) => a.number - b.number),
    };
}

export function lastStoryTurn(chat) {
    return chat.findLastIndex(row => row && !row.is_system && typeof row.mes === 'string' && row.mes.trim());
}

export function isCarry(row) {
    return Boolean(row?.extra?.chloContinuation && row.extra.chloContinuation.digest === getStringHash(row.mes));
}

export function storyMessages(chat, start = 0, end = chat.length - 1) {
    const messages = [];
    for (let index = start; index <= end && index < chat.length; index++) {
        const message = chat[index];
        if (!message || message.is_system || typeof message.mes !== 'string' || !message.mes.trim() || isCarry(message)) continue;
        messages.push({ index, speaker: message.name ?? '', user: !!message.is_user, text: message.mes });
    }
    return messages;
}

export function sourceDigest(source) {
    return String(getStringHash(JSON.stringify(source)));
}
