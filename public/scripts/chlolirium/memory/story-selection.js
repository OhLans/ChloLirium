// Match complete title words, including Cyrillic, never a partial name.
const normalize = text => (text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
const title = file => file.slice(0, -6);
const series = file => title(file).replace(/(?:[\s_–—-]+(?:chapter\s*|глава\s*)?)\d{1,5}$/iu, '').trim();
const numbered = /^(?:chapter|глав[аы]) \d+$/iu;
const ignored = /^(?:chat|story|chapter|character|other|this|my|a|the|you|home|default|current|чат|глава)$/iu;

export function storyQuestion(text) {
    return /\b(?:chapters?|story|chats?|timeline|messages?|read|recap|summari[sz]e|what happened|when did|first learn\w*|actually know|remember when|compare|look up|search|summary settings|memory settings|automatic summaries|summary reminders|summarization settings)\b|глав[аыеу]|в чат|истори|прочита|сравни|когда|перескаж|настройк/iu.test(text);
}

export function resolveStories(text, catalog, session) {
    const question = ' ' + normalize(text) + ' ';
    const mentions = (name, within = question) => name && !ignored.test(name) && within.includes(' ' + name + ' ');
    const compare = /\b(?:compare|versus|vs|both stories|between)\b|сравн/iu.test(text);
    // A name in a question about the current scene can be an NPC. Do not
    // jump to another card just because that character also has saved chats.
    if (!session.frontend && !compare && !/\b(?:chapters?|story|chats?|read|recap|search|look up|settings (?:for|in))\b|глав|чат|истори|прочита|настройк/iu.test(text)) return;
    const matches = [];
    for (const { avatar, name, files } of catalog) {
        const card = [normalize(name), normalize(avatar.slice(0, -4))].find(value => mentions(value));
        const remainder = card ? question.replace(' ' + card + ' ', ' ') : question;
        const groups = new Map();
        for (const file of files) {
            const key = series(file);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(file);
        }
        for (const [label, rows] of groups) {
            // A standalone "Chapter 2" means the active story unless qualified.
            const exact = rows.filter(file => mentions(normalize(title(file))) && (!numbered.test(normalize(title(file))) || card || session.frontend));
            const unqualified = !card && exact.length && numbered.test(normalize(title(exact[0])));
            const named = mentions(normalize(label), remainder);
            if (!exact.length && !named && !card) continue;
            const score = unqualified ? 0 : exact.length ? 3 : named ? 2 : 1;
            matches.push({ avatar, label, files: exact.length ? exact : rows, score, card, active: avatar === session.avatar && rows.includes(session.file) });
        }
    }
    if (!matches.length) {
        if (session.frontend && !session.group && /\b(?:chapter[s]?[\s#]+\d|my (?:story|chat)|what happened in|read .+ (?:chat|chapters?))\b|глав[аыуе]\s*\d/iu.test(text)) {
            return { clarify: 'Which saved story should I look up? Include its title or character name and chapter number.' };
        }
        return;
    }
    const best = Math.max(...matches.map(row => row.score));
    let selected = matches.filter(row => row.score === best || (compare && row.score >= 2));
    if (selected.length > 1 && !compare && selected.some(row => row.card) && selected.every(row => row.label === selected[0].label)) {
        selected = selected.filter(row => row.card);
    }
    if (selected.length > 1 && (!compare || selected.length > 2 || new Set(selected.map(row => row.label)).size !== selected.length)) {
        const options = selected.slice(0, 5).map(row => row.avatar.slice(0, -4) + ' / ' + row.label);
        return { clarify: 'Which story do you mean? Please include a specific chat title. ' + options.join(' · ') };
    }
    if (selected.length === 1 && selected[0].active && selected[0].files.includes(session.file)) return;
    return selected;
}
