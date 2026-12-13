import { readWorldInfoRevision, commitWorldInfoRevision, createWorldInfoEntry, nextWorldInfoDisplayIndex } from '../../world-info.js';
import { sourceDigest } from '../../../shared/story-memory.js';
import { selectFlashbacks } from './flashbacks.js';
import { checkSession, preferences } from './story.js';
import { node, button, field, section } from './controls.js';

export function flashReview(change, book, snapshot, windows) {
    const { uid, title, content, when, era = '' } = change;
    const original = uid == null ? null : snapshot.data.entries[String(uid)];
    if ([title, content, when, era].some(value => typeof value !== 'string') || !title.trim() || !when.trim() || !content.trim()
        || title.length > 140 || content.length > 4000 || when.length > 320 || era.length > 100
        || (uid != null && !original?.chloFlashback)) throw new Error('Check the flashback title, text, era and selection cue.');
    return { tool: 'flashback', title: (original ? 'Edit' : 'Create') + ' flashback · ' + book, book, revision: snapshot.revision,
        uid: original ? String(uid) : null, patch: { title, content, when, era },
        before: original && { title: original.comment, content: original.content, ...original.chloFlashback },
        tests: windows.map(({ file, start, end, digest }, i) => ({ file, start, end, digest, expected: change.relevant?.includes?.(i) === true })) };
}

async function candidate(session, proposal, signal) {
    const { book, uid, patch, revision } = proposal;
    const { data, revision: version } = await readWorldInfoRevision(book, signal);
    checkSession(session);
    if (revision !== version || preferences(session).flashbook !== book) throw new Error('The flashback book changed. Ask again.');
    const entry = uid === null ? createWorldInfoEntry(book, data) : data.entries[uid];
    if (!entry) throw new Error('Unable to prepare the flashback.');
    if (uid === null) Object.assign(entry, { key: [], constant: false, vectorized: false, disable: false, displayIndex: nextWorldInfoDisplayIndex(data) });
    Object.assign(entry, { comment: patch.title, content: patch.content,
        chloFlashback: { ...entry.chloFlashback, when: patch.when, era: patch.era, paused: !!entry.chloFlashback?.paused } });
    return { data, entry };
}

export async function saveFlash(session, proposal) {
    const { data } = await candidate(session, proposal);
    await commitWorldInfoRevision(proposal.book, data, proposal.revision);
}

export function replayPanel(card, session, proposal, read, signal, refine) {
    if (!proposal.tests.length) return;
    const panel = section(card, 'Test selection before saving');
    panel.append(node('small', 'Check scenes that should match. Initial labels are estimates. Each run can send one request per scene to the flashback model. Tests use active candidates without cooldown. No story replies.'));
    const expected = proposal.tests.map(test => field(panel, test.file + ' · #' + test.start + '–' + test.end, 'checkbox', test.expected));
    const result = node('div');
    const run = button('Run on ' + expected.length + ' scenes', async () => {
        const { data, entry } = await candidate(session, proposal, signal);
        const settings = preferences(session);
        const rows = [];
        result.replaceChildren();
        for (const [i, test] of proposal.tests.entries()) {
            const scene = await read(session, test.file, { start: test.start, end: test.end }, signal);
            if (sourceDigest(scene) !== test.digest) throw new Error('A scene changed. Ask again.');
            checkSession(session);
            const turns = scene.map(row => ({ speaker: row.speaker, role: row.user ? 'user' : 'character', text: row.text.slice(-4200) }));
            const chosen = await selectFlashbacks({}, proposal.book, settings.flashRoute ?? settings.profile ?? settings.flashProfile,
                { flashbacks: settings.flashPrompt }, turns, signal, { maximum: settings.flashMax, data });
            const match = chosen.some(item => item.id === String(entry.uid));
            const label = expected[i].checked ? (match ? 'Hit' : 'Miss') : (match ? 'Unnecessary' : 'Correct skip');
            rows.push(label);
            result.append(node('small', test.file + ' #' + test.end + ' · ' + label));
        }
        const report = ['Hit', 'Unnecessary', 'Miss', 'Correct skip'].map(label => label + ' ' + rows.filter(row => row === label).length).join(' · ');
        result.prepend(node('strong', report));
        result.append(button('Refine cues', () => refine('Refine this flashback from the replay. Keep the same scenes. ' +
            JSON.stringify({ uid: proposal.uid, results: rows }))));
    });
    panel.append(run, result);
}
