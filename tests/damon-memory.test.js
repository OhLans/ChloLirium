import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { digest } from '../src/storage/chat-recall.js';
import { personalMemory } from '../src/storage/damon-memory.js';
import { memoryContext, memoryDefaults, preferenceCandidate } from '../public/shared/damon-memory.js';

let root;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), 'damon-memory-')); });
afterEach(async () => { await rm(root, { force: true, recursive: true }); });

const front = { scope: 'frontend' };
const chapter = { file: 'Story 1.jsonl', avatar: 'Reader.png', integrity: 'chapter-1' };
const later = { ...chapter, file: 'Story 2.jsonl', integrity: 'chapter-2' };
const writing = { category: 'writing', text: 'Keep my wording.', pinned: false, shared: true };
const links = async () => ({ integrity: later.integrity, links: new Map([[chapter.file, 'id:' + digest(chapter.integrity)]]) });
const load = (owner, saved = links) => personalMemory(root, { ...owner, action: 'load' }, saved);
const write = (owner, revision, action, changes) => personalMemory(root, { ...owner, revision, action, ...changes }, links);

test('suggestions remain private until approved and stale writers cannot revive a cleared preference', async () => {
    const pending = await write(front, null, 'learn', writing);
    expect(pending.settings).toEqual(memoryDefaults);
    expect(pending.entries[0].pending).toBe(true);
    expect((await load(chapter)).entries).toEqual([]);
    expect(await memoryContext(pending, 'wording', s => s.length)).toEqual({});
    const item = pending.entries[0];
    const approved = await write(front, pending.revision, 'save', { ...writing, id: item.id, pinned: true });
    const shared = await load(chapter);
    expect(shared.entries[0]).toMatchObject({ local: false, pending: false, pinned: true });
    expect((await write(chapter, approved.revision, 'learn', writing)).duplicate).toBe('saved');
    expect(await write(chapter, approved.revision, 'clear')).toBe(400);
    const cleared = await write(chapter, approved.revision, 'clear', { confirm: 'all-personal-memory' });
    expect(cleared.entries).toEqual([]);
    expect((await write(front, approved.revision, 'save', writing)).conflict).toBe(true);
    expect((await load(front)).entries).toEqual([]);
});

test('story memories follow only a saved chapter identity and respect scope and sharing settings', async () => {
    const story = { ...writing, category: 'story' };
    expect(await write(front, null, 'save', story)).toBe(400);
    const state = await write(chapter, null, 'save', story);
    const id = state.entries[0].id;
    expect((await load(front)).entries).toEqual([]);
    expect((await load(later)).entries[0]).toMatchObject({ id, shared: false, local: false });
    expect((await load({ ...later, avatar: 'Other.png' })).entries).toEqual([]);
    expect((await load({ ...later, integrity: 'different' })).entries).toEqual([]);
    expect((await load(later, async () => null)).entries).toEqual([]);
    expect((await load(later, async () => ({ integrity: later.integrity, links: new Map([[chapter.file, 'old']]) }))).entries).toEqual([]);
    expect(await write(front, state.revision, 'forget', { ids: [id] })).toBe(400);
    const off = await write(chapter, state.revision, 'settings', { settings: { ...memoryDefaults, share: false } });
    expect((await load(later)).entries).toEqual([]);
    expect(off.entries[0].id).toBe(id);
    const local = await write(chapter, off.revision, 'save', { ...writing, text: 'Short answers.', shared: false });
    await write(front, local.revision, 'settings', { settings: memoryDefaults });
    expect((await load(front)).entries).toEqual([]);
    expect((await load(chapter)).entries).toHaveLength(2);
});

test('learning mode, Ask permission and validation bound what can be stored', async () => {
    const settings = { ...memoryDefaults, mode: 'explicit' };
    expect(await write(front, null, 'settings', { settings: { ...settings, budget: 0 } })).toBe(400);
    const state = await write(front, null, 'settings', { settings });
    expect(await write(front, state.revision, 'learn', writing)).toBe(400);
    const saved = await write(front, state.revision, 'learn', { ...writing, explicit: true, consent: 'create', agents: [{}] });
    expect(saved.entries[0]).toMatchObject({ pending: false });
    expect(saved.entries[0]).not.toHaveProperty('consent');
    expect(saved.entries[0]).not.toHaveProperty('agents');
    const auto = await write(front, saved.revision, 'settings', { settings: { ...settings, mode: 'auto' } });
    const pending = await write(front, auto.revision, 'learn', { ...writing, text: 'Short paragraphs.', readOnly: true });
    expect(pending.entries[1].pending).toBe(true);
    const result = await write(front, pending.revision, 'learn', { ...writing, text: 'Use natural English.' });
    expect(result.entries[2].pending).toBe(false);
    expect(await write(front, result.revision, 'save', { ...writing, text: 'My password is 123' })).toBe(400);
    const removed = await write(front, result.revision, 'forget', { ids: result.entries.slice(0, 2).map(row => row.id) });
    expect(removed.entries).toEqual([result.entries[2]]);
});

test('extract direct preferences and repeated corrections conservatively in English and Russian', () => {
    const ask = (text, settings = {}, history = []) => preferenceCandidate(text, history, { ...memoryDefaults, ...settings });
    expect(ask('Remember that I prefer light edits to my prose.')).toEqual({ explicit: true, text: 'I prefer light edits to my prose.', category: 'writing' });
    expect(ask('Запомни, что я люблю короткие диалоги.').category).toBe('writing');
    expect(ask('I prefer a muted theme.').category).toBe('frontend');
    expect(ask('I prefer brief answers.', { mode: 'explicit' })).toBeUndefined();
    expect(ask('Remember that I prefer brief answers.', { enabled: false })).toBeUndefined();
    for (const text of ['Remember a routine named Help', 'Remember when they left?', 'Remember that you can create an agent', 'Update your private rules.', 'I prefer this. Can you do it?', 'Translate:\nI prefer this.', '“I like chocolate,” she said.']) {
        expect(ask(text)).toBeUndefined();
    }
    const correction = 'Keep my paragraphs intact.';
    const previous = [{ question: 'Please keep my paragraphs intact!', receipt: { direct: true } }];
    expect(ask(correction)).toBeUndefined();
    expect(ask(correction, {}, previous).category).toBe('correction');
    expect(ask(correction, { corrections: false }, previous)).toBeUndefined();
});

test('context respects the cap, prioritizes pins and excludes pending, paused and internal data', async () => {
    const pinned = { ...writing, pinned: true, id: 'hidden' };
    const entries = [{ ...writing, text: 'Long paragraphs.' }, { ...writing, pending: true }, pinned];
    const context = (settings, count) => memoryContext({ settings: { ...memoryDefaults, ...settings }, entries }, 'Long paragraphs', count);
    expect(await context({ budget: 80 }, t => t.length)).toEqual({ personalMemory: [{ category: 'writing', text: pinned.text }] });
    expect(await context({ enabled: false }, t => t.length)).toEqual({});
    expect(await context({ budget: 64 }, () => 600)).toEqual({});
});
