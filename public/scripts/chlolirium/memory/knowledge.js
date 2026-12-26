// Short, versioned help topics. No remote documentation request or profile
// data. Include only the sections relevant to the author's question.
const topics = [
    ['Conversation', /memory|history|home page|chlolirium|remember|forget|context|conversation|previous|access|front[ -]?end|памят|контекст|истори/iu,
        'One connection, reasoning level and context budget apply in Home and every chat. The divider records a view switch. The saved conversation continues until cleared. Your dialogue continues in order across topics, models, providers and accounts. Switching connections sends earlier conversation to the newly selected model within the context budget. Context per request leaves room for instructions and the reply. Older exchanges stay in the log. Personal memory is managed separately. Current screen labels show what is open, not the contents of files.'],
    ['Visibility', /memory|history|messages?|divider|see|sent|miss|access|conversation|front[ -]?end|remember|контекст|сообщени|видишь/iu,
        'The log numbers exchanges from 1, oldest first. historyPositions identifies the pairs supplied this time. Ranges are inclusive. historyOmissions.budget lists older turns that did not fit. Saved note sharing controls separate background notes. Dialogue includes memory commands, reminders and reviews. A connection change never removes exchanges. since compares this request with the last completed one. Entered and left refer to context, not deletion. Expand the token count for Conversation selection. No live monitoring between requests.'],
    ['Recall', /recall|retriev|search|chapter|passage|source|front[ -]?end|memory|глав|поиск|памят/iu,
        'Memory → Library manages linked chapters. An ordinary story search ranks passages by words or meaning and takes up to six excerpts. A link alone supplies no chapter text. Explicit reads of a chapter or range can use multiple requests. Review details → Reading history lists consulted messages and books. Ask about this review uses saved findings.'],
    ['Flashbacks', /flashback|past scene|memories|recollection|фл[еэ]шб/iu,
        'Memory → Flashbacks manages an assigned Lorebook, situational cues and cooldown. A flashback is a specific earlier incident, even a small joke. Preserve era, witnesses and misunderstandings. Keep the date of the recollection separate. A passing reference, character trait or private thought alone is insufficient. A callback can be implicit. Possible flashbacks in Damon → General controls reminders separately from roleplay recall.'],
    ['Story Memory', /summar|story memory|consolidat|саммари|резюме/iu,
        'Memory → Story Memory reviews uncovered messages and consolidates summaries. Additional references stay selected across drafts. Check the chapter’s creation mode, interval and chosen book before diagnosing a missing summary. A reminder alone does not save anything.'],
    ['Tracker', /track|thought|bond|swipe|lavender milk|трекер/iu,
        'Extensions → Story Tracker configures features and agents. Timeline is separate from cast, thoughts and bonds. Check the active chat link, enabled features and Tracker status. Saved swipe history can restore a prior state. Thought sharing and updating are separate choices.'],
    ['Generation', /prompt|preset|lorebook|activat|inject|generat|пресет|лорбук/iu,
        'Lorebooks → Library and Entries manages keys and entries. Presets controls prompt order. Memory → Inspector shows accepted recall. Prompt inspection uses the last captured chat request in this tab. The prompt for a story reply is separate from Damon’s private conversation.'],
    ['Navigation', /agent|specialist|extensions?|expansions?|plugins?|installed|saved chat|групп|агент|расширени/iu,
        'Ask for saved titles, read a named chat or group, or combine a chat with a Lorebook edit. Extensions lists installed features. Inspect supported defaults for Story Tracker, Story Memory and Guided Generations. Agents are shared across views. Approval creates a saved agent or runs a one-time task after approval. Its source is shown on the card. Damon combines the findings with the conversation.'],
    ['Controls', /setting|theme|interface|widget|front[ -]?end|tool|permission|mode|connection|subscription|token|budget|настрой|интерфейс|токен/iu,
        'The moon opens Damon settings. General controls per-request context and total task budget. Statistics shows usage and context per exchange. Connections selects the model and reasoning effort. Appearance changes the widget. Context and Tools expose inspections and routines. Questions invite discussion. Explicit widget or reminder changes can take effect directly. Other changes need approval. A usage total measures tokens, not the remaining subscription allowance.'],
];

export function guideFor(question) {
    const selected = topics.filter(([, test]) => test.test(question));
    return Object.fromEntries((selected.length ? selected : [topics[0], topics.at(-1)]).slice(0, 4)
        .map(([key, , text]) => [key, text]));
}

// Keep comparison inputs out of the model payload and the persisted receipt.
// Multiple budget probes must compare against the original, untrimmed positions.
const baselines = new WeakMap();

export function compactPositions(numbers) {
    if (numbers.length <= 40) return numbers.slice();
    const result = [];
    for (let i = 0; i < numbers.length; i++) {
        const first = numbers[i];
        while (numbers[i + 1] === numbers[i] + 1) i++;
        result.push(first === numbers[i] ? first : first + '-' + numbers[i]);
    }
    return result;
}

function positions(values = []) {
    const result = new Set();
    for (const value of values) {
        const [start, end = start] = String(value).split('-').map(Number);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end - start > 1000000) continue;
        for (let i = start; i <= end; i++) result.add(i);
    }
    return result;
}

export function compareWithPrevious(scope, receipt, previous, origin) {
    const prior = previous?.receipt;
    const before = prior?.awareness;
    if (!prior) scope.since = { baseline: 'First recorded request' };
    else if (!before?.screen || !before?.settings) scope.since = { baseline: 'Earlier request lacks a comparable record' };
    else {
        const changed = {};
        for (const section of ['screen', 'settings']) {
            const old = before[section], current = scope[section];
            for (const key of new Set([...Object.keys(old), ...Object.keys(current)])) {
                if (old[key] !== current[key]) changed[key] = [old[key] ?? null, current[key] ?? null];
            }
        }
        // Report a switch without exposing account or saved profile IDs.
        const connectionChanged = prior.provider !== receipt.provider
            || (typeof prior.route === 'string' && prior.route !== receipt.route);
        scope.since = { changed, viewChanged: previous.origin !== origin, connectionChanged };
        if (previous.receipt.ruleStamp && receipt.ruleStamp !== previous.receipt.ruleStamp) scope.since.rulesChanged = true;
        baselines.set(scope, { before: positions(before.historyPositions) });
    }
}

// Recompute after every trim, including a retry or the final synthesis of a long read.
export function describeRequest(input) {
    const scope = input.awareness;
    if (!scope) return;
    if (scope.historyPositions) {
        const state = baselines.get(scope) ?? {};
        if (!state.all) {
            state.all = scope.historyPositions;
            baselines.set(scope, state);
            for (const [key, values] of Object.entries(scope.historyOmissions)) scope.historyOmissions[key] = compactPositions(values);
        }
        const offset = Math.max(0, state.all.length - (input.history?.length ?? 0));
        const active = state.all.slice(offset);
        scope.historyPositions = compactPositions(active);
        if (offset) scope.historyOmissions.budget = compactPositions(state.all.slice(0, offset));
        else delete scope.historyOmissions.budget;
        if (state.before) {
            const current = new Set(active);
            scope.since.entered = compactPositions(active.filter(i => !state.before.has(i)));
            scope.since.left = compactPositions([...state.before].filter(i => !current.has(i)));
        }
    }
    Object.assign(scope, {
        exchangesIncluded: input.history?.length ?? 0,
        preferencesIncluded: input.personalMemory?.length ?? 0,
        recentMessages: input.recent?.length ?? 0,
        excerpts: input.passages?.length ?? 0,
        profiles: input.profiles?.length ?? 0,
        bookEntries: input.entries?.length ?? input.bookEntries?.length ?? input.books?.reduce((n, b) => n + b.entries.length, 0) ?? input.contents?.length ?? 0,
        selectedTextSupplied: !!(input.selection || input.selectedMessage),
    });
}

export function knowledgeTopic(question) {
    return /\b(?:how (?:does|do|can|is|are)|explain|where (?:is|are|can)|what (?:is|are))\b.*\b(?:the tracker|the story tracker|flashbacks?|chapter retrieval|swipes?|memory|lorebooks?|story memory|personal memory|prompt assembly|presets?|chlolirium)\b.*\b(?:work|works|configured|chosen|retrieved|stored|selected|activated|sent|used|triggered|mean|saved|retrieval)\b/i.test(question);
}

// Fit whole exchanges after accounting for the actual evidence, instructions
// and receipt. Retry from the full transcript when the evidence changes.
export async function fitDialogue(data, history, fits) {
    if (!history?.length) return fits(data);
    data.history = history;
    if (await fits(data)) return true;
    let low = 1, high = history.length;
    while (low < high) {
        const middle = Math.floor((low + high) / 2);
        data.history = history.slice(middle);
        if (await fits(data)) high = middle;
        else low = middle + 1;
    }
    data.history = history.slice(low);
    return fits(data);
}
