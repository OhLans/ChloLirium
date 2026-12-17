// Short, versioned help topics. No remote documentation request or profile
// data. Include only the sections relevant to the author's question.
const topics = [
    ['Conversation', /memory|history|home page|chlolirium|remember|forget|context|conversation|previous|access|front[ -]?end|памят|контекст|истори/iu,
        'Home and character chats share one Damon log of the latest 30 private exchanges. The divider labels a change of view. Click the model name in the widget to check the connection independently in each view. The roleplay is separate. Ordinary conversation and questions about Damon follow you both ways on the same connection. Story and tool evidence, scoped replies and different connections can limit replay. Auto uses up to four exchanges plus extra short private exchanges within 8,000 characters. Custom and Maximum allow up to 30. The final request must still fit its token budget. Personal memory holds preferences separately under Damon → Memory.'],
    ['Visibility', /memory|history|messages?|divider|see|sent|miss|access|conversation|front[ -]?end|remember|контекст|сообщени|видишь/iu,
        'The widget displays saved exchanges. The model receives the current question and selected history. Each position is an exchange numbered from 1, oldest first, before that request. awareness.historyPositions identifies the supplied turns in order. viewChanges marks the starting position of each Home or chat section, including dividers in the shared log. historyOmissions groups skipped positions by topic, scoped source, connection, window or token budget. previousRequest.scope describes the preceding request only. An absent receipt cannot prove what was sent before. Expand the token count below a reply for its details. Use these facts when explaining gaps. Never assume a new view cleared the log.'],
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
    ['Controls', /setting|theme|interface|widget|front[ -]?end|tool|permission|mode|connection|subscription|token|budget|настрой|интерфейс|токен/iu,
        'The moon opens Damon settings. General controls access, per-request context and total task budget. Connections selects the model and reasoning effort. Appearance changes the widget. Context and Tools expose inspections and routines. Ask is read-only. Review requires approval. Act can apply explicit widget or reminder changes. A usage total measures tokens, not the remaining subscription allowance.'],
];

export function guideFor(question) {
    const selected = topics.filter(([, test]) => test.test(question));
    return Object.fromEntries((selected.length ? selected : [topics[0], topics.at(-1)]).slice(0, 4)
        .map(([key, , text]) => [key, text]));
}

// Counts describe the payload *after* filtering and budget trimming. Keep
// the private activity ledger and excluded exchanges out of model context.
export function describeRequest(input) {
    if (!input.awareness) return;
    const { historyPositions, historyOmissions } = input.awareness;
    if (historyPositions && historyPositions.length > (input.history?.length ?? 0)) {
        const removed = historyPositions.splice(0, historyPositions.length - (input.history?.length ?? 0));
        (historyOmissions.budget ??= []).push(...removed);
    }
    Object.assign(input.awareness, {
        exchangesIncluded: input.history?.length ?? 0,
        preferencesIncluded: input.personalMemory?.length ?? 0,
        recentMessages: input.recent?.length ?? 0,
        excerpts: input.passages?.length ?? 0,
        profiles: input.profiles?.length ?? 0,
        bookEntries: input.entries?.length ?? 0,
    });
}

export function knowledgeTopic(question) {
    return /\b(?:how (?:does|do|can|is|are)|explain|where (?:is|are|can)|what (?:is|are))\b.*\b(?:the tracker|the story tracker|flashbacks?|chapter retrieval|swipes?|memory|lorebooks?|story memory|personal memory|prompt assembly|presets?|chlolirium)\b.*\b(?:work|works|configured|chosen|retrieved|stored|selected|activated|sent|used|triggered|mean|saved|retrieval)\b/i.test(question);
}
