export const MAX_EDIT_SPAN = 480;
export const CHAT_EDIT_REVISION = 'chloChatEditRevision';

export function isEditableTurn(turn) {
    return !turn?.is_system && typeof turn?.mes === 'string' && !!turn.mes.trim();
}

export function textEditSource(turn) {
    return {
        text: turn.mes,
        speaker: typeof turn.name === 'string' ? turn.name : '',
        user: !!turn.is_user,
        swipe: Number.isSafeInteger(turn.swipe_id) ? turn.swipe_id : null,
        date: typeof turn.send_date === 'string' || typeof turn.send_date === 'number' ? turn.send_date : null,
    };
}

export function matchesEditSource(turn, source) {
    if (!isEditableTurn(turn) || !source) return false;
    const actual = textEditSource(turn);
    return Object.entries(actual).every(([key, value]) => source[key] === value);
}

export function validEditPair(before, after) {
    return typeof before === 'string' && before.length > 0 && before.length <= MAX_EDIT_SPAN
        && typeof after === 'string' && after.length <= MAX_EDIT_SPAN && before !== after;
}

/** All offsets refer to the unmodified text. A rejected patch set never changes it. */
export function applyTextEdits(text, edits) {
    if (typeof text !== 'string' || !Array.isArray(edits) || !edits.length) return null;
    const sorted = [...edits].sort((a, b) => a?.start - b?.start);
    const result = [];
    let cursor = 0;
    for (const edit of sorted) {
        if (!edit || !Number.isSafeInteger(edit.start) || edit.start < cursor || !validEditPair(edit.before, edit.after)) return null;
        const end = edit.start + edit.before.length;
        if (end > text.length || text.slice(edit.start, end) !== edit.before) return null;
        result.push(text.slice(cursor, edit.start), edit.after);
        cursor = end;
    }
    result.push(text.slice(cursor));
    const updated = result.join('');
    return updated.trim() ? updated : null;
}

export function editedTurn(turn, text) {
    const next = { ...turn, mes: text };
    if (Array.isArray(turn.swipes) && Number.isSafeInteger(turn.swipe_id) && turn.swipe_id >= 0 && turn.swipe_id < turn.swipes.length) {
        next.swipes = [...turn.swipes];
        next.swipes[turn.swipe_id] = text;
    }
    if (turn.extra && Object.hasOwn(turn.extra, 'token_count')) {
        next.extra = { ...turn.extra };
        delete next.extra.token_count;
    }
    if (Array.isArray(next.swipes) && Array.isArray(turn.swipe_info) && turn.swipe_info[turn.swipe_id]?.extra && Object.hasOwn(turn.swipe_info[turn.swipe_id].extra, 'token_count')) {
        next.swipe_info = [...turn.swipe_info];
        const info = turn.swipe_info[turn.swipe_id];
        const extra = { ...info.extra };
        delete extra.token_count;
        next.swipe_info[turn.swipe_id] = { ...info, extra };
    }
    return next;
}
