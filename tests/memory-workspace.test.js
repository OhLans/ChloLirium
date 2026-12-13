import { jest } from '@jest/globals';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chapterSeries, lastStoryTurn, sourceDigest, storyMessages } from '../public/shared/story-memory.js';
import { assistantState } from '../src/storage/memory-assistant.js';
import { createChapter, snapshotDigest } from '../src/storage/memory-chapters.js';
import { qdrantIndex, qdrantStatus } from '../src/storage/memory-qdrant.js';
import { readRecallChat } from '../src/storage/chat-recall.js';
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
    await assistantState(dir, { ...scope, action: 'clear', revision: switched.revision });
    await writeFile(pathToSettings, JSON.stringify(settings));
    expect(await assistantState(dir, load)).toMatchObject({ plan: null, thread: [] });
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
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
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
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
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
