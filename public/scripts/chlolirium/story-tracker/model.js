export const trackerFormat = 'chlolirium-story-timeline-v1';
export const trackerHeader = 'Story Tracker: current continuity';
export const trackerBlockLabels = Object.freeze({
    'chlo-tracker-timeline': 'Timeline',
    'chlo-tracker-flashbacks': 'Flashbacks',
    'chlo-tracker-cast': 'Cast, Bonds & Thoughts',
});
export const defaultTrackerFeatures = Object.freeze({ timeline: true, cast: true, thoughts: true, bonds: true, flashbacks: true });
export const maxTimelineEntries = 2000;
export const maxBondScore = 20;
export const maxThoughtLength = 250;
const previousThoughtCutoff = 200;
const thoughtSentences = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;
const thoughtSentenceEnd = /[.!?…。！？]["'’”»」』）)\]}*_]*$/u;
const thoughtAbbreviation = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr)\.$/i;
const dayMs = 86_400_000;
const dayParts = ['morning', 'afternoon', 'evening', 'night'];
const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const numberWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
    'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty'];
const clean = (x, length) => typeof x === 'string' ? x.trim().slice(0, length) : '';
const name = (x) => clean(x, 80);
const names = (x) => Array.isArray(x) ? [...new Set(x.slice(0, 40).map(name).filter(Boolean))] : [];
const bondScore = value => {
    const number = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
    return Number.isSafeInteger(number) ? Math.min(maxBondScore, Math.max(0, number)) : undefined;
};
const actorKey = actor => actor.normalize('NFKC').toLowerCase();
const pairKey = pair => pair.map(actorKey).sort().join('\0');
const literal = data => JSON.stringify(data).replaceAll('{{', '\\u007b\\u007b').replaceAll('}}', '\\u007d\\u007d');

const actorPattern = actor => new RegExp(
    '(?<![\\p{L}\\p{N}])' + actor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}])', 'iu',
);

function bondPair(value) {
    const pair = names(value);
    return pair.length === 2 && actorKey(pair[0]) !== actorKey(pair[1]) ? pair : null;
}

function attractionFrom(value, pair) {
    if (!Array.isArray(value)) return undefined;
    const actors = names(value).map(actor => actor.toLowerCase());
    return pair.filter(member => actors.includes(member.toLowerCase()));
}

export function normalizeBonds(rows) {
    const pairs = new Map();
    for (const row of Array.isArray(rows) ? rows.slice(0, 120) : []) {
        const pair = bondPair(row?.pair);
        if (!pair) continue;
        const spark = bondScore(row.spark) ?? 0;
        const from = spark > 0 ? attractionFrom(row.attractionFrom, pair) : undefined;
        pairs.set(pairKey(pair), { pair, spark, grudge: bondScore(row.grudge) ?? 0,
            ...(from?.length ? { attractionFrom: from } : {}), ...(row.retired === true ? { retired: true } : {}) });
    }
    return [...pairs.values()];
}

export function bondRoster(cast, actors = []) {
    return new Set([...cast.known, ...cast.present, ...actors].map(actorKey));
}

export function bondsInRoster(rows, roster) {
    return (rows ?? []).filter(row => {
        const pair = bondPair(row?.pair);
        return pair && pair.every(actor => roster.has(actorKey(actor)));
    });
}

export function retainBackgroundBonds(active, previous) {
    const activeKeys = new Set(active.map(row => pairKey(row.pair)));
    return [...active, ...(previous ?? []).filter(row => {
        const pair = bondPair(row?.pair);
        return pair && !activeKeys.has(pairKey(pair));
    })];
}

export function validDate(date) {
    if (typeof date !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return false;
    const instant = new Date(date + 'T00:00:00Z');
    return Number.isFinite(+instant) && instant.toISOString().slice(0, 10) === date;
}

export function validTime(time) {
    return typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time);
}

function addDays(date, days) {
    return new Date(Date.parse(date + 'T00:00:00Z') + days * dayMs).toISOString().slice(0, 10);
}

export function calendarDays(start, end) {
    return Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / dayMs);
}

function elapsedTime(clock, minutes) {
    if (!clock.time) return { ...clock, relativeMinutes: (clock.relativeMinutes ?? 0) + minutes };
    const [h, m] = clock.time.split(':').map(Number);
    const total = h * 60 + m + minutes;
    const local = total % 1440;
    const time = String(Math.floor(local / 60)).padStart(2, '0') + ':' + String(local % 60).padStart(2, '0');
    return { date: addDays(clock.date, Math.floor(total / 1440)), time };
}

export function parseTimeline(data) {
    if (data?.format !== trackerFormat || !clean(data.name, 120) || !validDate(data.clock?.date)
        || (data.clock.time && !validTime(data.clock.time)) || !Array.isArray(data.events) || data.events.length > maxTimelineEntries) {
        throw new Error('Choose a Story Tracker timeline with valid story dates.');
    }
    const clock = { date: data.clock.date, ...(data.clock.time ? { time: data.clock.time } : {}),
        ...(dayParts.includes(data.clock.part) ? { part: data.clock.part } : {}),
        ...(!data.clock.time && Number.isSafeInteger(data.clock.relativeMinutes) && data.clock.relativeMinutes > 0
            ? { relativeMinutes: data.clock.relativeMinutes } : {}) };
    const events = data.events.map(row => {
        if (!validDate(row?.date) || !clean(row.text, 260) || (row.time && !validTime(row.time))) {
            throw new Error('Every timeline entry needs a valid date and a description.');
        }
        const kind = row.kind === 'plan' ? 'plan' : 'event';
        if (kind === 'event' && (row.date > clock.date
            || (row.date === clock.date && row.time && clock.time && row.time > clock.time))) {
            throw new Error('A completed event is ahead of the current story clock. Mark it as planned or correct the clock.');
        }
        return { date: row.date, ...(row.time ? { time: row.time } : {}), text: clean(row.text, 260), kind };
    }).sort((a, b) => a.date.localeCompare(b.date));
    const present = names(data.cast?.present);
    const known = names([...present, ...names(data.cast?.known)]);
    const bonds = normalizeBonds(data.bonds);
    return { name: clean(data.name, 120), flashbackBook: clean(data.flashbackBook, 180),
        state: { clock, events, cast: { present, known }, bonds, bondActors: [...new Set(bonds.flatMap(row => row.pair))], thoughts: [] } };
}

function citedRow(rows, value) {
    const index = typeof value?.message === 'string' && /^\d+$/.test(value.message) ? Number(value.message) : value?.message;
    return rows.find(row => row.index === index);
}

const normalizeQuotes = text => text.replace(/[‘’]/g, '\'').replace(/[“”]/g, '"');

/** Locate a unique quote and return its original wording and offset. */
export function sourceEvidence(rows, value) {
    const row = citedRow(rows, value);
    const quote = clean(value?.quote, 360);
    if (!row || !quote || quote.length < Math.min(4, row.text.trim().length)) return null;
    const exact = row.text.includes(quote);
    const text = exact ? row.text : normalizeQuotes(row.text);
    const match = exact ? quote : normalizeQuotes(quote);
    const index = text.indexOf(match);
    if (index < 0 || text.indexOf(match, index + 1) >= 0) return null;
    return { row, index, quote: row.text.slice(index, index + quote.length) };
}

function bondSource(rows, value) {
    const row = citedRow(rows, value);
    const normalize = text => normalizeQuotes(text.normalize('NFKC')).replace(/\s+/g, ' ').trim();
    const quote = normalize(clean(value?.quote, 360));
    return row && quote.length >= 4 && normalize(row.text).includes(quote) ? row : null;
}

/** Prepare a compact second pass for evidenced candidates omitted from the broad review. */
export function focusUntrackedBonds(cast, bonds, passages) {
    const roster = names([...cast.known, ...cast.present, ...bonds.flatMap(row => row.pair)]);
    const known = new Set(bonds.map(row => pairKey(row.pair)));
    const patterns = roster.map(actor => ({ actor, pattern: actorPattern(actor) }));
    const focus = new Map();
    const sources = [];
    for (const passage of passages) {
        const mentioned = patterns.filter(({ pattern }) => pattern.test((passage.title ?? '') + '\n' + passage.text));
        let message;
        for (const [i, { actor }] of mentioned.entries()) {
            for (const { actor: other } of mentioned.slice(i + 1)) {
                const pair = bondPair([actor, other]);
                if (!pair) continue;
                const key = pairKey(pair);
                if (known.has(key) || (!focus.has(key) && focus.size >= 8)) continue;
                if (!focus.has(key)) focus.set(key, { pair, messages: [] });
                const { messages } = focus.get(key);
                if (messages.length >= 2) continue;
                if (message === undefined) {
                    message = sources.length;
                    sources.push({ ...passage, index: message });
                }
                messages.push(message);
            }
        }
    }
    return { sources, focusPairs: [...focus.values()] };
}

function currentEvidence(rows, value) {
    const evidence = sourceEvidence(rows, value);
    if (!evidence) return null;
    const { row, index, quote } = evidence;
    const context = row.text.slice(Math.max(0, index - 280), index + quote.length);
    return /\b(?:flashback|years? (?:ago|earlier|prior)|remember(?:ed|ing)?|recalled?|back when|thought back)\b/i.test(context) ? null : evidence;
}

function readAmount(word) {
    if (/^\d+$/.test(word)) return Number(word);
    const [main, ones] = word.toLowerCase().split(/[- ]/);
    const index = numberWords.indexOf(main);
    if (index < 20) return ones === undefined ? index : -1;
    const single = ones === undefined ? 0 : numberWords.indexOf(ones);
    if (single < 0 || single > 9) return -1;
    return (index - 18) * 10 + single;
}

export function witnessedClock(clock, rows, evidence) {
    const source = currentEvidence(rows, evidence);
    if (!source) return null;
    const { row, index, quote } = source;
    const before = row.text.slice(Math.max(0, index - 280), index);
    const lineStart = before.split('\n').at(-1);
    // A transition must start a narration sentence rather than be a claim made in dialogue.
    if (!/(?:^|[.!?]\s+)[\s*#_—>-]*$/.test(lineStart)
        || /[“"]/.test(lineStart.replace(/“[^”]*”|"[^"]*"/g, ''))) return null;
    const tail = row.text.slice(index, index + Math.max(130, quote.length)).split('\n')[0];
    if (/\b(?:flashback|years? ago|remember(?:ed|ing)?|recalled?|back when|if we|would be|will be|tomorrow)\b/i.test(before + ' ' + tail)) return null;

    const stated = quote.match(/^(?:on\s+)?([1-9]\d{3}-\d{2}-\d{2})\b/i);
    const written = quote.match(/^(?:on\s+)?([a-z]+)\s+(\d{1,2})(?:,?\s+)([1-9]\d{3})\b/i);
    let date = stated?.[1];
    if (!date && written) {
        const month = months.indexOf(written[1].toLowerCase()) + 1;
        date = written[3] + '-' + String(month).padStart(2, '0') + '-' + written[2].padStart(2, '0');
    }
    if (date && row.role === 'user' && validDate(date) && date > clock.date) return { date };

    const next = quote.match(/^(?:by\s+)?(?:the\s+)?(?:next|following)\s+(day|morning|afternoon|evening|night)\b/i);
    if (next) {
        const part = next[1].toLowerCase();
        return { date: addDays(clock.date, 1), ...(part !== 'day' ? { part } : {}) };
    }

    const duration = quote.match(/^(\d{1,3}|[a-z]+(?:[- ][a-z]+)?)\s+(minutes?|hours?|days?)\s+(?:later|had passed)\b/i);
    if (duration) {
        const amount = readAmount(duration[1]);
        const unit = duration[2].toLowerCase();
        if (amount <= 0) return null;
        if (unit.startsWith('day')) {
            if (row.role !== 'user' || amount > 366) return null;
            return { date: addDays(clock.date, amount), ...(clock.time ? { time: clock.time } : {}) };
        }
        const minutes = amount * (unit.startsWith('hour') ? 60 : 1);
        if (minutes > 12 * 60) return null;
        return elapsedTime(clock, minutes);
    }

    const at = quote.match(/^(?:at|it was)\s+(\d{1,2}:\d\d)(?:\s*(a\.?m\.?|p\.?m\.?))?(?=[\s,.!]|$)/i);
    if (at) {
        const [h, m] = at[1].split(':').map(Number);
        const hour = at[2] ? h % 12 + (at[2][0].toLowerCase() === 'p' ? 12 : 0) : h;
        const time = String(hour).padStart(2, '0') + ':' + String(m).padStart(2, '0');
        if (validTime(time) && (!at[2] || (h >= 1 && h <= 12)) && (!clock.time || time >= clock.time)) return { date: clock.date, time };
    }
    return null;
}

function readObject(text) {
    const raw = String(text ?? '').trim();
    const fenced = raw.startsWith('{') ? null : raw.match(/\x60{3}(?:json)?\s*(\{[\s\S]*?\})\s*\x60{3}/i);
    let value;
    try {
        value = JSON.parse(fenced?.[1] ?? raw);
    } catch {
        throw new Error('The tracking model returned unreadable JSON.');
    }
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('The tracker didn’t return a readable update.');
    return value;
}

function confirmsPermanentSeparation(evidence) {
    const { row, index, quote } = evidence;
    const before = row.text.slice(Math.max(0, index - 280), index).split(/[.!?\n]/).at(-1);
    const after = /[.!?]$/.test(quote) ? '' : row.text.slice(index + quote.length, index + quote.length + 160).match(/^[^.!?\n]*[.!?]?/)?.[0] ?? '';
    const sentence = before + quote + after;
    const permanent = /\b(?:will|would|shall)\s+(?:never|not(?:\s+ever)?)\b[^.!?\n]{0,80}\b(?:meet|see|cross\s+paths|encounter)\b[^.!?\n]{0,80}\bagain\b/i;
    return permanent.test(quote) && !/[“”"?]/.test(sentence)
        && !/\b(?:if|maybe|hope|wish|thought|feared|promised|swore|said|until|unless|likely)\b/i.test(sentence);
}

function parseBondUpdates(rows, evidenceRows, allowRetirement, roster) {
    const updates = [];
    for (const row of rows.slice(0, 120)) {
        const pair = bondPair(row?.pair);
        if (!pair) continue;
        if (row.retire === true) {
            const evidence = allowRetirement ? currentEvidence(evidenceRows, row) : null;
            if (evidence && confirmsPermanentSeparation(evidence)) updates.push({ pair, retire: true });
            continue;
        }
        const evidence = bondSource(evidenceRows, row);
        if (!evidence) continue;
        const quote = clean(row.quote, 360);
        if (roster && pair.some(actor => !roster.has(actorKey(actor)) && !actorPattern(actor).test(quote))) continue;
        const spark = bondScore(row.spark);
        const grudge = bondScore(row.grudge);
        const from = attractionFrom(row.attractionFrom, pair);
        updates.push({ pair, absolute: true, message: evidence.index, ...(spark !== undefined ? { spark } : {}),
            ...(grudge !== undefined ? { grudge } : {}), ...(from !== undefined ? { attractionFrom: from } : {}) });
    }
    return updates;
}

export function readBondHistory(text, rows, focusPairs, roster) {
    const value = readObject(text);
    if (!Array.isArray(value.bonds)) throw new Error('The tracking model didn’t return a relationship review.');
    const updates = parseBondUpdates(value.bonds, rows, false, roster);
    return focusPairs ? updates.filter(update => focusPairs.some(({ pair, messages }) =>
        pairKey(pair) === pairKey(update.pair) && messages.includes(update.message))) : updates;
}

export function applyBondUpdates(bonds, updates) {
    if (!updates.length) return bonds;
    const pairs = new Map(bonds.map(row => [pairKey(row.pair), row]));
    for (const row of updates) {
        const key = pairKey(row.pair);
        const old = pairs.get(key);
        if (old?.retired) continue;
        if (row.retire) {
            if (old) pairs.set(key, { ...old, retired: true });
            continue;
        }
        if (!old && pairs.size >= 120) continue;
        const pair = old?.pair ?? row.pair;
        const spark = row.absolute ? row.spark ?? old?.spark ?? 0 : bondScore((old?.spark ?? 0) + (row.spark ?? 0)) ?? 0;
        const grudge = row.absolute ? row.grudge ?? old?.grudge ?? 0 : bondScore((old?.grudge ?? 0) + (row.grudge ?? 0)) ?? 0;
        const from = spark > 0 ? attractionFrom(row.attractionFrom, pair) ?? old?.attractionFrom : undefined;
        pairs.set(key, { pair, spark, grudge, ...(from?.length ? { attractionFrom: from } : {}) });
    }
    return [...pairs.values()];
}

function isPrivateVoice(who, thought) {
    if (typeof who !== 'string' || typeof thought !== 'string' || !who || !thought) return false;
    const opening = thought.replace(/^[“"'_*\s]+/, '').toLowerCase();
    const speaker = who.toLowerCase();
    const narratorSubject = /^(?:he|she|they)(?:['’](?:s|re|d)|\s+(?:is|are|was|were|seems?|wants?|intends?|plans?|hopes?|knows?|thinks?|wanted|thought|knew|would))\b/;
    const motives = /^(?:(?:the character|the narrator|wants?|intends?|plans?|hopes?|determined)|(?:his|her|their)\s+(?:goal|plan|intention|desire|thought))\b/;
    const namesTheThinker = opening.startsWith(speaker) && /^[\s'’]/.test(opening.slice(speaker.length));
    return !namesTheThinker && !narratorSubject.test(opening) && !motives.test(opening);
}

function concisePrivateThought(who, value) {
    if (!isPrivateVoice(who, value)) return '';
    const text = value.trim();
    if (text.length <= maxThoughtLength && thoughtSentenceEnd.test(text) && !thoughtAbbreviation.test(text)) return text;

    // Keep complete sentences that fit, even when an older save contains a clipped ending.
    let start = 0;
    let paragraph = '';
    for (const { segment, index } of thoughtSentences?.segment(text) ?? []) {
        const end = index + segment.length;
        const sentence = text.slice(start, end).trim();
        if (thoughtAbbreviation.test(sentence)) continue;
        start = end;
        if (!thoughtSentenceEnd.test(sentence)) break;
        if (!paragraph && !isPrivateVoice(who, sentence)) continue;

        const next = paragraph ? `${paragraph} ${sentence}` : sentence;
        if (next.length <= maxThoughtLength) paragraph = next;
        else if (paragraph) break;
    }
    return paragraph || (value.length < previousThoughtCutoff ? text : '');
}

export function privateThoughts(rows) {
    return (rows ?? []).flatMap(row => {
        const thought = concisePrivateThought(row?.who, row?.thought);
        return thought ? [thought === row.thought ? row : { ...row, thought }] : [];
    });
}

function readPrivateThoughts(values, rows, player, allowReplyInference = false) {
    const reply = rows.at(-1);
    if (!reply || !Array.isArray(values)) return [];
    return values.slice(0, 8).flatMap(row => {
        const who = name(row?.who);
        const text = typeof row?.thought === 'string' ? row.thought.trim() : '';
        const inferred = row?.inferred !== false;
        const fromReply = allowReplyInference && inferred && (row?.message == null || citedRow(rows, row) === reply);
        const evidence = fromReply ? null : sourceEvidence(rows, row);
        if (!fromReply && evidence?.row !== reply) return [];
        const speaker = actorKey(who);
        if (speaker === actorKey(player) || rows.some(source => source.role === 'user' && actorKey(source.speaker ?? '') === speaker)) return [];
        if (!inferred && normalizeQuotes(text) !== normalizeQuotes(evidence.quote)) return [];
        const thought = concisePrivateThought(who, inferred ? text : evidence.quote);
        return thought ? [{ who, thought, inferred }] : [];
    }).slice(0, 4);
}

export function readRetriedThoughts(text, reply, player = '') {
    return readPrivateThoughts(readObject(text).thoughts, [reply], player, true);
}

export function readTrackerUpdate(text, state, rows, features = defaultTrackerFeatures, previous, player = '') {
    const value = readObject(text);
    if ((features.timeline && !Object.hasOwn(value, 'clock'))
        || (features.bonds && !Array.isArray(value.bonds))) {
        throw new Error('The tracker didn’t return a complete update.');
    }
    const observedClock = features.timeline && value.clock ? witnessedClock(state.clock, rows, value.clock) : null;
    const clock = observedClock ?? previous?.clock ?? null;
    const evidence = features.timeline ? currentEvidence(rows, value.event) : null;
    const summary = clean(value.event?.text, 240);
    const event = evidence && summary && (value.event.kind === 'plan' || (clock && clock.date > state.clock.date))
        && !/\b(?:flashback|recalled|remembers?|used to|years? ago)\b/i.test(summary)
        ? { date: (clock ?? state.clock).date, ...((clock ?? state.clock).time ? { time: (clock ?? state.clock).time } : {}),
            kind: value.event.kind === 'plan' ? 'plan' : 'event', text: summary } : null;
    const present = features.cast && Array.isArray(value.present) && currentEvidence(rows, value.castEvidence)
        ? names(value.present) : previous?.present ?? null;
    const roster = bondRoster(state.cast, [...(state.bondActors ?? []), ...(present ?? []), ...state.bonds.flatMap(row => row.pair)]);
    const observedBonds = features.bonds ? parseBondUpdates(value.bonds, rows, true, roster) : [];
    const bonds = [...(previous?.bonds ?? []), ...observedBonds];
    const bondActors = [...new Set([...(previous?.bondActors ?? []), ...observedBonds.filter(row => !row.retire).flatMap(row => row.pair)])];
    const thoughts = features.thoughts ? readPrivateThoughts(value.thoughts, rows, player) : null;
    const keepThoughts = !thoughts?.length && previous?.thoughts != null;
    const note = features.timeline && value.clock && !observedClock ? 'Time cue was unclear. The story clock was kept at its last supported point.' : '';
    const thoughtsWithoutCast = keepThoughts ? previous.thoughtsWithoutCast : features.thoughts && !features.cast;
    return {
        clock, event: event ?? previous?.event ?? null, present, bonds, bondActors,
        thoughts: keepThoughts ? previous.thoughts : thoughts,
        ...(thoughtsWithoutCast ? { thoughtsWithoutCast: true } : {}),
        note,
    };
}

function presentSpeaker(who, present) {
    const exact = present.find(actor => actorKey(actor) === actorKey(who));
    if (exact) return exact;
    const aliases = present.filter(actor => actorPattern(actor).test(who) || actorPattern(who).test(actor));
    return aliases.length === 1 ? aliases[0] : null;
}

export function foldTrackerUpdate(state, update) {
    const clock = update.clock ?? state.clock;
    const events = [...state.events];
    const plan = update.event?.kind === 'plan' ? update.event : null;
    const day = clock.date > state.clock.date && !events.some(row => row.kind !== 'plan' && row.date === clock.date)
        ? { date: clock.date, kind: 'event', text: update.event?.kind === 'event' && update.event.date === clock.date ? update.event.text : 'A new story day begins.' }
        : null;
    for (const event of [day, plan].filter(Boolean)) {
        if (events.some(row => row.date === event.date && row.time === event.time && row.text === event.text && row.kind === event.kind)) continue;
        if (events.length >= maxTimelineEntries) throw new Error('This timeline is full. Export it before starting a new part.');
        events.push(event);
    }
    const present = update.present ?? state.cast.present;
    const known = names([...present, ...state.cast.known]);
    let thoughts = privateThoughts(update.thoughts ?? state.thoughts);
    if (update.thoughts && !update.thoughtsWithoutCast && present.length) {
        thoughts = thoughts.flatMap(thought => {
            const who = presentSpeaker(thought.who, present);
            return who ? [{ ...thought, who }] : [];
        });
    }
    const bondActors = [...new Set([...(state.bondActors ?? []), ...(update.bondActors ?? [])])];
    return { clock, events, cast: { present, known }, bonds: applyBondUpdates(state.bonds, update.bonds), bondActors, thoughts };
}

export const flashbackGuidance = 'Flashbacks are optional background. Keep each event in its own time and respect who witnessed or learned about it. A memory can stay unspoken or subtly shape a gesture, tone or brief remark. Avoid retelling it unless the scene calls for it.';

export function flashbackEntries(book) {
    return Object.entries(book?.entries ?? {})
        .filter(([, row]) => row && !row.disable && !row.constant && !row.chloFlashback?.paused && clean(row.content, 1))
        .map(([id, row]) => ({
            id, title: clean(row.comment, 140) || 'Flashback', era: clean(row.chloFlashback?.era, 100),
            when: clean(row.chloFlashback?.when, 320),
            cues: Array.isArray(row.key) ? row.key.slice(0, 8).map(key => clean(key, 85)).filter(Boolean) : [],
            text: clean(row.content, 4000),
        }));
}

export function readFlashbackIds(text, entries, maximum = 2) {
    const { ids } = readObject(text);
    if (!Array.isArray(ids)) throw new Error('The tracker couldn’t tell which flashbacks fit.');
    const byId = new Map(entries.map(row => [row.id, row]));
    return [...new Set(ids.filter(id => typeof id === 'string'))].map(id => byId.get(id)).filter(Boolean).slice(0, maximum);
}

export function buildTrackerBlocks(state, flashbacks, includeThoughts = false, features = defaultTrackerFeatures) {
    const { clock, events, cast, bonds } = state;
    const first = events.find(row => row.kind !== 'plan')?.date;
    const thoughts = features.thoughts && includeThoughts ? privateThoughts(state.thoughts) : [];
    const castBlock = {
        ...(features.cast ? { sceneCast: cast } : {}),
        ...(features.bonds ? { relationships: bonds.filter(row => !row.retired) } : {}),
        ...(thoughts.length ? { thoughts } : {}),
    };
    return {
        'chlo-tracker-timeline': features.timeline ? [trackerHeader,
            'Use the author’s saved in-world clock and event order. These dates supersede conflicting dates in summaries and Lorebooks. Plans and memories do not advance the clock. Only advance it with clear narration.',
            literal({ clock, ...(first ? { calendarDaysSinceFirstEvent: calendarDays(first, clock.date) } : {}),
                timeline: events.filter(row => row.kind !== 'plan'), plans: events.filter(row => row.kind === 'plan') }),
        ].join('\n') : '',
        'chlo-tracker-flashbacks': features.flashbacks && flashbacks.length ? [
            'Story Tracker: relevant flashbacks',
            flashbackGuidance,
            literal(flashbacks.map(row => ({ title: row.title, era: row.era, memory: row.text }))),
        ].join('\n') : '',
        'chlo-tracker-cast': Object.keys(castBlock).length ? [
            'Story Tracker: cast and bonds',
            ...(features.cast ? ['Use the scene cast as a continuity cue.'] : []),
            ...(features.bonds ? ['Use the relationship scores as continuity cues. Spark and Grudge range from 0 to 20, and 0 means no evidence of that feeling. Attraction belongs to the characters listed in attractionFrom. Let present actions change relationships naturally.'] : []),
            ...(thoughts.length ? ['These are private lines of inner monologue. Inferred lines are tentative, and other characters cannot hear these thoughts.'] : []),
            literal(castBlock),
        ].join('\n') : '',
    };
}

export function buildTrackerPrompt(state, flashbacks) {
    return Object.values(buildTrackerBlocks(state, flashbacks)).filter(Boolean).join('\n\n');
}
