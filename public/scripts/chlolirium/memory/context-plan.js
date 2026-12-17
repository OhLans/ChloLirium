// Pick sources locally, before opening books, looking up titles or searching transcripts.
// Explicit tools and attachments are resolved separately by the assistant.
const followUp = /^(?:(?:please|then|and) )?(?:yes|why|when|continue|try again|test again|rerun|tell me more|anything else|go on|what else|how so|да|почему|продолжай)[?!. ]*$/iu;
const revise = /^(?:(?:please|then|and) )?(?:do|fix|apply|correct|change|refine|shorten|edit|remove|merge|explain|rewrite|expand|show|use|make|what about|how about) (?:it|that|this|those|them|these|the (?:first|second|third|last|two|other)|everything|all)\b/i;
export function continuesTopic(text) {
    return followUp.test(text) || (revise.test(text) && !/\b(?:lorebooks?|settings?|panels?|theme|tracker|presets?|chapters?|messages?)\b/i.test(text));
}

const memorySettings = [
    /\b(?:summary settings|memory settings|(?:automatic|previous|relevant|auto) summar(?:y|ies)|auto(?:matically)? summar\w*|reminders?|summary (?:schedule|interval|warning|mode|threshold|frequency|destination|limit)|(?:recall|token) budget|flashback (?:cooldown|limit|settings|selection instructions)|automatic recall)\b/i,
    /\b(?:(?:enable|disable|turn on|turn off|configure|schedule).*(?:summar\w*|flashbacks?|recall)|how (?:often|many messages).*summar\w*|summar\w*.*(?:every|interval|automatic\w*|enabled|disabled|settings|schedule))\b/i,
    /настройк\p{L}* (?:памят|саммари|резюме)|напоминани|автоматич\p{L}* (?:саммари|резюме)/iu,
];
const app = /\b(?:front[ -]?end|chlolirium|sillytavern|interface|settings?|theme|fonts?|widgets?|sidebar|buttons?|panels?|menus?|css|api|extensions?|how (?:can|do) I (?:open|find|enable|disable)|help me (?:get started|with the app))\b|интерфейс|настройк|виджет/iu;
const prose = /\b(?:translate|grammar|polish|proofread|punctuation|spellings?|paraphrase|synonyms?|sound natural|(?:edit|shorten|rewrite) (?:this|my|a) (?:text|paragraph|passage|sentence|line))\b|переведи|грамматик/iu;
const storyCues = [
    /\b(?:story|storylines?|scenes?|roleplay|timeline|plot|backstory|characters?|persona|speakers?|inconsisten\w*|contradict\w*|recap|retell|summari[zs]e|summary|summaries|flashbacks?|promis\w*|unresolved commitments)\b/i,
    /\b(?:(?:our|this|current|the|previous|last) (?:chat|messages?|repl(?:y|ies))|draft (?:me )?(?:(?:my|a|the|next) )*reply|what happens|when did|remember (?:when|the))\b/i,
    /\b(?:what|where|why|how|who|when) (?:did|will|are|were|should|do) (?:we|they|he|she)\b/i,
    /\b(?:he|she|they) (?:said|did|told|asked|knows?|knew|learn\w*|remembers?)\b/i,
    /\b(?:does|did|would|could|has) (?!you\b)(?:[\p{L}'-]+ ){1,3}(?:know|find out|learn\w*|tell|say|meet|hear|see|remember|believe)\b/iu,
    /сцен[аеу]|персонаж|сюжет|когда|перескаж|что (?:было|случилось|произошло)|знает ли|вспомни/iu,
];

// An edit or translation needs the selection alone unless it also asks
// for a continuity check. A book name or mention of a character isn't enough.
export function comparesStory(question) {
    return /\b(?:chapters?|ch\.\s*#?\d+|(?:our|this|the|current|previous) (?:story|chat|scene)|story events|(?:messages?|msgs?)\s*#?\d+|earlier events|previous events|continuity|canon|what happened|(?:last|previous|recent|original) (?:reply|messages?))\b|#\d+\s*[-–—]\s*#?\d+|глав[аеыу]|истори|событи|сообщени/iu.test(question);
}

// A chapter heading in a Lorebook is an entry label. Keep the original text
// for the model, but use the same cleaned request to select and resolve chats.
export function bookStoryRequest(question) {
    const scope = question
        .replace(/\[\s*(?:chapter|ch\.|глава)\s*#?\s*\d+\s*\]/giu, '')
        .replace(/\bchapter (?:summar(?:y|ies)|recaps?|entries|titles?|headings?)\b/gi, '');
    if (scope === question) return question;
    return scope
        .replace(/\b(?:for|in) each chapter\b/gi, '')
        .replace(/\b(?:of|for) (?:our|the|this|my) story\b/gi, '');
}

export function questionTopic(question, { previous, mentionsCharacter, hasBook } = {}) {
    if (assistantQuestion(question)) return 'general';
    if (memorySettings.some(rule => rule.test(question))) return 'settings';
    if (app.test(question) || (prose.test(question) && !comparesStory(question))) return 'general';
    if (recallQuestion(question) || comparesStory(question) || storyCues.some(rule => rule.test(question)) || mentionsCharacter) return 'story';
    if (hasBook && /\b(?:edit|shorten|condense|compress|trim|optimi[sz]e)\b/i.test(question)) return 'excerpts';
    if (continuesTopic(question) && ['story', 'settings', 'excerpts'].includes(previous)) return previous;
    return 'general';
}

export function sourcePlan(stage, question, topic, group, previous) {
    const trackerStatus = stage === 'tool-tracker'
        && ((previous === 'tracker-status' && continuesTopic(question))
            || /\b(?:(?:not|isn['’]t|won['’]t|doesn['’]t|stopped)\b.*\b(?:updat\w*|work\w*|run\w*)|stopped|broken|fails? to update)\b|не (?:работает|обновляется)/iu.test(question))
        && !comparesStory(question);
    const story = !trackerStatus && (['originals', 'tool-tracker', 'tool-diagnostic', 'tool-prepare', 'tool-flashback', 'tool-prompt'].includes(stage)
        || (stage === 'tool-books' && comparesStory(bookStoryRequest(question)))
        || (stage === 'tool-writing' && comparesStory(question))
        || (topic === 'story' && (stage === 'search' || (stage === 'tool-frontend' && !!group))));
    const appHelp = stage === 'tool-frontend' && (app.test(question) || /\b(?:app|tools?|help|lorebooks?|how (?:can|do) I)\b|лорбук/iu.test(question));
    let historyTopic = stage;
    if (trackerStatus) historyTopic = 'tracker-status';
    else if (stage === 'search' || stage === 'originals') historyTopic = topic;
    else if (stage === 'tool-frontend') historyTopic = story ? 'story' : 'general';
    else if (story && ['tool-books', 'tool-writing'].includes(stage)) historyTopic = stage + '-story';
    return { story, trackerStatus, appHelp, historyTopic };
}

// An answer can quote any source from its turn. Unknown older turns stay
// visible in the log without being replayed into unrelated requests.
export function relatedTurn(row, topic, follow) {
    if (row.localMemory || row.remote) return false;
    const source = row.receipt?.topic ?? (row.general ? 'general' : undefined);
    if (source === 'general') return true;
    return source === topic && (topic === 'story' || follow);
}

const filler = new Set(('the and are was were has have had not this that these those about with from who what when where why how ' +
    'did does can could would should his her she they their for you your our into also know knows actually said tell which ' +
    'там что как когда где это или для про она его кто они уже так ли знает').split(' '));
export function keywords(text) {
    return new Set((text.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []).filter(term => !filler.has(term)));
}

// A question about the reader can contain the words "chat", "chapter" and
// "remember". Resolve this intent before tools or any story catalog lookup.
const selfCues = [
    /\b(?:your (?:own )?(?:memory|memories|capabilities|limitations|retrieval|conversation history)|(?:damon|assistant)[’']s (?:memory|context|retrieval)|(?:our|my) (?:private )?(?:conversations?|chats?) (?:with you|with damon))\b/i,
    /\bwhat (?:can|could|do) you (?:actually )?(?:see|access|recall|remember)(?: here| right now| about me| in (?:this|the) chat)?[?!. ]*$/i,
    /\bhow (?:much|many) (?:of |past |previous )?(?:our |my |the )?(?:messages|conversation|history|exchanges|chat).*(?:see|sent|retain|access|remember|receive)\b/i,
    /\bhow (?:do you|does (?:the )?(?:app|chlolirium)) (?:retrieve|decide which|choose which|select|remember|pick|load|assemble|use context)\b/i,
    /\b(?:why did you (?:read|retrieve|use|search|open|pick|choose)|why (?:were|did) (?:these|those|you)|how did you (?:select|choose|find))\b.*\b(?:messages?|chapters?|excerpts?|sources?|tokens?|descriptions?|passages?)\b/i,
    /\bhow (?:does|do) (?:chapter retrieval|flashbacks?|personal memory|the memory system) work\b/i,
    /(?:тво[яюей]|сво[яюей]) памят|как ты (?:выбираешь|запоминаешь|видишь)|что ты (?:видишь|обо мне помнишь)/iu,
];

export function privateQuestion(text) {
    return /\b(?:what (?:did I (?:ask|tell|say to) you|did we (?:discuss|agree|decide)|you (?:told|asked) me|I (?:asked|told) you)|(?:do you )?remember (?:my preferences?|our (?:last |previous )?(?:conversation|discussion)|when I (?:told|asked) you))\b|что (?:мы обсуждали|я тебе (?:говорил[аи]?|сказал[аи]?))/iu.test(text)
        && !/\b(?:roleplay|in the story|chapter \d+|message #?\d+)\b/iu.test(text);
}

export function assistantQuestion(text) {
    return privateQuestion(text) || selfCues.some(rule => rule.test(text))
        || (/\b(?:front[ -]?end|chlolirium|interface)\b/i.test(text) && /\b(?:understand|remember|recall|know|access|see|context|retriev\w*|memory|workings|how (?:it|you) works?)\b/i.test(text));
}

// For a request about our conversation, bring a relevant older exchange back
// into the normal history window. Only rank turns already allowed in this scope.
export function historyWindow(rows, question, limit) {
    if (rows.length <= limit || !privateQuestion(question)) return rows.slice(-limit);
    const terms = recallTerms(question).filter(word => !/^(?:asked|ask|told|tell|said|discuss|discussed|agreed|decide|earlier|talked|conversation|last|previous|our|topic)$/.test(word));
    const earlier = rows.slice(0, -2).map((row, i) => {
        const words = keywords(row.question + ' ' + row.answer);
        return { i, score: terms.filter(word => words.has(word)).length };
    }).filter(row => row.score > 0).sort((a, b) => b.score - a.score || b.i - a.i);
    const chosen = new Set(earlier.slice(0, limit - 2).map(row => row.i));
    for (let i = rows.length - 1; chosen.size < limit; i--) chosen.add(i);
    return rows.filter((_, i) => chosen.has(i));
}

export function recallQuestion(text) {
    return /\b(?:(?:do|can|could|would) you (?:still )?(?:remember|recall)|remind me (?:of|about|what|when|who|why|how)|what happened (?:with|to|at|that)|(?:find|recall|remember|look up) (?:the |that |our )?(?:flashback|incident|time when|memory of))\b|помнишь|напомни|вспомни/iu.test(text);
}

// Rank by the concrete subject rather than words shared by every question.
export function recallTerms(text) {
    const words = keywords(text);
    return [...words].filter(word => !/^(?:remember|recall|still|remind|time|those|these|about|happened|happen|incident|flashbacks?|please|damon|something|thing|with|there|from|when|where|before|could|would|помнишь|вспомни|напомни|было|мне|про)$/.test(word));
}

export function rankMemories(entries, question) {
    const terms = recallTerms(question);
    const score = text => {
        const words = keywords(text);
        return terms.filter(word => words.has(word)).length;
    };
    return entries.map(row => ({ row, score: 3 * score([row.title, row.when, ...(row.cues ?? [])].join(' ')) + score(row.text) }))
        .filter(item => item.score).sort((a, b) => b.score - a.score).slice(0, 3).map(item => item.row);
}
