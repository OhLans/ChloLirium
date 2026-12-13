// Foreground chat completions only. Never persist provider payloads.
const reasons = new WeakMap();
const records = new WeakMap();
export const noteActivation = (entry, why) => reasons.set(entry, why);
export const activationFor = entry => reasons.get(entry) || (entry.constant ? 'Constant' : 'Other activation');

function source({ kind, file, index, book, uid, title, reason, tokens, skip, matches }) {
    return { kind, file, index, book, uid, title, reason, tokens, skip, matches };
}

export function recordPrompt(metadata, chat, messages, capture, recall, tracker, settings) {
    if (!capture || !Array.isArray(messages)) return;
    try {
        const text = messages.map(({ role, content }) => ({ role, text: typeof content === 'string' ? content :
            Array.isArray(content) ? content.filter(row => row?.type === 'text').map(row => row.text).join('\n') : '' }));
        const all = text.map(m => m.text).join('\n');
        const sent = value => Boolean(value && all.includes(value));
        const recent = chat.slice(-150).flatMap((m, i) => m.is_system || !m.mes ? [] : [{
            index: chat.length - Math.min(150, chat.length) + i, verbatim: sent(m.mes.trim()),
        }]);
        const receipt = recall?.receipt;
        const evidence = {
            time: new Date().toISOString(), ...settings, characters: all.length,
            tokenEstimatesByMessage: text.map(({ role, text }) => [role, Math.ceil(text.length / 4)]),
            checkedFrom: recent[0]?.index, missingOrTransformed: recent.filter(m => !m.verbatim).map(m => m.index),
            lore: (capture.entries ?? []).map(({ world, uid, comment, content, depth, position }, i) => ({
                book: world, uid, title: comment, reason: capture.reasons?.[i], depth, position, verbatim: sent(content),
            })),
            memory: (receipt?.sources ?? recall?.sources ?? []).map(source),
            skipped: receipt?.skipped?.map(source), notes: receipt?.notes, memoryTokens: receipt?.tokens,
            trackerThrough: tracker?.reviewedThrough,
            tracker: Object.entries(tracker?.blocks ?? {}).map(([block, value]) => ({ block, verbatim: sent(value) })),
            trackerFlashbacks: tracker?.flashbacks?.length,
        };
        records.set(metadata, [{ evidence: structuredClone(evidence), text }, ...(records.get(metadata) ?? []).slice(0, 2)]);
    } catch (error) {
        console.debug('Unable to capture prompt evidence.', error);
    }
}

export function promptEvidence(metadata, share = false) {
    return (records.get(metadata) ?? []).map(({ evidence, text }, i) => share && !i ? { ...evidence, messages: text } : evidence);
}
