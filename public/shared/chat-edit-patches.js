export const MAX_EDIT_SPAN = 480;
export const CHAT_EDIT_REVISION = 'chloChatEditRevision';

const systemRoles = new Set(['system', 'developer', 'tool', 'function']);
// These types identify SillyTavern's generated UI messages in saved chats.
const systemTypes = new Set(['help', 'welcome', 'empty', 'generic', 'slash_commands', 'formatting',
    'hotkeys', 'macros', 'welcome_prompt', 'assistant_note', 'assistant_message']);

export function getEditTurnRole(turn) {
    if (typeof turn?.mes !== 'string' || !turn.mes.trim()) return null;
    const { extra, is_system: hidden } = turn;
    const role = typeof turn.role === 'string' ? turn.role.trim().toLowerCase() : '';
    const name = typeof turn.name === 'string' ? turn.name.trim().toLowerCase() : '';
    if (systemRoles.has(role) || systemTypes.has(extra?.type) || extra?.uses_system_ui || Array.isArray(extra?.tool_invocations)
        || name === 'sillytavern system' || turn.force_avatar === 'img/quill.png') return null;
    if (extra?.type === 'narrator' || role === 'narrator') return 'narrator';
    if (hidden && (name === 'system' || turn.force_avatar === 'img/five.png' || (extra?.type === 'comment' && name === 'note'))) return null;

    const explicitRole = role === 'user' ? 'user' : role === 'assistant' || role === 'character' ? 'character' : null;
    const flag = typeof turn.is_user === 'string' ? turn.is_user.trim().toLowerCase() : turn.is_user;
    const authorRole = [true, 1, 'true', '1'].includes(flag) ? 'user'
        : [false, 0, 'false', '0'].includes(flag) ? 'character' : null;
    // /hide sets is_system on ordinary replies without changing who wrote them.
    // An untyped hidden row still needs evidence that it is authored story text.
    if (hidden && !explicitRole && (!name || !authorRole)) return null;
    return explicitRole ?? authorRole ?? 'character';
}

export function isEditableTurn(turn) {
    return getEditTurnRole(turn) !== null;
}

export function textEditSource(turn) {
    return {
        text: turn.mes,
        speaker: typeof turn.name === 'string' ? turn.name : '',
        user: getEditTurnRole(turn) === 'user',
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
