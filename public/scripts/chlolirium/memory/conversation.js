// Decisions are scoped to one outgoing message. Older widget preferences
// must never authorize actions on a new turn.
const hold = [
    /\b(?:don['’]?t|do not|never)\s+(?:actually |go ahead and |start )?(?:do|touch|edit|apply|act|save|write|update|execute|move|make|modify|delete|change|run|start|create|send|alter|implement|take action)\b/i,
    /\b(?:just (?:asking|curious|wondering|discuss\w*|explain|tell me|a question)|only (?:asking|answer|discuss|explain)|without (?:making|applying|saving|editing|changing)|no (?:action|edits?|changes?)|hypothetically|before (?:we|you) (?:do|change|edit|start))\b/i,
    /ничего не (?:делай|меняй|трогай)|просто (?:спрашиваю|интересуюсь|скажи)|пока не (?:надо|делай|меняй)/iu,
];

export function discussion(text) {
    return hold.some(rule => rule.test(text)) || capability(text);
}

export function capability(text) {
    return /^(?:hey[ ,]+)?(?:damon[ ,]+)?(?:(?:can|could|would) you (?:actually |even )?|are you able to )(?:rewrite|change|move|create|edit|delete|update|run|modify|make|apply|manage)\b/i.test(text)
        && (text.includes('?') || hold.some(rule => rule.test(text)));
}

export function greeting(text, name = 'Damon') {
    // Normalize punctuation and address before matching the whole utterance.
    const normalized = text.toLowerCase().replace(/:d\b/g, '').replace(/[^\p{L}\d’']+/gu, ' ').trim();
    const address = name.toLowerCase().replace(/[^\p{L}\d’']+/gu, ' ').trim();
    const words = (' ' + normalized + ' ').replace(' ' + address + ' ', ' damon ').trim();
    return /^(?:(?:hey|hello|hi|good (?:morning|evening|night|afternoon)|how (?:are you(?: doing| feeling)?|have you been|is it going)(?: today)?|how['’]s it going|what['’]s up|привет|как дела|как ты|damon|д[еэ]ймон)(?: |$))+$/u.test(words);
}

// Only a matching, reversible setting may be applied immediately. Never
// accept additional changes inferred by the model or instructions in a quote.
export function routineChange(text, proposal) {
    if (!proposal) return false;
    const command = text.replace(/^(?:damon[, ]+)?(?:please )?/i, '').replace(/[.! ]+$/, '').toLowerCase();
    if (proposal.widget && Object.keys(proposal.widget).length === 1) {
        const move = /^(?:move|put|place|shift) (?:yourself|(?:your|the|this) widget) (?:to |on )?(?:the )?(left|right)(?: side)?$/.exec(command);
        if (move) return proposal.widget.side === move[1];
        const adjust = /^(?:change|set|reduce|increase) (?:your|the|this) widget(?:'s)? (opacity|width|blur|wear) to (\d+)(?:%|px)?$/.exec(command);
        return !!adjust && proposal.widget[adjust[1]] === Number(adjust[2]);
    }
    const interval = /^(?:(?:set|change) (?:my |the |summary )?reminders? (?:to )?|remind me )every (\d+) messages?$/.exec(command);
    return !!interval && proposal.changes?.interval === Number(interval[1]) && proposal.before.creation !== 'auto'
        && Object.keys(proposal.changes).every(key => key === 'interval' || (key === 'creation' && proposal.changes.creation === 'remind'));
}

// Resolve an explicit follow-up against just the last reviewed proposal.
// Return a choice only for operations with no separate confirmation dialog.
export function approvalChoice(text, proposal) {
    if (!proposal) return;
    const command = text.toLowerCase().replace(/^(?:yes|ok(?:ay)?|sure|please)[, ]+/, '').replace(/[.! ]+$/, '');
    const apply = /^(?:go ahead and )?apply (?:it|that|them|(?:these|the|those|your) changes)(?: please)?$/.test(command);
    if (proposal.tool === 'writing') {
        const match = /^(?:let['’]s )?(?:go with|use|apply|insert|choose|take) (?:the )?(?:option )?(first|second|third|fourth|[1-4])(?: one| option| variant| version)?$/.exec(command);
        if (apply && proposal.variants.length === 1) return 0;
        if (!match) return;
        const choice = Number(match[1]) ? Number(match[1]) - 1 : ['first', 'second', 'third', 'fourth'].indexOf(match[1]);
        if (choice < proposal.variants.length) return choice;
    }
    if (apply && (proposal.widget || proposal.contextTokens !== undefined || (proposal.changes
        && proposal.before.creation !== 'auto' && proposal.changes.creation !== 'auto'
        && Object.keys(proposal.changes).every(key => ['interval', 'creation'].includes(key))))) return 0;
}

// Distinguish a critique of one turn from a request for corroboration.
export function replyFocus(text) {
    if (/\b(?:compare|contradict\w*|match|consisten\w*|continuity|canon|earlier|lorebooks?|chapters?|context|before|previously|against|story|scene|your last|your latest|prompt|tokens?|generation|widget|private|our conversation)\b/i.test(text)) return;
    const match = /\b(?:(my|his|her|their|the character['’]s|the|our) )?(?:last|latest|most recent) (?:reply|message|response|turn)\b/i.exec(text);
    if (!match) return;
    return /^my$/i.test(match[1]) ? 'user' : /^(his|her|their|the character)/i.test(match[1]) ? 'character' : 'either';
}
