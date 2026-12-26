// Free text is never an input to tool selection. The initial request contains
// only the dialogue, normal private context and an allowlist for this view.
const commonTools = ['help', 'widget', 'appearance', 'preset', 'extension', 'rules', 'routine', 'specialist',
    'books', 'organize', 'review', 'saved chat'];
const chapterTools = ['story', 'recall', 'chapters', 'last user reply', 'last character reply', 'last reply',
    'settings', 'entries', 'summary', 'references', 'continuity', 'merge', 'flash review', 'tracker', 'tracker diagnostics',
    'flashback', 'diagnostic', 'prepare', 'routing', 'prompt'];

export function conversationChoices({ restricted, frontend, group, messages, profiles, linked, book, review, previousBooks, previousChat, view }) {
    if (restricted) return { reads: [], tools: review ? ['saved review'] : [] };
    const reads = ['interface', 'saved chat titles', 'read chat', 'lorebooks', 'preset parameters'];
    const tools = [...commonTools];
    if (review) tools.push('saved review');
    if (previousBooks) tools.push('previous books');
    if (previousChat) tools.push('previous chat');
    if (view?.book && view.uid != null) tools.push('open entry');
    if ((!frontend || group) && messages) reads.push('recent scene');
    if (!frontend) {
        tools.push(...chapterTools);
        reads.push('tracker status');
        if (linked) reads.push('linked excerpts');
        if (book) reads.push('lorebook entries');
        if (profiles) reads.push('profiles');
    }
    return { reads, tools };
}

// Accept identifiers only. No model-supplied paths, arbitrary arguments, edits,
// replacement questions or permission to share a prompt.
export function chooseTool(response, offered) {
    if (!offered.includes(response.tool) || response.lookup != null) return;
    const tool = response.tool;
    if (tool === 'extension' && !['memory', 'tracker', 'guided'].includes(response.extension)) return;
    const prompts = response.prompts === 'all' ? 'all' : Array.isArray(response.prompts)
        ? response.prompts.filter(key => typeof key === 'string' && key.length <= 64).slice(0, 32) : undefined;
    const books = ['books', 'open entry', 'previous books'].includes(tool);
    if (response.scope === 'chapters' && (!books || !offered.includes('chapters'))) return;
    const saved = (books || tool === 'saved chat') && (response.scope === 'saved' || response.scope === 'saved settings');
    return {
        tool, scope: saved || (books && response.scope === 'chapters') ? response.scope : undefined,
        extension: tool === 'extension' ? response.extension : undefined,
        prompts: tool === 'extension' || tool === 'tracker' ? prompts : undefined,
        readOnly: response.readOnly === true,
    };
}

// Explicitly attached controls and user-selected tools bypass discovery.
export function attachedTool({ target, force, share }) {
    if (share) return 'prompt';
    if (force) return force;
    if (target?.kind === 'book') return 'books';
    if (target?.kind === 'setting') return 'appearance';
    if (target?.kind === 'message') return 'message';
    if (['writing', 'tracker', 'preset'].includes(target?.kind)) return target.kind;
}

const workflows = {
    help: 'frontend', 'open entry': 'books', 'previous books': 'books', 'tracker diagnostics': 'tracker',
    appearance: 'appearance', books: 'books', writing: 'writing', tracker: 'tracker', extension: 'extension',
    specialist: 'specialist', rules: 'rules', routine: 'routine', routing: 'routing', preset: 'preset',
    prompt: 'prompt', flashback: 'flashback', prepare: 'prepare', diagnostic: 'diagnostic',
};

export function sourcePlan(tool, scope) {
    const chapters = scope === 'chapters';
    const saved = scope === 'saved' || scope === 'saved settings';
    const story = chapters || ['story', 'recall', 'chapters', 'summary', 'continuity', 'merge', 'flash review',
        'tracker', 'diagnostic', 'prepare', 'flashback', 'prompt'].includes(tool);
    const intent = { continuity: 'chapter', 'flash review': 'flash', merge: 'merge' }[tool];
    const focus = { 'last user reply': 'user', 'last character reply': 'character', 'last reply': 'either' }[tool];
    const task = tool ? workflows[tool] : 'frontend';
    return { task, intent, focus, story, saved, combined: chapters || (saved && tool !== 'saved chat'),
        trackerStatus: tool === 'tracker diagnostics', appHelp: tool === 'help' };
}

// A contextual search phrase can refine ranking inside an approved source.
// It cannot select a source, alter a file range or replace the user's request.
export function searchPhrase(response, fallback) {
    const query = typeof response.query === 'string' && response.query.trim();
    return query && query.length <= 240 ? query : fallback;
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

const filler = new Set(('the and are was were has have had not this that these those about with from who what when where why how ' +
    'did does can could would should his her she they their for you your our into also know knows actually said tell which ' +
    'там что как когда где это или для про она его кто они уже так ли знает').split(' '));
export function keywords(text) {
    return new Set((text.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []).filter(term => !filler.has(term)));
}

// A message in Damon's conversation can be just above a change of view.
// Resolve that before a reference to "messages" starts a story or report read.
export function dialogueQuestion(text) {
    if (/\b(?:roleplay|in the story|chapter \d+|message #?\d+|saved review|review findings|story messages|lorebook entries)\b/i.test(text)) return false;
    if (/\b(?:can|could|do|did) you (?:actually |still |now )?(?:see|access|receive|remember|read) (?:all |any |both |of |the |our |my |previous |earlier |private )*(?:messages?|exchanges?|conversation|history)\b/i.test(text)) return true;
    const history = /\b(?:my (?:very )?(?:first|last|previous) (?:question|message) to you|(?:our|your|my|the) (?:private |damon )?(?:chat history|conversation history)|(?:our|my|your) private (?:messages?|exchanges?|conversation)|our (?:earlier |previous )?(?:conversation|discussion))\b/i;
    const mine = /\b(?:my (?:\w+ ){0,3}(?:messages?|questions?|replies|reply)|(?:what|something|that) I (?:sent|wrote|said|told|asked)(?: you)?|our (?:earlier |previous )?(?:messages?|exchanges?))\b/i;
    const visibility = /\b(?:see|saw|miss(?:ed)?|forget|forgot|remember|receive[ds]?|sent|supplied|include[ds]?|skip(?:ped)?|lost|find|visible|missing|history|context|home)\b/i;
    return history.test(text) || (mine.test(text) && visibility.test(text))
        || /\b(?:above|below|before|after|across) (?:the |that |this )?(?:divider|separator)\b/i.test(text)
        || /\b(?:home(?: ?page)?|main page)\b.*\b(?:our chat|messages?|conversation|history|context)\b/i.test(text)
        || /(?:видишь|пропустил|получил|помнишь).*(?:мо[иёе] (?:предыдущ\p{L}* )?сообщени|я тебе писала)|(?:выше|ниже) разделителя|наш(?:ей|у|а) переписк/iu.test(text);
}

// The selected connection only determines where the next request goes.
// Carry the dialogue across providers, including exchanges predating receipts.
// Never copy receipts, attached files, proposals, hidden prompts or source data.
export function visibleReminders(reminders) {
    return reminders?.length ? reminders.map(({ text, preview }) => ({ text, preview })) : undefined;
}

export function selectHistory(rows, includePreviews = true) {
    const history = [], historyPositions = [], viewChanges = [];
    for (const [i, row] of rows.entries()) {
        const position = i + 1;
        if (!i || row.origin !== rows[i - 1].origin) {
            const view = !row.origin || row.origin === 'frontend' ? 'Home' : row.origin.startsWith('group:') ? 'Group' : 'Character chat';
            viewChanges.push({ from: position, view });
        }
        const reminders = includePreviews ? visibleReminders(row.reminders) : row.reminders?.map(({ text }) => ({ text }));
        history.push({ ...(reminders && { reminders }), question: row.choice || row.question, answer: row.answer });
        historyPositions.push(position);
    }
    return {
        history,
        scope: { retainedExchanges: rows.length, compatibleExchanges: history.length, historyPositions, historyOmissions: {}, viewChanges },
    };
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
