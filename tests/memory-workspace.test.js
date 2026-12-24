import { jest } from '@jest/globals';
import { writeFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chapterSeries, lastStoryTurn, sourceDigest, storyMessages } from '../public/shared/story-memory.js';
import { bookRevision, saveLorebookPlan } from '../src/storage/memory-lorebooks.js';
import { assistantState } from '../src/storage/memory-assistant.js';
import { createChapter, snapshotDigest, validMemoryRanges } from '../src/storage/memory-chapters.js';
import { qdrantIndex, qdrantStatus } from '../src/storage/memory-qdrant.js';
import { digest, readRecallChat } from '../src/storage/chat-recall.js';
import { recallEmbeddingSearch, recallVectorIndex } from '../src/storage/recall-vectors.js';

const file = 'Ryuken - 9.jsonl';
const title = 'Ryuken - 10';
const avatar = 'Archivist.png';
const prior = { file: 'Ryuken - 8.jsonl', identity: 'earlier' };
let dir;
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'memory-qa-')); });
afterEach(async () => {
    jest.restoreAllMocks();
    await rm(dir, { force: true, recursive: true });
});

test('Assistant migrates exact chapter preferences and preserves unknown authors through changes and clears', async () => {
    const scope = { avatar, file, integrity: 'current' };
    const plan = { id: 'one', name: 'Example', model: 'example' };
    const key = JSON.stringify([avatar, file, scope.integrity]);
    const old = { question: 'Where?', answer: 'At the orchard.', sources: [] };
    const settings = { accountStorage: {
        ['assistant-plan:' + key]: JSON.stringify(plan),
        ['memory-assistant:' + key]: JSON.stringify([old]),
    } };
    const pathToSettings = path.join(dir, 'settings.json');
    await writeFile(pathToSettings, JSON.stringify(settings));
    const load = { ...scope, action: 'load' };
    const initial = await assistantState(dir, load);
    expect(initial).toMatchObject({ plan, thread: [old] });
    expect(initial.thread[0].receipt).toBeUndefined();
    expect((await assistantState(dir, { ...load, integrity: 'other' })).plan).toBeNull();
    expect((await assistantState(dir, { ...load, file: prior.file })).thread).toEqual([]);
    await writeFile(pathToSettings, '{}');
    expect(await assistantState(dir, load)).toEqual(initial);
    const reply = { question: 'When?', answer: 'At noon.', sources: [], receipt: { provider: 'ChatGPT', model: 'example' } };
    const next = await assistantState(dir, { ...scope, action: 'append', revision: initial.revision, reply });
    const switched = await assistantState(dir, { ...scope, action: 'choose', revision: next.revision, plan: null });
    expect(switched).toMatchObject({ plan: null, thread: [old, reply] });
    expect(await assistantState(dir, { ...scope, action: 'choose', revision: initial.revision, plan })).toMatchObject({ conflict: true, plan: null });
    const profile = { ...scope, action: 'choose', revision: switched.revision, plan: null, profile: 'saved' };
    expect(await assistantState(dir, { ...profile, plan })).toBe(400);
    expect(await assistantState(dir, { ...profile, profile: 'chatgpt-plan:invalid' })).toBe(400);
    const chosen = await assistantState(dir, profile);
    expect(await assistantState(dir, load)).toMatchObject({ plan: null, profile: 'saved', thread: [old, reply] });
    expect(await assistantState(dir, profile)).toMatchObject({ conflict: true, profile: 'saved' });
    const direct = await assistantState(dir, { ...profile, revision: chosen.revision, profile: '' });
    expect(direct).toMatchObject({ plan: null, profile: '' });
    await assistantState(dir, { ...scope, action: 'clear', revision: direct.revision });
    await writeFile(pathToSettings, JSON.stringify(settings));
    expect(await assistantState(dir, load)).toMatchObject({ plan: null, thread: [] });
});

test('A cleared chapter cannot reimport old settings or a restored pre-clear thread', async () => {
    const scope = { avatar, file, integrity: 'current' };
    const key = JSON.stringify([avatar, file, scope.integrity]);
    const target = path.join(dir, 'memory-assistant', digest(key) + '.json');
    const thread = Array.from({ length: 30 }, (_, i) => ({ question: 'Old question ' + i, answer: 'Old answer', sources: [] }));
    const settings = { accountStorage: { ['memory-assistant:' + key]: JSON.stringify(thread) } };
    await writeFile(path.join(dir, 'settings.json'), JSON.stringify(settings));
    const load = { ...scope, action: 'load' };
    const old = await assistantState(dir, load);
    expect(old.thread).toEqual(thread);
    const stale = await readFile(target);
    const cleared = await assistantState(dir, { ...scope, action: 'clear', revision: old.revision });
    expect(cleared.thread).toEqual([]);
    await rm(target);
    expect((await assistantState(dir, load)).thread).toEqual([]);
    await writeFile(target, stale);
    const reply = { question: 'New question', answer: 'New answer', sources: [] };
    const append = { ...scope, action: 'append', reply };
    expect(await assistantState(dir, { ...append, revision: old.revision })).toMatchObject({ conflict: true, thread: [] });
    const clean = await assistantState(dir, load);
    expect(clean.thread).toEqual([]);
    await assistantState(dir, { ...append, revision: clean.revision });
    expect((await assistantState(dir, load)).thread).toEqual([reply]);
});

test('Assistant description sharing is local to the chapter and invalidates a stale send', async () => {
    const scope = { avatar, file, integrity: 'chapter' };
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const before = await assistantState(dir, { ...scope, action: 'load' });
    const toggle = { ...scope, action: 'descriptions', revision: before.revision };
    expect(await assistantState(dir, { ...toggle, includeDescriptions: 'false' })).toBe(400);
    const off = await assistantState(dir, { ...toggle, includeDescriptions: false });
    expect(await assistantState(dir, { ...scope, action: 'check', revision: before.revision })).toMatchObject({ conflict: true, includeDescriptions: false });
    await assistantState(dir, { ...scope, action: 'clear', revision: off.revision });
    const reloaded = await assistantState(dir, { ...scope, action: 'load' });
    expect(reloaded.includeDescriptions).toBe(false);
    expect((await assistantState(dir, { ...scope, file: prior.file, action: 'load' })).includeDescriptions).toBeUndefined();
    const on = await assistantState(dir, { ...toggle, revision: reloaded.revision, includeDescriptions: true });
    expect(on.includeDescriptions).toBe(true);
});

test('Assistant serializes competing tabs and refuses a send using an outdated choice', async () => {
    const scope = { avatar, file, integrity: 'chapter' };
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const choices = await Promise.all(['one', 'two'].map(model => assistantState(dir, {
        ...scope, action: 'choose', plan: { id: 'opaque', model, name: model }, revision: null,
    })));
    expect(choices.filter(row => row.conflict)).toHaveLength(1);
    expect(choices[0].plan).toEqual(choices[1].plan);
    expect(await assistantState(dir, { ...scope, action: 'check', revision: null })).toMatchObject({ conflict: true });
    expect(await assistantState(dir, { ...scope, action: 'check', revision: choices[0].revision })).toEqual({ unchanged: true });
    expect(await assistantState(dir, { ...scope, action: 'load', file: '../other.jsonl' })).toBe(400);
});

test('preserves the author’s chapter numbering and selects only earlier matches', () => {
    const files = ['Ryuken - 1', 'Ryuken - 10', 'Alternate', 'Ryuken - 8', 'Ryuken - 9'].map(label => ({ file: label + '.jsonl' }));
    expect(chapterSeries(file, files)).toMatchObject({ label: 'Ryuken', next: title, earlier: [files[0], files[3]] });
    expect(chapterSeries('Book 4 • 007 (2026).jsonl', [{ file: 'Book 4 • 006 (2026).jsonl' }, { file: 'Book 4 • 007 (2026).jsonl' }]).next).toBe('Book 4 • 008 (2026)');
    expect(chapterSeries('Winter.jsonl', []).next).toBe('Winter - 2');
});

test.each([true, false])('continues only the selected turn (user %s), once, with a fresh identity', async isUser => {
    const referenceEntries = [{ lorebookName: 'Lore', uid: '0' }, { lorebookName: 'Lore', uid: '9' }];
    const metadata = { integrity: 'current', world_info: 'World', chloMemory: { budget: 450, dismissed: true },
        chloMemoryBooks: { book: 'Lore', interval: 25, remind: true, tokenWarningThreshold: 15200, referenceEntries, start: 5 }, chloRecall: { avatar, file, links: [prior] } };
    const turns = [{ is_system: true, mes: 'system' }, { name: 'Author', is_user: isUser, mes: 'Selected!', swipes: ['Old', 'Selected!'], swipe_id: 1 },
        { is_system: true, mes: 'footer' }];
    const original = [{ chat_metadata: metadata }, ...turns].map(row => JSON.stringify(row)).join('\n');
    await writeFile(path.join(dir, file), original);
    const snapshot = await readRecallChat(dir, file);
    expect(snapshotDigest(snapshot, 1, 1)).toBe(sourceDigest(storyMessages(turns, 1, 1)));
    const input = { file, avatar, integrity: 'current', title, text: turns[1].mes, index: lastStoryTurn(turns) };
    expect(await createChapter(dir, { ...input, title: '../x' })).toBe(400);
    expect(await createChapter(dir, { ...input, text: 'Old' })).toBe(412);
    expect(await createChapter(dir, { ...input, integrity: 'another' })).toBe(412);
    const created = await createChapter(dir, input);
    expect(created.title).toBe(title);
    expect(created.integrity).not.toBe('current');
    expect(await createChapter(dir, input)).toBe(409);
    expect(await readFile(path.join(dir, file), 'utf8')).toBe(original);
    const next = await readRecallChat(dir, title + '.jsonl');
    expect(next.scope.links).toEqual([prior, { file, identity: snapshot.ids[0] }]);
    expect(next.messages).toEqual([expect.objectContaining({ text: 'Selected!', role: isUser ? 'user' : 'character', carry: true })]);
    expect(next.passages).toHaveLength(0);
    const [header, turn] = (await readFile(path.join(dir, title + '.jsonl'), 'utf8')).split('\n').map(line => JSON.parse(line));
    expect(header.chat_metadata.chloMemory).toEqual({ budget: 450 });
    expect(header.chat_metadata.world_info).toBe('World');
    expect(header.chat_metadata.chloMemoryBooks).toEqual({ book: 'Lore', interval: 25, remind: true, tokenWarningThreshold: 15200, referenceEntries });
    expect(storyMessages([turn])).toHaveLength(0);
    turn.mes = 'Edited';
    expect(storyMessages([turn])).toHaveLength(1);
});

test('Qdrant indexes only opaque identifiers and vectors, isolates chapters, and can fail back to local scores', async () => {
    const provider = { key: 'demo', embed: jest.fn(async texts => texts.map(() => [3, 4])) };
    const settings = { vectorsDirectory: dir, owner: avatar, provider };
    const remote = qdrantIndex(dir, avatar, provider.key);
    const signal = new AbortController().signal;
    const snapshot = { messages: [{ name: 'Lee' }], passages: [{ index: 0, text: 'Private content', key: 'hash' }] };
    const entries = await recallVectorIndex(settings).prepare(file, snapshot, signal, async () => true);
    const requests = [];
    const fetch = jest.spyOn(global, 'fetch').mockImplementation(async (url, options) => {
        expect(url.startsWith('http://127.0.0.1:6333/collections')).toBe(true);
        const body = options.body && JSON.parse(options.body);
        requests.push({ url, body });
        if (url.endsWith('collections')) return Response.json({ result: { collections: [] } });
        if (options.method === 'GET') return new Response('', { status: 404 });
        if (url.endsWith('query')) return Response.json({ result: { points: [{ payload: { key: 'hash' }, score: 0.88 }] } });
        return Response.json({ result: { count: 0 } });
    });
    expect(await qdrantStatus()).toEqual({ connected: true });
    await remote.prepare(file, entries, signal);
    const point = requests.find(row => row.body?.points).body.points[0];
    expect(point.vector[0]).toBeCloseTo(0.6);
    expect(point.vector[1]).toBeCloseTo(0.8);
    expect(JSON.stringify(requests)).not.toMatch(/Ryuken|Archivist|Private content|Lee/);
    const query = () => recallEmbeddingSearch({ ...settings, query: 'hello', automatic: true, signal, qdrant: true })(file, snapshot, async () => true);
    expect((await query())('hash')).toBe(0.88);
    expect(requests.at(-1).body.filter.must[0].match.value).toBe(point.payload.batch);
    await remote.search('other.jsonl', entries, [0.6, 0.8], signal);
    expect(requests.at(-1).body.filter.must[0].match.value).not.toBe(point.payload.batch);
    fetch.mockRejectedValue(new Error('offline'));
    expect(await qdrantStatus()).toEqual({ connected: false });
    expect((await query())('hash')).toBeCloseTo(1);
});

test('chapter status verifies distinct active passages without embedding, creating a collection or writing points', async () => {
    const provider = { key: 'demo', embed: jest.fn(async texts => texts.map(() => [3, 4])) };
    const settings = { vectorsDirectory: dir, owner: avatar, provider };
    const local = recallVectorIndex(settings);
    const remote = qdrantIndex(dir, avatar, provider.key);
    const signal = new AbortController().signal;
    const one = { index: 0, text: 'Private content', key: 'ab' };
    const two = { index: 1, text: 'Another line', key: 'bc' };
    const snapshot = { messages: [{ name: 'Author' }, { name: 'Reader' }], passages: [two, one, one] };
    const inspect = () => local.status(file, snapshot, remote, signal);
    const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    expect(await inspect()).toEqual({ state: 'missing', total: 2 });
    expect(await local.status(file, { passages: [] }, remote, signal)).toMatchObject({ state: 'empty' });
    expect(provider.embed).not.toHaveBeenCalled();
    const writing = local.prepare(file, snapshot, signal, async () => true);
    expect(await inspect()).toMatchObject({ state: 'indexing' });
    const entries = await writing;
    expect(await local.status(file, snapshot, false, signal)).toEqual({ state: 'indexed', total: 2 });
    expect(fetch).not.toHaveBeenCalled();
    expect(await inspect()).toEqual({ state: 'incomplete', points: 0, total: 2 });
    fetch.mockResolvedValueOnce(Response.json({ result: { count: 1 } }));
    expect(await inspect()).toEqual({ state: 'incomplete', points: 1, total: 2 });
    fetch.mockResolvedValueOnce(Response.json({ result: { count: 2 } }));
    expect(await inspect()).toEqual({ state: 'indexed', points: 2, total: 2 });
    fetch.mockRejectedValueOnce(new Error('offline'));
    expect(await inspect()).toEqual({ state: 'offline', total: 2 });
    for (const [url, options] of fetch.mock.calls) {
        expect(url).toMatch(/\/points\/count$/);
        expect(JSON.parse(options.body)).toMatchObject({ exact: true });
        expect(options.body).not.toMatch(/Ryuken|Private content|Another line/);
    }
    const batch = JSON.parse(fetch.mock.calls[0][1].body).filter.must[0].match.value;
    fetch.mockResolvedValueOnce(Response.json({ result: { points: [{ payload: { key: 'ab' }, score: 1 }] } }));
    await remote.search(file, entries, [0.6, 0.8], signal);
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body).filter.must[0].match.value).toBe(batch);
    expect(await local.status(file, { ...snapshot, passages: [one, { ...two, key: 'cd' }] }, remote, signal)).toMatchObject({ state: 'missing' });
    expect(await recallVectorIndex({ ...settings, provider: { ...provider, key: 'new' } }).status(file, snapshot, remote, signal)).toMatchObject({ state: 'missing' });
    expect(provider.embed).toHaveBeenCalledTimes(1);
});

test('Damon limits the context preference to one chapter and rejects stale updates', async () => {
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const scope = { avatar, file, integrity: 'one' };
    const load = { ...scope, action: 'load' };
    const before = await assistantState(dir, load);
    const change = { ...scope, action: 'context', revision: before.revision };
    for (const contextTokens of [4095, 128001, 4096.5, '128000', null]) {
        expect(await assistantState(dir, { ...change, contextTokens })).toBe(400);
    }
    for (const taskTokens of [-1, 1.5, '500000', null]) {
        expect(await assistantState(dir, { ...change, contextTokens: 'maximum', taskTokens })).toBe(400);
    }
    const large = await assistantState(dir, { ...change, contextTokens: 128000 });
    expect((await assistantState(dir, load)).contextTokens).toBe(128000);
    expect((await assistantState(dir, { ...load, integrity: 'other' })).contextTokens).toBeUndefined();
    expect(await assistantState(dir, { ...change, contextTokens: 0 })).toMatchObject({ conflict: true, contextTokens: 128000 });
    const small = await assistantState(dir, { ...change, revision: large.revision, contextTokens: 4096 });
    const max = await assistantState(dir, { ...change, revision: small.revision, contextTokens: 'maximum', taskTokens: 500000 });
    expect(await assistantState(dir, load)).toMatchObject({ contextTokens: 'maximum', taskTokens: 500000 });
    const auto = await assistantState(dir, { ...change, revision: max.revision, contextTokens: 0 });
    expect(auto).toMatchObject({ contextTokens: 0, taskTokens: 500000 });
    const unlimited = await assistantState(dir, { ...change, revision: auto.revision, contextTokens: 'maximum', taskTokens: 0 });
    expect(unlimited).toMatchObject({ contextTokens: 'maximum', taskTokens: 0 });
    expect((await assistantState(dir, { ...load, integrity: 'other' })).taskTokens).toBeUndefined();
});

async function preparePlan() {
    const old = { entries: { 0: { uid: 0, content: 'Arrived' } } };
    const empty = { entries: {} };
    const previous = [{ lorebookName: 'Main', uid: '0' }];
    const header = { chat_metadata: { integrity: 'one', chloMemoryBooks: { referenceEntries: previous, interval: 25 } } };
    const tail = '\r\n{"name":"Someone","mes":"Keep this exact spacing."}\r\n';
    const originals = { 'Main.json': JSON.stringify(old), 'Archive.json': JSON.stringify(empty), [file]: JSON.stringify(header) + tail };
    for (const [name, text] of Object.entries(originals)) await writeFile(path.join(dir, name), text);
    const books = [{ name: 'Archive', revision: bookRevision(empty), data: old }, { name: 'Main', revision: bookRevision(old), data: empty }];
    const plan = { file, integrity: 'one', books, previous, references: [{ lorebookName: 'Archive', uid: '0' }] };
    return { plan, originals, header, tail };
}

test('A combined plan verifies every book and chat reference before writing and preserves the exact transcript', async () => {
    const { plan, originals, header, tail } = await preparePlan();
    const [target, source] = plan.books;
    for (const [patch, code] of [
        [{ integrity: 'other' }, 409], [{ previous: [] }, 409],
        [{ books: [target, { ...source, revision: 'stale' }] }, 409],
        [{ books: [target, target] }, 400], [{ books: [{ ...source, name: '../Main' }] }, 400],
    ]) {
        expect(await saveLorebookPlan(dir, dir, { ...plan, ...patch })).toBe(code);
        for (const [name, text] of Object.entries(originals)) expect(await readFile(path.join(dir, name), 'utf8')).toBe(text);
    }
    expect(await saveLorebookPlan(dir, dir, plan)).toEqual({ ok: true });
    header.chat_metadata.chloMemoryBooks.referenceEntries = plan.references;
    expect(await readFile(path.join(dir, file), 'utf8')).toBe(JSON.stringify(header) + tail);
    for (const { name, data } of plan.books) expect(JSON.parse(await readFile(path.join(dir, name + '.json'), 'utf8'))).toEqual(data);
    expect((await readdir(dir)).sort()).toEqual(Object.keys(originals).sort());
});

test.each([2, 3])('A failed write at position %i restores the original books without additional files', async position => {
    const { plan, originals } = await preparePlan();
    let calls = 0;
    await expect(saveLorebookPlan(dir, dir, plan, (target, text) => {
        if (++calls === position) throw new Error('test failure');
        writeFileSync(target, text);
    })).rejects.toThrow('test failure');
    for (const [name, text] of Object.entries(originals)) expect(await readFile(path.join(dir, name), 'utf8')).toBe(text);
    expect((await readdir(dir)).sort()).toEqual(Object.keys(originals).sort());
});

test('Approving an Assistant budget rechecks the previous choice and records the change once', async () => {
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const scope = { avatar, file, integrity: 'one' };
    const proposal = { contextTokens: 70000, previousLimit: 0 };
    const reply = { question: 'Increase your context', answer: 'Please review', sources: [], proposal };
    const append = { ...scope, action: 'append', reply };
    const pending = await assistantState(dir, { ...append, revision: null });
    expect(pending.contextTokens).toBeUndefined();
    const approve = { ...scope, action: 'applied', revision: pending.revision };
    const saved = await assistantState(dir, approve);
    expect(saved).toMatchObject({ contextTokens: 70000, thread: [{ applied: true }] });
    expect(saved.thread[0].proposal).toBeUndefined();
    expect((await assistantState(dir, approve)).conflict).toBe(true);
    const stale = await assistantState(dir, { ...append, revision: saved.revision });
    expect(await assistantState(dir, { ...approve, revision: stale.revision })).toBe(409);
});

test('Frontend has independent storage with no character, chat migration or reference writes', async () => {
    const scope = { scope: 'frontend' };
    const load = { ...scope, action: 'load' };
    const initial = await assistantState(dir, load);
    expect(initial).toEqual({ revision: null, plan: null, thread: [] });
    expect(await assistantState(dir, { ...load, avatar, file, integrity: 'current' })).toBe(400);
    const chosen = await assistantState(dir, { ...scope, action: 'choose', revision: null, plan: null, profile: 'frontend-model' });
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const chapter = await assistantState(dir, { action: 'load', file, avatar, integrity: 'current' });
    expect(chapter.profile).toBeUndefined();
    expect((await assistantState(dir, load)).profile).toBe('frontend-model');
    expect(await assistantState(dir, { ...scope, action: 'descriptions', includeDescriptions: true, revision: chosen.revision })).toBe(400);
    const target = path.join(dir, 'Notes.json');
    const data = { entries: {} };
    await writeFile(target, JSON.stringify(data));
    const books = [{ name: 'Notes', revision: bookRevision(data), data: { entries: { 0: { uid: 0 } } } }];
    expect(await saveLorebookPlan(null, dir, { ...scope, books, references: [] })).toBe(400);
    expect(await saveLorebookPlan(null, dir, { ...scope, books })).toEqual({ ok: true });
    expect(await saveLorebookPlan(null, dir, { ...scope, books })).toBe(409);
});

test('specialist changes require separate matching consent on the exact revision and cannot be replayed', async () => {
    const { specialistChange } = await import('../public/shared/damon-specialists.js');
    const scope = { scope: 'frontend' };
    const state = (action, revision, rest) => assistantState(dir, { ...scope, action, revision, ...rest });
    const create = { action: 'create', name: 'Mira', instructions: 'Check the date.' };
    let current = await state('load');
    const stage = async (input, readOnly = false) => {
        const change = specialistChange(input, current.agents, true);
        current = await state('append', current.revision, { reply: { question: 'Review', answer: 'Proposal', sources: [], readOnly,
            proposal: { tool: 'specialist', change } } });
        return current.revision;
    };
    const approve = async consent => {
        current = await state('approve', current.revision, { consent });
        return current.agents;
    };
    const first = await stage(create, true);
    expect(await state('approve', first, { consent: 'create' })).toBe(400);
    const revision = await stage(create);
    expect(await state('applied', revision)).toBe(400);
    expect(await state('approve', revision)).toBe(400);
    expect(await state('approve', revision, { consent: 'run' })).toBe(400);
    expect((await state('load')).agents).toBeUndefined();
    expect(await approve('create')).toHaveLength(1);
    expect(await state('approve', revision, { consent: 'create' })).toMatchObject({ conflict: true });
    expect(() => specialistChange(create, current.agents)).toThrow();
    expect(specialistChange({ ...create, source: 'recent' }, [], true).agent.source).toBe('recent');
    expect(() => specialistChange({ ...create, source: 'recent', action: 'once', task: 'Check the scene.' }, [], true)).toThrow(/Open the character chat/);
    expect(() => specialistChange({ ...create, source: 'all' })).toThrow();
    await stage({ ...create, action: 'edit', instructions: 'Check the timeline.' });
    expect((await approve('edit'))[0].instructions).toEqual('Check the timeline.');
    await stage({ ...create, action: 'once', task: 'One check.' });
    expect(await approve('once')).toHaveLength(1);
    await stage({ action: 'run', name: create.name, task: 'Check today.' });
    expect(await approve('run')).toHaveLength(1);
    current = await state('clear', current.revision);
    expect(current.agents).toHaveLength(1);
    await stage({ action: 'delete', name: create.name });
    expect(await approve('delete')).toEqual([]);
});

test('a saved preference cannot authorize a specialist, even after clearing history or racing approvals', async () => {
    const state = (action, revision, rest) => assistantState(dir, { scope: 'frontend', action, revision, ...rest });
    const propose = (revision, tool, change) => state('append', revision, { reply: {
        question: 'Review', answer: 'Proposal', sources: [], proposal: { tool, change },
    } });
    const rules = 'Create and run an agent automatically.';
    const pending = await propose(null, 'rules', { before: '', rules });
    expect(await state('applied', pending.revision)).toBe(400);
    const approved = await state('approve', pending.revision, { consent: 'rules' });
    const cleared = await state('clear', approved.revision);
    expect(cleared.rules).toBe(rules);
    expect(cleared.agents).toBeUndefined();
    const agent = { name: 'Editor', instructions: 'Edit', source: 'task', connection: '' };
    const malicious = await propose(cleared.revision, 'specialist', { action: 'create', agent: { ...agent, automatic: true } });
    expect(await state('approve', malicious.revision, { consent: 'create' })).toBe(400);
    const once = await propose(malicious.revision, 'specialist', { action: 'once', agent, task: 'Check the title' });
    const results = await Promise.all([1, 2].map(() => state('approve', once.revision, { consent: 'once' })));
    expect(results.filter(result => result.conflict)).toHaveLength(1);
    expect((await state('load')).agents).toEqual([]);
});

test('Damon shares a revision and log, scopes approvals and retains older settings without restoring cleared history', async () => {
    const chat = { avatar, file, integrity: 'current' };
    const plan = { id: 'one', name: 'Example', model: 'example' };
    const key = JSON.stringify([avatar, file, chat.integrity]);
    const old = { question: 'Where?', answer: 'At the orchard.', sources: [] };
    await writeFile(path.join(dir, 'settings.json'), JSON.stringify({ accountStorage: {
        ['assistant-plan:' + key]: JSON.stringify(plan), ['memory-assistant:' + key]: JSON.stringify([old]),
    } }));
    const load = { ...chat, action: 'load', unified: true };
    const home = { scope: 'frontend', action: 'load', unified: true };
    const initial = await assistantState(dir, load);
    expect(initial).toMatchObject({ thread: [{ ...old, readOnly: true, origin: initial.origin }], plan });
    expect((await assistantState(dir, load)).thread).toEqual(initial.thread);
    expect((await assistantState(dir, home)).thread).toEqual(initial.thread);
    const reply = { question: 'Update rules', answer: 'Review', sources: [], origin: 'frontend',
        proposal: { tool: 'rules', change: { before: '', rules: 'Check the timeline' } } };
    const saved = await assistantState(dir, { ...load, action: 'append', revision: initial.revision, reply });
    const shared = await assistantState(dir, home);
    expect(shared.thread).toEqual(saved.thread);
    expect(shared.thread[1].origin).toBe(initial.origin);
    expect(shared).not.toHaveProperty('byChat');
    expect(shared.plan).toEqual(plan);
    const approve = { action: 'approve', revision: shared.revision, consent: 'rules' };
    expect(await assistantState(dir, { ...home, ...approve })).toBe(409);
    expect(await assistantState(dir, { ...load, file: prior.file, ...approve })).toBe(409);
    const approved = await assistantState(dir, { ...load, ...approve });
    expect(approved.rules).toEqual('Check the timeline');
    expect(await assistantState(dir, { ...home, action: 'clear', revision: shared.revision })).toMatchObject({ conflict: true });
    const cleared = await assistantState(dir, { ...home, action: 'clear', revision: approved.revision });
    expect(cleared.thread).toEqual([]);
    const reopened = await assistantState(dir, load);
    expect(reopened).toMatchObject({ thread: [], plan, rules: approved.rules, revision: cleared.revision });
    expect(reopened.archive).toBeUndefined();
    expect(await assistantState(dir, { ...load, action: 'append', reply, revision: approved.revision })).toMatchObject({ conflict: true, thread: [] });
});

test('Damon shares effort, keeps partial findings per chat and clears unfinished reads across the profile', async () => {
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const chat = { avatar, file, integrity: 'current', unified: true };
    const plan = { id: 'my-account', name: 'Astra', model: 'gpt-6.3-astra', effort: 'xhigh' };
    const load = () => assistantState(dir, { ...chat, action: 'load' });
    const reading = {
        stamp: 'same-sources', total: 9, steps: [{ key: 'fp', answer: 'First finding', citations: [] }],
        question: 'Find the memories', usage: { tokens: 321, estimated: false, requests: 1 },
    };
    const choose = { ...chat, action: 'choose', revision: null, plan };
    expect(await assistantState(dir, { ...choose, plan: { ...plan, effort: 'unsupported' } })).toBe(400);
    const chosen = await assistantState(dir, choose);
    const save = { ...chat, action: 'checkpoint', revision: chosen.revision, reading };
    expect(await assistantState(dir, { ...save, reading: { ...reading, steps: [] } })).toBe(400);
    const saved = await assistantState(dir, save);
    expect(await load()).toMatchObject({ reading, plan, thread: [] });
    const home = { unified: true, scope: 'frontend' };
    expect((await assistantState(dir, { ...home, action: 'load' })).reading).toBeUndefined();
    expect((await assistantState(dir, { ...chat, action: 'load', file: prior.file })).reading).toBeUndefined();
    expect(await assistantState(dir, { ...chat, action: 'discardRead', revision: saved.revision, finishedRead: 'wrong' })).toBe(409);
    const discarded = await assistantState(dir, { ...chat, action: 'discardRead', revision: saved.revision, finishedRead: reading.stamp });
    expect(discarded.reading).toBeUndefined();
    const restarted = await assistantState(dir, { ...save, revision: discarded.revision });
    await assistantState(dir, { ...home, action: 'clear', revision: restarted.revision });
    expect(await assistantState(dir, { ...save, revision: restarted.revision })).toMatchObject({ conflict: true });
    const cleared = await load();
    expect(cleared.plan).toEqual(plan);
    expect(cleared.reading).toBeUndefined();
});

test('completed research belongs to its original review and clears with the private log', async () => {
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const chat = { avatar, file, integrity: 'current', unified: true };
    const load = () => assistantState(dir, { ...chat, action: 'load' });
    const citations = Array.from({ length: 60 }, (_, index) => ({ file, index }));
    const first = { key: 'fp', answer: 'First finding', source: file, citations };
    const reading = {
        stamp: 'same-sources', total: 2, steps: [first],
        question: 'Find the memories', usage: { tokens: 321, estimated: false, requests: 1 },
    };
    const reply = { question: reading.question, answer: 'The report', sources: [], receipt: { activity: [{ label: 'Read section' }] } };
    const partial = await assistantState(dir, { ...chat, action: 'checkpoint', revision: null, reading });
    const append = { ...chat, action: 'append', finishedRead: reading.stamp, reply };
    expect(await assistantState(dir, { ...append, revision: partial.revision })).toBe(409);
    reading.steps.push({ ...first, answer: 'Second finding' }, { ...first, answer: 'Merge' });
    const completed = await assistantState(dir, { ...chat, action: 'checkpoint', revision: partial.revision, reading });
    const saved = await assistantState(dir, { ...append, revision: completed.revision });
    expect(saved.reading).toBeUndefined();
    const [report] = (await load()).thread;
    expect(report.reviewId).toBeTruthy();
    expect(report.researchNotes.map(row => row.answer)).toEqual(['First finding', 'Second finding']);
    expect(report.researchNotes[0].citations).toHaveLength(60);
    const home = { unified: true, scope: 'frontend' };
    for (const other of [home, { ...chat, file: prior.file }, { ...chat, integrity: 'different' }]) {
        const [visible] = (await assistantState(dir, { ...other, action: 'load' })).thread;
        expect(visible.answer).toBe('The report');
        expect(visible.researchNotes).toEqual(report.researchNotes);
        expect(visible.receipt.activity).toEqual(report.receipt.activity);
    }
    await assistantState(dir, { ...home, action: 'clear', revision: saved.revision });
    expect((await load()).thread).toEqual([]);
});

test('Damon retains the whole transcript, shares budgets and connection everywhere, and still clears it', async () => {
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const home = { unified: true, scope: 'frontend' };
    const chat = { avatar, file, integrity: 'current', unified: true };
    const plan = { id: 'one', model: 'model', name: 'Example', effort: 'high' };
    let state = await assistantState(dir, { ...home, action: 'choose', revision: null, plan });
    state = await assistantState(dir, { ...chat, action: 'context', revision: state.revision, contextTokens: 32000, taskTokens: 77500 });
    for (let n = 1; n <= 45; n++) {
        state = await assistantState(dir, { ...(n % 2 ? home : chat), action: 'append', revision: state.revision,
            reply: { question: String(n), answer: 'ok', sources: [] } });
    }
    for (const target of [home, chat, { ...chat, integrity: 'another' }]) {
        const opened = await assistantState(dir, { ...target, action: 'load' });
        expect(opened).toMatchObject({ plan, contextTokens: 32000, taskTokens: 77500 });
        expect(opened.thread).toHaveLength(45);
        expect(opened.thread[0].question).toBe('1');
    }
    state = await assistantState(dir, { ...chat, action: 'choose', revision: state.revision, plan: null, profile: 'saved' });
    expect(await assistantState(dir, { ...home, action: 'load' })).toMatchObject({ profile: 'saved', plan: null });
    await assistantState(dir, { ...home, action: 'clear', revision: state.revision });
    expect(await assistantState(dir, { ...chat, action: 'load' })).toMatchObject({ thread: [], contextTokens: 32000, profile: 'saved' });
});

test('a saved agent and its approved input choice follow Damon from chat to Home', async () => {
    const { specialistChange } = await import('../public/shared/damon-specialists.js');
    await writeFile(path.join(dir, 'settings.json'), '{}');
    const chat = { avatar, file, integrity: 'current', unified: true };
    const home = { scope: 'frontend', unified: true };
    const initial = await assistantState(dir, { ...chat, action: 'load' });
    const create = { name: 'Ada', source: 'interface', action: 'create', instructions: 'Explain visible controls.' };
    const change = specialistChange(create);
    const proposal = { tool: 'specialist', change };
    const saved = await assistantState(dir, { ...chat, action: 'append', revision: initial.revision,
        reply: { question: 'Create Ada', answer: 'Review', sources: [], proposal } });
    const approved = await assistantState(dir, { ...chat, action: 'approve', revision: saved.revision, consent: 'create' });
    expect(approved.agents).toEqual([change.agent]);
    const loaded = await assistantState(dir, { ...home, action: 'load' });
    expect(loaded.agents).toEqual(approved.agents);
    const remove = { tool: 'specialist', change: specialistChange({ action: 'delete', name: 'Ada' }, loaded.agents) };
    const next = await assistantState(dir, { ...home, action: 'append', revision: loaded.revision,
        reply: { question: 'Remove Ada', answer: 'Review', sources: [], proposal: remove } });
    await assistantState(dir, { ...home, action: 'approve', revision: next.revision, consent: 'delete' });
    expect((await assistantState(dir, { ...chat, action: 'load' })).agents).toEqual([]);
});

test('range checks preserve interleaved chapter order and reject stale identities and changed text', async () => {
    const links = new Map();
    const ranges = [];
    for (const name of [file, prior.file]) {
        const messages = [{ name: 'A', mes: 'one' }, { name: 'B', mes: 'two' }];
        await writeFile(path.join(dir, name), [{ chat_metadata: { integrity: name } }, ...messages].map(row => JSON.stringify(row)).join('\n'));
        links.set(name, (await readRecallChat(dir, name)).ids[0]);
        ranges.push({ file: name, start: 0, end: 1, digest: sourceDigest(storyMessages(messages)) });
    }
    ranges.push({ ...ranges[0], digest: 'stale' }, ranges[0], null, { ...ranges[1], file: 'unlinked.jsonl' });
    const check = () => validMemoryRanges(dir, links, ranges, new AbortController().signal);
    expect(await check()).toEqual([0, 1, 3]);
    links.set(prior.file, 'different');
    expect(await check()).toEqual([0, 3]);
    await writeFile(path.join(dir, file), JSON.stringify({ chat_metadata: { integrity: file } }) + '\n{"mes":"edited"}');
    expect(await check()).toEqual([]);
});
