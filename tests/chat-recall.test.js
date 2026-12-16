import { jest } from '@jest/globals';
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { listRecallFiles, readRecallChat, recallDirectory, recallMatch, recallSource, recallWordMatcher, resolveRecallSource, splitRecallPassages } from '../src/storage/chat-recall.js';
import { recallEmbeddingSearch, removeRecallVectors } from '../src/storage/recall-vectors.js';

const file = 'Chapter 01.jsonl';
const conversation = (turns, identity = 'first') => [{ chat_metadata: { integrity: identity } }, ...turns]
    .map(turn => JSON.stringify(turn)).join('\n');

let root, directory, fullPath;
beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'recall-index-test-'));
    directory = path.join(root, 'chats', 'card');
    fullPath = path.join(directory, file);
    await mkdir(directory, { recursive: true });
});

afterEach(async () => {
    await rm(root, { force: true, recursive: true });
});

test('only a shared moment shortlist can use a loose automatic match, favoring a recent detail over repetitions', () => {
    const query = 'The archivist was talking. ' + 'Soon '.repeat(60) + 'Bring the cookies and the teapot.';
    const direct = recallWordMatcher(query, true);
    const shortlist = recallWordMatcher(query, true, true);
    expect(direct(['cookies']).score).toBe(0);
    expect(shortlist(['cookies']).score).toBeGreaterThan(shortlist(Array(20).fill('archivist')).score);
    expect(shortlist(['soon']).score).toBe(0);
    expect(shortlist(['cookies', 'teapot']).score).toBeGreaterThan(shortlist(['cookies']).score);
    expect(shortlist(['teapot']).score).toBe(shortlist(['teapot', 'teapot']).score);
});

test('a scene with different wording can nominate a memory by meaning without changing direct injection', () => {
    const words = recallWordMatcher('I packed a sweet treat for our visitor.', true, true)(['offered', 'him', 'cookies']);
    expect(words.matched).toBe(0);
    expect(recallMatch(words, 0.58, true, true)).toEqual({ score: expect.any(Number), reason: 'Semantic match' });
    expect(recallMatch(words, 0.58, true, true).score).toBeGreaterThan(0);
    expect(recallMatch(words, 0.58, true, false).score).toBe(0);
    expect(recallMatch(words, 0.3, true, true).score).toBe(0);
    expect(recallMatch(words, 0.8, true, false).score).toBeGreaterThan(0);
});

test('passages keep their exact positions inside a long turn, and files resolve only under a real character', async () => {
    const turn = '  First paragraph. ' + 'River sign in the window. '.repeat(64)
        + '\r\n\r\nI found the lingonberry cookies under a blue tin.  \r\n\r\n'
        + 'A new paragraph came next. '.repeat(60) + '🏮';
    const passages = splitRecallPassages(turn);
    for (const { start, end, text } of passages) expect(turn.slice(start, end)).toBe(text);
    expect(passages.some(passage => passage.text.includes('lingonberry cookies'))).toBe(true);
    expect(passages.at(-1).text.endsWith('🏮')).toBe(true);

    const words = recallWordMatcher('lingonberry cookies');
    expect(words(['some', 'lingonberry', 'cookies']).score).toBeGreaterThan(words(['some', 'lingonberry']).score);
    const auto = recallWordMatcher('I found the lingonberry cookies today', true);
    expect(auto(['some', 'lingonberry', 'cookies']).score).toBeGreaterThan(0);
    expect(auto(['just', 'cookies']).score).toBe(0);

    const directories = { chats: path.dirname(directory), characters: path.join(root, 'characters') };
    await mkdir(directories.characters);
    await writeFile(path.join(directories.characters, 'card.png'), '');
    await writeFile(path.join(directories.characters, '...png'), '');
    expect(await recallDirectory(directories, 'card.png')).toBe(directory);
    expect(await recallDirectory(directories, '...png')).toBeNull();
    expect(await recallDirectory(directories, '..\\card.png')).toBeNull();
    await writeFile(fullPath, conversation([
        { mes: 'hidden helper message', is_system: true },
        { mes: turn, name: 'Archivist', swipes: [turn, 'unused alternative'] },
    ]));
    await symlink(fullPath, path.join(directory, 'Copy.jsonl'));
    expect(await listRecallFiles(directory)).toEqual([file]);
    expect(await readRecallChat(directory, 'Copy.jsonl')).toBeNull();

    const header = await readRecallChat(directory, file, true);
    const indexed = await readRecallChat(directory, file);
    expect(indexed.ids).toEqual(header.ids);
    expect(indexed.passages.map(p => p.index)).toEqual(passages.map(() => 1));
    expect(indexed.passages.map(p => p.text)).toEqual(passages.map(p => p.text));
    const match = indexed.passages.find(p => p.text.includes('lingonberry cookies'));
    const pointer = recallSource(file, indexed, match);
    expect(await resolveRecallSource(directory, pointer, true)).toMatchObject({ text: turn, index: 1, name: 'Archivist' });

    await writeFile(fullPath + '.tmp', conversation([{ mes: 'New scene.' }], 'different'));
    await rename(fullPath + '.tmp', fullPath);
    expect(await resolveRecallSource(directory, pointer, false)).toBeNull();
    expect((await readRecallChat(directory, file, true)).ids).not.toContain(pointer.identity);
});

test('an opted-in semantic search reuses unchanged vectors, and automatic recall never indexes new source text', async () => {
    const turns = [{ name: 'Reader', is_user: true, mes: 'She left her blue lantern in the window.' },
        { name: 'Archivist', mes: 'We bought a new tin at the market.' }];
    await writeFile(fullPath, conversation(turns));
    const vector = text => /lantern|beacon/i.test(text) ? [2, 0] : [0, 3];
    const embed = jest.fn(async texts => texts.map(vector));
    const options = { vectorsDirectory: path.join(root, 'vectors'), owner: 'card', provider: { key: 'qa/model', embed }, query: 'beacon', signal: new AbortController().signal };
    const manual = () => recallEmbeddingSearch({ ...options, automatic: false });
    const auto = () => recallEmbeddingSearch({ ...options, automatic: true });
    const build = async search => {
        const snapshot = await readRecallChat(directory, file);
        return { score: await search(file, snapshot, async () => true), passages: snapshot.passages };
    };

    let result = await build(auto());
    expect(result.score(result.passages[0].key)).toBe(0);
    expect(embed).not.toHaveBeenCalled();
    result = await build(manual());
    expect(result.score(result.passages[0].key)).toBeCloseTo(1);
    expect(result.score(result.passages[1].key)).toBe(0);
    expect(embed.mock.calls.map(([texts]) => texts.length)).toEqual([2, 1]);

    turns[1].mes = 'The shopkeeper sold the old tin.';
    await writeFile(fullPath, conversation(turns));
    embed.mockClear();
    result = await build(auto());
    expect(result.score(result.passages[0].key)).toBeCloseTo(1);
    expect(result.score(result.passages[1].key)).toBe(0);
    expect(embed.mock.calls.map(([texts]) => texts)).toEqual([['beacon']]);
    embed.mockClear();
    await build(manual());
    expect(embed.mock.calls.map(([texts]) => texts)).toEqual([['Archivist: The shopkeeper sold the old tin.'], ['beacon']]);

    await removeRecallVectors(options.vectorsDirectory, options.owner, file);
    embed.mockClear();
    await build(auto());
    expect(embed).not.toHaveBeenCalled();
});
