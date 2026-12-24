import { afterAll, afterEach, beforeAll, beforeEach, expect, jest, test } from '@jest/globals';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { setConfigFilePath } from '../src/util.js';

let server, dirs, handle, users, chatDir, settingsFile, upload;
let count = 0;
const original = '{"theme":"Original","extension_settings":{"unknown":true}}';
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chlo-storage-'));

beforeAll(async () => {
    global.DATA_ROOT = root;
    setConfigFilePath(fileURLToPath(new URL('../default/config.yaml', import.meta.url)));
    process.env.SILLYTAVERN_BACKUPS_CHAT_ENABLED = 'false';
    process.env.SILLYTAVERN_BACKUPS_CHAT_THROTTLEINTERVAL = '0';
    process.env.SILLYTAVERN_BACKUPS_CHAT_CHECKINTEGRITY = 'true';
    users = await import('../src/users.js');
    const app = express();
    app.use(express.json(), (req, res, next) => {
        req.user = { profile: { handle }, directories: dirs };
        if (req.path === '/chats/import' || req.path === '/chats/group/import') req.file = { destination: root, filename: 'upload' };
        next();
    });
    app.use('/settings', (await import('../src/endpoints/settings.js')).router);
    app.use('/chats', (await import('../src/endpoints/chats.js')).router);
    app.use('/worldinfo', (await import('../src/endpoints/worldinfo.js')).router);
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
});

beforeEach(() => {
    handle = 'reader' + ++count;
    dirs = { ...users.getUserDirectories(handle) };
    for (const dir of Object.values(dirs)) fs.mkdirSync(dir, { recursive: true });
    chatDir = path.join(dirs.chats, 'Test');
    fs.mkdirSync(chatDir);
    settingsFile = path.join(dirs.root, 'settings.json');
    fs.writeFileSync(settingsFile, original);
    upload = path.join(root, 'upload');
});

afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { force: true, recursive: true });
});

function post(route, body = {}) {
    return fetch('http://127.0.0.1:' + server.address().port + '/' + route, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
}

test('failed writes report failure without exposing the profile path', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    dirs.root = path.join(root, 'missing');
    const result = await post('settings/save', { theme: 'New' });
    expect(result.status).toBe(500);
    expect(await result.text()).not.toContain(root);
    expect(fs.readFileSync(settingsFile, 'utf8')).toBe(original);
});

test.each(['{', 'null', '[]', '"settings"'])('invalid snapshot %s leaves live settings intact', async contents => {
    const name = 'settings_' + handle + '_old.json';
    fs.writeFileSync(path.join(dirs.backups, name), contents);
    expect((await post('settings/restore-snapshot', { name })).status).toBe(400);
    expect(fs.readFileSync(settingsFile, 'utf8')).toBe(original);
});

test('manual snapshots never replace one another and restore the exact bytes', async () => {
    const RealDate = Date;
    jest.spyOn(global, 'Date').mockImplementation(() => new RealDate(1700000000000));
    expect((await post('settings/make-snapshot')).status).toBe(204);
    const [name] = fs.readdirSync(dirs.backups);
    fs.writeFileSync(settingsFile, '{"theme":"Changed"}');
    expect((await post('settings/make-snapshot')).status).toBe(204);
    expect(fs.readdirSync(dirs.backups)).toHaveLength(2);
    expect((await post('settings/restore-snapshot', { name })).status).toBe(204);
    expect(fs.readFileSync(settingsFile, 'utf8')).toBe(original);
});

test('a missing source cannot produce a successful manual snapshot', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    fs.unlinkSync(settingsFile);
    expect((await post('settings/make-snapshot')).ok).toBe(false);
    expect(fs.readdirSync(dirs.backups)).toEqual([]);
});

const target = { avatar_url: 'Test.png', file_name: 'story' };
const options = { ...target, file_type: 'json', user_name: 'Reader', character_name: 'Test' };
const history = text => ({ msgs: [{ src: { is_human: true }, text }, { src: { is_human: false }, text: 'reply' }] });

test('CAI Tools histories import as separate transcripts with their original turns', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
    fs.writeFileSync(upload, JSON.stringify({ histories: { histories: [history('first'), history('second')] } }));
    const result = await (await post('chats/import', options)).json();
    expect(result.res).toBe(true);
    expect(new Set(result.fileNames).size).toBe(2);
    for (const [index, file] of result.fileNames.entries()) {
        const chat = await (await post('chats/get', { ...target, file_name: path.parse(file).name })).json();
        expect(chat).toMatchObject([{ chat_metadata: {} }, { name: 'Reader', is_user: true, mes: ['first', 'second'][index] }, { name: 'Test', is_user: false, mes: 'reply' }]);
    }
    expect(fs.existsSync(upload)).toBe(false);
});

test('malformed batches leave no partial chats', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    fs.writeFileSync(upload, JSON.stringify({ histories: { histories: [history('first'), {}] } }));
    expect(await (await post('chats/import', options)).json()).toEqual({ error: true });
    expect(fs.readdirSync(chatDir)).toEqual([]);
    expect(fs.existsSync(upload)).toBe(false);
});

test('competing chat saves check integrity inside the write lock', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const chats = ['one', 'two'].map(integrity => [{ chat_metadata: { integrity } }, { mes: integrity }]);
    const results = await Promise.all(chats.map(chat => post('chats/save', { ...target, chat })));
    expect(results.map(r => r.status).sort()).toEqual([200, 400]);
    expect(await results.find(r => !r.ok).json()).toEqual({ error: 'integrity' });
    expect(await (await post('chats/get', target)).json()).toEqual(chats[results.findIndex(r => r.ok)]);
});

test.each([
    [{ savedsettings: { chatname: 'Alice', chatopponent: 'Bob||$||x' }, prompt: '{{[INPUT]}} hello', actions: ['{{[OUTPUT]}} hi'] }, ['Alice', 'Bob']],
    [{ data_visible: [['hello', ''], ['', 'hi']] }, ['Reader', 'Test']],
    [{ messages: [{ userId: 'u', msg: 'hello' }, { msg: 'hi' }] }, ['Reader', 'Test']],
    [{ type: 'risuChat', data: { message: [{ role: 'user', data: 'hello', time: 0 }, { name: 'Bob', data: 'hi' }] } }, ['Reader', 'Bob']],
])('legacy imports retain names, prompt order and speaker roles for %j', async (input, names) => {
    fs.writeFileSync(upload, JSON.stringify(input));
    const { fileNames } = await (await post('chats/import', options)).json();
    const [header, user, reply] = fs.readFileSync(path.join(chatDir, fileNames[0]), 'utf8').split('\n').map(line => JSON.parse(line));
    expect(header).toEqual({ chat_metadata: {}, user_name: 'unused', character_name: 'unused' });
    expect(user).toMatchObject({ name: names[0], is_user: true, mes: 'hello', extra: {} });
    expect(reply).toMatchObject({ name: names[1], is_user: false, mes: 'hi', extra: {} });
    expect(user.send_date).toMatch(input.type ? /^1970-01-01T00:00:00\.000Z$/ : /^\d{4}-\d{2}-\d{2}T/);
});

test('native imports keep unknown fields and normalize nested Chub swipes', async () => {
    const header = '{"chat_metadata": {"unknown":123}}\r\n';
    fs.writeFileSync(upload, header + '{"mes":{"message":"one"},"swipes":["one",{"message":"two"}],"extra":{"custom":true}}');
    const { fileNames } = await (await post('chats/import', { ...options, file_type: 'jsonl' })).json();
    const data = fs.readFileSync(path.join(chatDir, fileNames[0]), 'utf8');
    expect(data.startsWith(header)).toBe(true);
    expect(JSON.parse(data.slice(header.length))).toEqual({ mes: 'one', swipes: ['one', 'two'], extra: { custom: true } });
});

test('failed atomic restore preserves both the old settings and the selected snapshot', async () => {
    const name = 'settings_' + handle + '_old.json';
    const backup = path.join(dirs.backups, name);
    fs.writeFileSync(backup, '{"new":true}');
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const rename = fs.renameSync;
    jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (to === settingsFile) throw new Error('injected rename failure');
        return rename(from, to);
    });
    expect((await post('settings/restore-snapshot', { name })).status).toBe(500);
    expect(fs.readFileSync(settingsFile, 'utf8')).toBe(original);
    expect(fs.readFileSync(backup, 'utf8')).toBe('{"new":true}');
});

test('failed second import rolls back only this batch and preserves existing chats', async () => {
    const old = path.join(chatDir, 'existing.jsonl');
    fs.writeFileSync(old, 'unchanged');
    fs.writeFileSync(upload, JSON.stringify({ histories: { histories: [history('first'), history('second')] } }));
    const rename = fs.renameSync;
    let writes = 0;
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (path.dirname(to) === chatDir && ++writes === 2) throw new Error('injected rename failure');
        return rename(from, to);
    });
    expect(await (await post('chats/import', options)).json()).toEqual({ error: true });
    expect(writes).toBe(2);
    expect(fs.readdirSync(chatDir)).toEqual(['existing.jsonl']);
    expect(fs.readFileSync(old, 'utf8')).toBe('unchanged');
});

test('provider presets are reused only while unchanged and still present', async () => {
    const preset = path.join(dirs.openAI_Settings, 'a.long.name.json');
    const second = path.join(dirs.openAI_Settings, 'b.json');
    fs.writeFileSync(preset, '{"one":1}');
    fs.writeFileSync(second, '[]');
    const get = async () => (await post('settings/get')).json();
    const read = jest.spyOn(fs, 'readFileSync');
    expect(await get()).toMatchObject({ openai_setting_names: ['a.long.name', 'b'], openai_settings: ['{"one":1}', '[]'] });
    expect((await get()).openai_settings).toEqual(['{"one":1}', '[]']);
    expect(read.mock.calls.filter(([file]) => file === preset)).toHaveLength(1);
    fs.writeFileSync(second, '{"two":2}');
    fs.renameSync(second, preset);
    expect((await get()).openai_settings).toEqual(['{"two":2}']);
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    fs.writeFileSync(preset, 'invalid');
    expect((await get()).openai_settings).toEqual([]);
    fs.writeFileSync(preset, '{}');
    expect((await get()).openai_settings).toEqual(['{}']);
});

test.each([false, true])('chat read preserves multibyte content, swipes and rejects partial transcripts, group=%s', async group => {
    const file = path.join(group ? dirs.groupChats : chatDir, 'story.jsonl');
    const rows = [{ chat_metadata: { integrity: 'a' } }, { mes: '雪🦋'.repeat(220000), swipes: ['a', 'b'] }, { mes: 'end' }];
    const data = rows.map(row => JSON.stringify(row)).join('\r\nbad line\r\n');
    const get = async () => (await (group ? post('chats/group/get', { id: 'story' }) : post('chats/get', target))).json();
    expect(await get()).toEqual([]);
    fs.writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\r\n'));
    expect(await get()).toEqual(rows);
    fs.writeFileSync(file, data);
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await (group ? post('chats/group/get', { id: 'story' }) : post('chats/get', target))).status).toBe(500);
    expect(fs.readFileSync(file, 'utf8')).toBe(data);
});

test.each([false, true])('unreadable chats do not look like a new empty conversation, group=%s', async group => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const file = path.join(group ? dirs.groupChats : chatDir, 'story.jsonl');
    const read = () => group ? post('chats/group/get', { id: 'story' }) : post('chats/get', target);
    fs.writeFileSync(file, '{broken');
    expect((await read()).status).toBe(500);
    expect(fs.readFileSync(file, 'utf8')).toBe('{broken');
    fs.unlinkSync(file);
    fs.mkdirSync(file);
    expect((await read()).status).toBe(500);
});

test('retention keeps the newest matching backups and stats each candidate once', async () => {
    const { removeOldBackups } = await import('../src/util.js');
    for (const [i, name] of ['c', 'a', 'other', 'b', 'd'].entries()) {
        const file = path.join(dirs.backups, name === 'other' ? name : 'chat_' + name);
        fs.writeFileSync(file, name);
        fs.utimesSync(file, i + 1, i + 1);
    }
    const stat = jest.spyOn(fs, 'statSync');
    removeOldBackups(dirs.backups, 'chat_', 2);
    expect(stat).toHaveBeenCalledTimes(4);
    expect(fs.readdirSync(dirs.backups).sort()).toEqual(['chat_b', 'chat_d', 'other']);
});

test('a BOM must not hide chat metadata or turn the first message into a header', async () => {
    const { getChatData, getChatInfo } = await import('../src/endpoints/chats.js');
    const { readRecallChat } = await import('../src/storage/chat-recall.js');
    const rows = [{ chat_metadata: { integrity: 'test' } }, { name: 'Test', mes: 'First line' }];
    const file = path.join(chatDir, 'story.jsonl');
    const data = '\uFEFF' + rows.map(row => JSON.stringify(row)).join('\r\n');
    fs.writeFileSync(file, data);
    expect(await (await post('chats/get', target)).json()).toEqual(rows);
    expect(getChatData(file)).toEqual(rows);
    expect((await getChatInfo(file, {}, true)).chat_metadata).toEqual(rows[0].chat_metadata);
    expect((await readRecallChat(chatDir, 'story.jsonl')).messages[0].text).toBe('First line');
    expect(fs.readFileSync(file, 'utf8')).toBe(data);
});

test('group imports in the same millisecond keep both original files', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1700000000000);
    const chats = ['{"name":"one","extra":{"original":true}}\r\n', '{"name":"two"}'];
    const names = [];
    for (const chat of chats) {
        fs.writeFileSync(upload, chat);
        const { res } = await (await post('chats/group/import')).json();
        names.push(res);
    }
    expect(new Set(names).size).toBe(2);
    expect(names.map(name => fs.readFileSync(path.join(dirs.groupChats, name + '.jsonl'), 'utf8'))).toEqual(chats);
    expect(fs.existsSync(upload)).toBe(false);
});

test('failed settings replacement leaves existing bytes intact, even for an invalid payload', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await post('settings/save', [])).status).toBe(400);
    const rename = fs.renameSync;
    jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (to === settingsFile) throw new Error('injected rename failure');
        return rename(from, to);
    });
    expect((await post('settings/save', { theme: 'New' })).status).toBe(500);
    expect(fs.readFileSync(settingsFile, 'utf8')).toBe(original);
});

test('settings reload exactly and unchanged scheduled backups are skipped', async () => {
    const { saveSettings, backupSettings } = await import('../src/storage/settings.js');
    const changed = { ...JSON.parse(original), custom: { unknown: [1, '雪'] } };
    expect(saveSettings(dirs, changed)).toBe(true);
    backupSettings(dirs, handle, true);
    backupSettings(dirs, handle, true);
    expect(fs.readdirSync(dirs.backups)).toHaveLength(1);
    expect(JSON.parse((await (await post('settings/get')).json()).settings)).toEqual(changed);
    backupSettings(dirs, handle, false);
    expect(fs.readdirSync(dirs.backups)).toHaveLength(2);
});

test.each([false, true])('chat save rejects bad input and a failed replacement leaves the original intact, group=%s', async group => {
    const route = group ? 'chats/group/' : 'chats/';
    const identity = group ? { id: 'story' } : target;
    const file = path.join(group ? dirs.groupChats : chatDir, 'story.jsonl');
    const chat = [{ chat_metadata: { integrity: 'one', extension: true } }, { mes: 'before', swipes: ['before', 'alt'] }];
    const save = rows => post(route + 'save', { ...identity, chat: rows });
    expect((await save(chat)).status).toBe(200);
    const bytes = fs.readFileSync(file);
    expect((await save({})).status).toBe(400);
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const rename = fs.renameSync;
    jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
        if (to === file) throw new Error('injected rename failure');
        return rename(from, to);
    });
    expect((await save([chat[0], { mes: 'after' }])).status).toBe(500);
    expect(fs.readFileSync(file)).toEqual(bytes);
    expect(await (await post(route + 'get', identity)).json()).toEqual(chat);
});

test.each(['load-snapshot', 'restore-snapshot'])('%s rejects an unrelated or missing snapshot', async route => {
    const name = 'settings_another_old.json';
    fs.writeFileSync(path.join(dirs.backups, name), '{"other":true}');
    expect((await post('settings/' + route, { name })).status).toBe(400);
    expect((await post('settings/' + route, { name: 'settings_' + handle + '_old.json' })).status).toBe(404);
    expect(fs.readFileSync(settingsFile, 'utf8')).toBe(original);
});

test('legacy filters round-trip without changing memory ownership, dividers or the original backup', async () => {
    const { migrateCharacterFilter } = await import('../public/shared/world-info-character-filter.js');
    const file = path.join(dirs.worlds, 'legacy.json');
    const entry = {
        uid: 3, content: 'Scene', STMB_start: 2, STMB_end: 9, chloMemory: { chatId: 'chapter', owner: 'character:Test.png', sourceDigest: 'checksum' },
        characterFilter: { names: ['Test'], tags: ['a', 'b'], isExclude: false }, customExtension: { retained: true },
    };
    const dividers = [{ title: 'Chapter One', beforeUid: 3 }];
    const originalBook = { entries: { 3: entry }, chloEntryDividers: dividers, extra: [1, 2] };
    const originalBytes = JSON.stringify(originalBook, null, 2) + '\r\n';
    fs.writeFileSync(file, originalBytes);
    const read = async () => (await post('worldinfo/get', { name: 'legacy', withRevision: true })).json();
    const { data, revision } = await read();
    migrateCharacterFilter(data.entries[3]);
    delete data.chloEntryDividers;
    const save = expectedRevision => post('worldinfo/edit', { name: 'legacy', data, expectedRevision });
    expect((await save('stale')).status).toBe(409);
    expect(fs.readdirSync(dirs.backups)).toEqual([]);
    expect(fs.readFileSync(file, 'utf8')).toBe(originalBytes);
    expect((await save(revision)).status).toBe(200);
    const saved = await read();
    expect(saved.data).toEqual({ ...originalBook, entries: { 3: { ...entry, characterFilter: data.entries[3].characterFilter } } });
    expect((await save(saved.revision)).status).toBe(200);
    const backups = fs.readdirSync(dirs.backups);
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(dirs.backups, backups[0]), 'utf8')).toBe(originalBytes);
    data.entries[3].characterFilter = [{ type: 'character', name: 'Test', state: 'bad' }];
    expect((await save(saved.revision)).status).toBe(400);
    expect(await read()).toEqual(saved);
});

test('a failed migration snapshot stops the entire multi-book plan before the first replacement', async () => {
    const { bookRevision, saveLorebookPlan } = await import('../src/storage/memory-lorebooks.js');
    const before = { entries: { 0: { uid: 0, characterFilter: { names: ['A'], tags: ['b'] } } } };
    const raw = JSON.stringify(before);
    const books = ['A', 'B'].map(name => {
        fs.writeFileSync(path.join(dirs.worlds, name + '.json'), raw);
        return { name, revision: bookRevision(before), data: { entries: { 0: { uid: 0, characterFilter: [] } } } };
    });
    const plan = { scope: 'frontend', books };
    await expect(saveLorebookPlan(null, dirs.worlds, plan, undefined, settingsFile)).rejects.toThrow();
    for (const { name } of books) expect(fs.readFileSync(path.join(dirs.worlds, name + '.json'), 'utf8')).toBe(raw);
    expect(await saveLorebookPlan(null, dirs.worlds, plan, undefined, dirs.backups)).toEqual({ ok: true });
    expect(fs.readdirSync(dirs.backups)).toHaveLength(2);
});
