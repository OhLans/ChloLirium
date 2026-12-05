import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyTextEdits, CHAT_EDIT_REVISION, textEditSource } from '../public/shared/chat-edit-patches.js';
import { approvedChanges, editBatchInput, exactSelection, parseMessageNumbers, planReview, readProposedEdits } from '../public/scripts/chlolirium/chat-editor/plan.js';
import { saveReviewedEdits } from '../src/storage/chat-edit.js';

test('a passage review can anchor one occurrence while leaving the rest of the message and nearby turns as context', () => {
    const target = 'The keeper left. The keeper waited.';
    const turns = [{ name: 'Author', is_user: true, mes: 'You left your lantern here.' }, { name: 'Keeper', mes: target },
        { mes: 'Hidden note', is_system: true }];
    const selection = exactSelection(target, 'The keeper waited.');
    const { batches: [[piece]], sources } = planReview(turns, { indices: [1], selection: { index: 1, ...selection } });
    expect(exactSelection(target, 'The keeper')).toBeNull();
    expect(editBatchInput(turns, [piece], 'Correct first person.')).toEqual({
        instruction: 'Correct first person.',
        editable: [{ id: piece.id, message: 1, speaker: 'Keeper', role: 'character', text: 'The keeper waited.', precedingText: 'The keeper left. ' }],
        nearbyMessages: [{ message: 0, text: turns[0].mes, speaker: 'Author', role: 'user', clipped: false }],
    });
    const output = readProposedEdits(JSON.stringify({
        edits: [
            { id: piece.id, before: 'The keeper', after: 'I' },
            { id: piece.id, before: 'The keeper left.', after: 'Outside' },
            { id: '0:0', before: 'You', after: 'Outside' },
        ],
        uncertain: [{ id: piece.id, reason: 'One ambiguous reference.' }],
    }), [piece]);
    expect(output.rejected).toBe(2);
    expect(output.uncertain).toEqual([{ index: 1, reason: 'One ambiguous reference.' }]);
    const [approved] = approvedChanges(output.edits, sources);
    expect(applyTextEdits(approved.source.text, approved.edits)).toBe('The keeper left. I waited.');
    expect(applyTextEdits(target.replace('waited', 'smiled'), [{ start: 17, before: 'The keeper waited.', after: 'I waited.' }])).toBeNull();
});

test('the review batches long selected messages and rejects repeated, overlapping and oversized replacements', () => {
    const repeated = 'He nodded. He nodded.  ';
    const turns = Array.from({ length: 10 }, (_, index) => ({ mes: index === 7 ? 'One line. '.repeat(1300) : repeated }));
    const ids = parseMessageNumbers('#0, #3–8, 8, 9', turns.length);
    expect(ids).toEqual([0, 3, 4, 5, 6, 7, 8, 9]);
    expect(() => parseMessageNumbers('5–50', turns.length)).toThrow('Choose message numbers');
    const { batches } = planReview(turns, { indices: ids });
    expect(batches.length).toBeGreaterThan(2);
    expect(batches.every(batch => batch.length <= 4 && batch.reduce((sum, item) => sum + item.text.length, 0) <= 15000)).toBe(true);
    expect(batches.flat().filter(item => item.index === 7).map(item => item.text).join('')).toBe(turns[7].mes);

    const [piece] = batches[0];
    const output = readProposedEdits(JSON.stringify({ edits: [
        { id: piece.id, before: 'He nodded.', after: 'I nodded.' },
        { id: piece.id, before: 'He nodded. He', after: 'I nodded. He' },
        { id: piece.id, before: 'nodded. He nodded.', after: 'nodded. I nodded.' },
        { id: piece.id, before: '\u200b'.repeat(481), after: 'x' },
    ] }), [piece]);
    expect(output.rejected).toBe(3);
    expect(output.edits.map(edit => edit.after)).toEqual(['I nodded. He']);
    expect(() => readProposedEdits('Here is a partial reply…', [piece])).toThrow('complete list of changes');
});

test('reviewing hidden story text does not send system notices, tool results, or unselected hidden text', () => {
    const turns = [
        { name: 'Author', is_user: true, is_system: true, mes: 'A hidden question.' },
        { name: 'Keeper', is_user: 'false', is_system: true, mes: 'A hidden answer.' },
        { name: 'Narrator', is_system: true, extra: { type: 'narrator' }, mes: 'A story aside.' },
        { name: 'Keeper', is_user: false, extra: { type: 'help' }, mes: 'Application help' },
        { name: 'Assistant', is_user: false, role: 'tool', mes: 'Tool result' },
        { name: 'Keeper', is_user: false, is_system: true, extra: { tool_invocations: [{}] }, mes: 'Tool log' },
        { name: 'Note', force_avatar: 'img/quill.png', is_user: false, is_system: true, mes: 'Private note' },
        { name: 'System', is_user: false, is_system: true, mes: 'Legacy system notice' },
    ];
    const { sources, batches } = planReview(turns, { indices: turns.map((_, index) => index) });
    expect([...sources.keys()]).toEqual([0, 1, 2]);
    expect(batches.flat().map(piece => piece.role)).toEqual(['user', 'character', 'narrator']);
    const { batches: [[answer]] } = planReview(turns, { indices: [1] });
    expect(editBatchInput(turns, [answer], 'Review this reply.')).toEqual({
        instruction: 'Review this reply.',
        editable: [{ id: answer.id, message: 1, speaker: 'Keeper', role: 'character', text: 'A hidden answer.' }],
        nearbyMessages: [],
    });
});

test('saving approved edits updates the chat once and preserves unedited lines, swipes and memory links', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'chlo-chat-editor-unit-'));
    try {
        const dirs = { characters: path.join(root, 'characters'), chats: path.join(root, 'chats') };
        const folder = path.join(dirs.chats, 'keeper');
        await mkdir(dirs.characters);
        await mkdir(folder, { recursive: true });
        await writeFile(path.join(dirs.characters, 'keeper.png'), '');
        const file = path.join(folder, 'Chapter 4.jsonl');
        const userLine = '{ "name": "Author", "is_user": true, "mes": "Dad said he would wait." }';
        const turn = { name: 'Keeper', mes: 'Dad would wait.', swipe_id: 1, swipes: ['Original alternate', 'Dad would wait.'],
            extra: { token_count: 7, reasoning: 'Prior thought.' }, swipe_info: [{ extra: { token_count: 4 } }, { extra: { token_count: 7 } }] };
        const header = { chat_metadata: { integrity: 'unchanged', world_info: 'Rules', chloRecall: { automatic: 'meaning' }, chloMemoryBooks: { auto: true } } };
        const original = JSON.stringify(header) + '\n' + userLine + '\n\n' + JSON.stringify(turn) + '\n';
        await writeFile(file, original);
        const request = { avatar: 'keeper.png', file: 'Chapter 4.jsonl', integrity: 'unchanged',
            changes: [{ index: 1, source: textEditSource(turn), edits: [{ start: 0, before: 'Dad', after: 'I' }] }] };
        const backups = [];
        const save = () => saveReviewedEdits(dirs, request, data => backups.push(data));
        const results = await Promise.allSettled([save(), save()]);
        const [success] = results.filter(result => result.status === 'fulfilled');
        expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
        expect(results.find(result => result.status === 'rejected').reason.status).toBe(409);
        expect(success.value).toMatchObject({ messages: 1, editRevision: expect.any(String) });
        expect(backups).toEqual([original]);
        const output = await readFile(file, 'utf8');
        const lines = output.split('\n');
        expect(lines[1]).toBe(userLine);
        expect(lines[2]).toBe('');
        const edited = JSON.parse(lines[3]);
        expect(edited).toMatchObject({
            mes: 'I would wait.', swipe_id: 1, swipes: ['Original alternate', 'I would wait.'],
            extra: { reasoning: 'Prior thought.' }, swipe_info: [{ extra: { token_count: 4 } }, { extra: {} }],
        });
        expect(edited.extra.token_count).toBeUndefined();
        const meta = JSON.parse(lines[0]).chat_metadata;
        expect(meta).toEqual({ ...header.chat_metadata, tainted: true, [CHAT_EDIT_REVISION]: success.value.editRevision });
        expect(await readdir(folder)).toEqual(['Chapter 4.jsonl']);

        const changed = output.replace('I would wait.', 'I would sing.');
        await writeFile(file, changed);
        await expect(saveReviewedEdits(dirs, { ...request, editRevision: success.value.editRevision,
            changes: [{ index: 1, source: textEditSource(edited), edits: [{ start: 0, before: 'I would wait.', after: 'I would go.' }] }],
        })).rejects.toMatchObject({ status: 409 });
        await expect(saveReviewedEdits(dirs, { ...request, file: '../Chapter 4.jsonl' })).rejects.toMatchObject({ status: 404 });
        expect(await readFile(file, 'utf8')).toBe(changed);
    } finally {
        await rm(root, { recursive: true, force: true });
    }
});
