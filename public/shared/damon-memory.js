export const memoryCategories = {
    personal: 'Personal preferences',
    writing: 'Writing style',
    frontend: 'Frontend and settings',
    story: 'Story-specific preferences',
    correction: 'Learned corrections',
};

export const memoryDefaults = { enabled: true, mode: 'review', share: true, corrections: true, budget: 512 };
export const memoryModes = { review: 'Ask first', auto: 'Automatic', explicit: 'Explicit only' };
export const maxPreferenceLength = 500;

export function preferenceKey(text) {
    return text.toLowerCase().replace(/^(?:please|пожалуйста)[,\s]+/u, '').replace(/[.!…\s]+$/u, '').replace(/\s+/gu, ' ');
}

export function validPreference(text) {
    return typeof text === 'string' && !!text.trim() && text.length <= maxPreferenceLength
        && !/(?:\b(?:password|api[ _-]?key|access token|secret key|bearer|sk-[\w-]{12,})\b|парол[ья]|ключ api)/iu.test(text);
}

function category(text) {
    if (/\b(?:(?:this|my|our) (?:story|chat|roleplay|campaign)|for (?:this )?character|chapters?|storyline|canon)\b|в эт(?:ой истории|ом чате)|сюжет|глав[аеуы]/iu.test(text)) return 'story';
    if (/\b(?:prose|writing|words?|wording|grammar|translate|translations?|dialogue|punctuation|paragraphs?|dashes|sentences?|editing|rewrit\w*)\b|стил[ьяе]|перевод|правк|диалог|текст|тире/iu.test(text)) return 'writing';
    if (/\b(?:settings?|themes?|colou?rs?|font|widgets?|sidebar|tracker|summaries|model|preset|frontend|interface)\b|настройк|шрифт|интерфейс|виджет|трекер/iu.test(text)) return 'frontend';
    return 'personal';
}

// Learn only from short, direct author messages. No transcript mining, model
// output, selected text or additional model requests. Keep the author's words.
export function preferenceCandidate(question, history, settings) {
    if (!settings.enabled || !validPreference(question) || /[\r\n\x60?]|^(?:["“«*>]|\/)|\b(?:agents?|specialists?|routines?|rules?|permissions?|approval|consent)\b|агент|правил[аоу]|разрешени|согласие/iu.test(question)) return;
    const message = question.trim().replace(/^(?:damon|д[эе]мон)[,!\s]+/iu, '').replace(/^(?:please|пожалуйста)[,\s]+/iu, '');
    const command = /^(?:remember(?:\s+(?:that|this))?|save (?:this )?(?:to|in) (?:your )?(?:personal )?memory|запомни(?:,? что)?|сохрани в память)[:,\s]+(.+)$/iu.exec(message);
    const text = (command?.[1] ?? message).trim();
    if (!text || /^(?:remember (?:when|where|why|how|whether|the time|to (?:add|delete|create|run|change))\b|запомни (?:как|когда) )/iu.test(message)) return;
    if (command) return { text, category: category(text), explicit: true };
    if (settings.mode === 'explicit' || /[.!]\s+\S|(?:do not|don['’]t) (?:save|remember)|не запоминай/iu.test(text)) return;
    if (/^(?:i (?:prefer|always prefer|like|love|dislike|hate|usually use|don['’]t like|would prefer)|my (?:preferred|favorite|favourite)|when (?:editing|polishing|translating) my)\s|^(?:я (?:предпочитаю|люблю|не люблю|обычно использую)|мне (?:нравится|нравятся|не нравится)|при (?:редактировании|переводе))\s/iu.test(text)) {
        return { text, category: category(text) };
    }
    if (settings.corrections && /^(?:stop|avoid|keep|never|always|don['’]t|do not|не надо|не|перестань|всегда|никогда|сохраняй)\s/iu.test(text)
        && history.some(row => row.receipt?.direct && preferenceKey(row.question) === preferenceKey(text))) {
        return { text, category: category(text) === 'story' ? 'story' : 'correction' };
    }
}

// Prefer pinned entries, then matching words and the newest preferences.
// Only send text and category, never IDs, settings or pending suggestions.
export async function memoryContext({ settings, entries }, question, count) {
    if (!settings.enabled) return {};
    const words = text => new Set(text.toLowerCase().match(/[\p{L}\d]{3,}/gu));
    const query = words(question);
    const ranked = entries.filter(row => !row.pending).map(row => ({
        row, matches: [...words(row.text)].filter(word => query.has(word)).length,
    })).sort((a, b) => b.row.pinned - a.row.pinned || b.matches - a.matches || b.row.updated - a.row.updated);
    const personalMemory = [];
    let size = 0;
    for (const { row: { text, category } } of ranked) {
        personalMemory.push({ text, category });
        size += text.length + 30;
        if (size >= settings.budget * 6) break;
    }
    while (personalMemory.length) {
        const input = JSON.stringify({ personalMemory });
        const bytes = new TextEncoder().encode(input).length;
        if (bytes <= settings.budget) return { personalMemory };
        const tokens = await count(input) || bytes;
        if (tokens <= settings.budget) return { personalMemory };
        const keep = Math.floor(personalMemory.length * settings.budget / tokens);
        if (!keep && personalMemory.length > 1) personalMemory.splice(1);
        else personalMemory.splice(keep);
    }
    return {};
}
