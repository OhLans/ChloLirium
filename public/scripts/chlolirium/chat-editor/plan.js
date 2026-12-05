import { getEditTurnRole, textEditSource, validEditPair } from '../../../shared/chat-edit-patches.js';

const MAX_BATCH_CHARS = 15_000;
const MAX_TARGET_CHARS = 10_000;
const MAX_TARGETS = 4;
const MAX_CONTEXT_CHARS = 1800;

export function parseMessageNumbers(value, count) {
    const indices = new Set();
    for (const item of value.trim().split(/[,;]\s*/)) {
        const match = item.trim().match(/^#?(\d+)(?:\s*[-–—]\s*#?(\d+))?$/u);
        if (!match) throw new Error('Use message numbers or ranges, for example 12, 14–18.');
        const first = Number(match[1]);
        const last = Number(match[2] ?? match[1]);
        if (first < 0 || last < first || last >= count) throw new Error('Choose message numbers from this chat, in order within each range.');
        for (let index = first; index <= last; index++) indices.add(index);
    }
    return [...indices].sort((a, b) => a - b);
}

function rangeEnd(text, start, end) {
    if (end - start <= MAX_TARGET_CHARS) return end;
    const limit = start + MAX_TARGET_CHARS;
    const window = text.slice(start, limit);
    for (const boundary of ['\n\n', '\n', '. ', ' ']) {
        const position = window.lastIndexOf(boundary);
        if (position > MAX_TARGET_CHARS * .6) return start + position + boundary.length;
    }
    return /[\uD800-\uDBFF]/u.test(text[limit - 1]) ? limit - 1 : limit;
}

export function planReview(turns, { indices, selection = null }) {
    const sources = new Map();
    const batches = [];
    let batch = { targets: [], size: 0 };
    for (const index of indices) {
        const turn = turns[index];
        const role = getEditTurnRole(turn);
        if (!role) continue;
        const source = textEditSource(turn);
        const first = selection?.start ?? 0;
        const last = selection?.end ?? source.text.length;
        if (selection && (selection.index !== index || first < 0 || last > source.text.length || first >= last)) continue;
        if (!source.text.slice(first, last).trim()) continue;
        sources.set(index, source);

        for (let start = first; start < last;) {
            const end = rangeEnd(source.text, start, last);
            const text = source.text.slice(start, end);
            if (batch.targets.length && (batch.size + text.length > MAX_BATCH_CHARS || batch.targets.length >= MAX_TARGETS)) {
                batches.push(batch.targets);
                batch = { targets: [], size: 0 };
            }
            batch.targets.push({ id: String(index) + ':' + start, index, start, end, text, speaker: source.speaker, role });
            batch.size += text.length;
            start = end;
        }
    }
    if (batch.targets.length) batches.push(batch.targets);
    return { batches, sources };
}

function surroundingTurns(turns, targets) {
    const editable = new Set(targets.map(target => target.index));
    const context = new Map();
    for (const target of targets) {
        for (const index of [target.index - 1, target.index + 1]) {
            const turn = turns[index];
            // Hidden story text is eligible when selected, not as incidental context.
            if (editable.has(index) || context.has(index) || turn?.is_system) continue;
            const role = getEditTurnRole(turn);
            if (!role) continue;
            const source = textEditSource(turn);
            const clipped = source.text.length > MAX_CONTEXT_CHARS;
            const text = index < target.index ? source.text.slice(-MAX_CONTEXT_CHARS) : source.text.slice(0, MAX_CONTEXT_CHARS);
            context.set(index, { message: index, text, speaker: source.speaker, role, clipped });
        }
    }
    return [...context.values()].sort((a, b) => a.message - b.message);
}

export function editBatchInput(turns, targets, instruction) {
    return {
        instruction,
        editable: targets.map(({ id, index, start, end, text, speaker, role }) => ({
            id, message: index, speaker, role, text,
            ...(start > 0 ? { precedingText: turns[index].mes.slice(Math.max(0, start - MAX_CONTEXT_CHARS), start) } : {}),
            ...(end < turns[index].mes.length ? { followingText: turns[index].mes.slice(end, end + MAX_CONTEXT_CHARS) } : {}),
        })),
        nearbyMessages: surroundingTurns(turns, targets),
    };
}

function conflicting(edits, candidate) {
    const end = candidate.start + candidate.before.length;
    return edits.some(edit => edit.index === candidate.index && edit.start < end && candidate.start < edit.start + edit.before.length);
}

export class EditBatchResponseError extends Error {
    constructor(reason, message) {
        super(message);
        this.reason = reason;
    }
}

/** Interpret the model's output as untrusted literal substitutions inside this batch only. */
export function readProposedEdits(raw, targets) {
    let output;
    try {
        let text = typeof raw === 'string' ? raw.trim() : '';
        if (!text.startsWith('{')) {
            // A complete fenced JSON block is also usable when the model adds
            // a short introduction. Never recover edits from partial JSON.
            const fence = /^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i.exec(text);
            if (fence) {
                text = fence[1];
            } else {
                const blocks = [...text.matchAll(/^[ \t]*\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\x60{3}[ \t]*$/gim)];
                if (blocks.length === 1) text = blocks[0][1];
            }
        }
        output = JSON.parse(text);
    } catch {
        throw new EditBatchResponseError('format', 'The editing model didn’t return a complete list of changes.');
    }

    if (!Array.isArray(output?.edits) || (output.uncertain !== undefined && !Array.isArray(output.uncertain))) {
        throw new EditBatchResponseError('format', 'The editing model returned an unexpected answer.');
    }

    const batch = new Map(targets.map(target => [target.id, target]));
    const edits = [];
    const uncertain = [];
    let rejected = 0;
    for (const reply of output.edits) {
        const target = batch.get(reply?.id);
        if (!target || !validEditPair(reply.before, reply.after)) {
            rejected++;
            continue;
        }
        const offset = target.text.indexOf(reply.before);
        if (offset < 0 || target.text.indexOf(reply.before, offset + 1) !== -1) {
            rejected++;
            continue;
        }
        const proposal = { index: target.index, start: target.start + offset, before: reply.before, after: reply.after, speaker: target.speaker };
        if (conflicting(edits, proposal)) {
            rejected++;
            continue;
        }
        edits.push(proposal);
    }
    for (const reply of output.uncertain ?? []) {
        const target = batch.get(reply?.id);
        if (target && typeof reply.reason === 'string' && reply.reason.trim()) {
            uncertain.push({ index: target.index, reason: reply.reason.trim().slice(0, 400) });
        }
    }
    return { edits: edits.sort((a, b) => a.index - b.index || a.start - b.start), uncertain, rejected };
}

export function approvedChanges(edits, sources) {
    const groups = new Map();
    for (const { index, start, before, after } of edits) {
        if (!groups.has(index)) groups.set(index, { index, source: sources.get(index), edits: [] });
        groups.get(index).edits.push({ start, before, after });
    }
    return [...groups.values()];
}

/** A visual selection is only safe if the literal text can be identified unambiguously in the saved prose. */
export function exactSelection(source, text) {
    if (!text || typeof source !== 'string') return null;
    const variants = [text, text.trim()];
    for (const variant of variants) {
        if (!variant.trim()) continue;
        const start = source.indexOf(variant);
        if (start >= 0 && source.indexOf(variant, start + 1) < 0) return { start, end: start + variant.length };
    }
    return null;
}
