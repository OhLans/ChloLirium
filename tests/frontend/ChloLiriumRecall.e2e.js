import { openTool } from './frontent-test-utils.js';
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { readRecallChat } from '../../src/storage/chat-recall.js';
import { recallVectorIndex } from '../../src/storage/recall-vectors.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const line = 'The lingonberry cookies were a dare, not a gift.';
const opening = 'The first thing I remembered was the orchard.';
const turn = opening + '\n\n' + 'A winter morning conversation. '.repeat(60)
    + '\n\n' + line + '\n\n' + 'The kettle whistled at the window. '.repeat(65);
let dataRoot, server, url, requests;

test.beforeEach(async ({ page }, testInfo) => {
    test.setTimeout(75_000);
    page.setDefaultTimeout(10_000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-recall-'));
    const user = path.join(dataRoot, 'default-user');
    for (const dir of ['characters', 'chats/archivist', 'chats/other', 'worlds']) await mkdir(path.join(user, dir), { recursive: true });
    for (const file of ['archivist.png', 'other.png']) {
        await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', file));
    }
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.main_api = 'openai';
    settings.extension_settings.connectionManager = {
        selectedProfile: '',
        profiles: [{ id: 'memory', name: 'Memory QA', model: 'qa/memory', mode: 'cc', api: 'openrouter' }],
    };
    await writeFile(path.join(user, 'settings.json'), JSON.stringify(settings));
    async function write(owner, file, mes, id, extra = {}) {
        const transcript = [
            { user_name: 'Reader', character_name: 'Archivist', chat_metadata: { integrity: id } },
            { name: 'Archivist', mes, ...extra },
        ];
        await writeFile(path.join(user, 'chats', owner, file + '.jsonl'), transcript.map(row => JSON.stringify(row)).join('\n'));
    }
    await write('archivist', 'Chapter 03', 'A new morning. What should we cook?', 'current');
    await write('archivist', 'Chapter 02', turn, 'earlier', { swipes: [turn, 'unused alternate swipe'], swipe_id: 0 });
    await write('archivist', 'Alternate Timeline', 'The lingonberry cookies were part of a formal ceremony.', 'alternate');
    await write('other', 'Another Character', 'The lingonberry cookies were bought in a secret shop.', 'other');

    await writeFile(path.join(user, 'worlds', 'Orchard.json'), JSON.stringify({ entries: {
        0: { uid: 0, key: ['blue tin'], comment: 'Gift', content: 'The blue tin was his first gift.' },
        1: { uid: 1, key: ['wrong'], comment: 'A piano', content: 'The piano was left behind.' },
    } }));

    const config = path.join(dataRoot, 'config.yaml');
    await copyFile(path.join(root, 'default/config.yaml'), config);
    const socket = createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    url = 'http://127.0.0.1:' + socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    await startServer();

    requests = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        requests.push(route.request().postDataJSON());
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'I remember our conversation.' } }] } });
    });


    await page.goto(url);
    if (testInfo.title.startsWith('Frontend Damon')) await waitForHome(page);
    else await openChat(page);
});

async function waitForHome(page) {
    await page.evaluate(async () => {
        const { eventSource, event_types } = await import('/scripts/events.js');
        if (!eventSource.autoFireLastArgs.has(event_types.APP_READY)) await new Promise(resolve => eventSource.once(event_types.APP_READY, resolve));
    });
    await expect(page.locator('.splash-screen')).toBeHidden();
}

test.afterEach(async () => {
    await stopServer();
    if (dataRoot) await rm(dataRoot, { recursive: true, force: true });
});

async function startServer() {
    server = spawn(process.execPath, ['server.js', '--configPath', path.join(dataRoot, 'config.yaml'), '--dataRoot', dataRoot, '--port', new URL(url).port, '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: root });
    let log = '';
    for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => { log = (log + chunk).slice(-6000); });
    for (let i = 0; ; i++) {
        if (i === 400 || server.exitCode !== null) throw new Error(log);
        try { if ((await fetch(url + '/csrf-token')).ok) break; } catch { /* Starting. */ }
        await delay(100);
    }
}

async function stopServer() {
    if (server?.exitCode === null && server.signalCode === null) {
        const done = once(server, 'exit');
        server.kill('SIGTERM');
        await done;
    }
}

async function openChat(page, file = 'Chapter 03') {
    await page.evaluate(async file => {
        const { eventSource, event_types } = await import('/scripts/events.js');
        if (!eventSource.autoFireLastArgs.has(event_types.APP_READY)) await new Promise(resolve => eventSource.once(event_types.APP_READY, resolve));
        const ctx = SillyTavern.getContext();
        await ctx.getCharacters();
        const card = ctx.characters.findIndex(card => card.avatar === 'archivist.png');
        if (ctx.characterId !== card) await ctx.selectCharacterById(card, { switchMenu: false });
        await ctx.openCharacterChat(file);
    }, file);
    await expect(page.locator('.splash-screen')).toBeHidden();
}

async function reply(page, text, dryRun = false) {
    await page.evaluate(async ({ text, dryRun }) => {
        const script = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.stream_openai = false;
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/roleplay';
        script.setOnlineStatus('Connected');
        if (text) document.getElementById('send_textarea').value = text;
        await script.Generate('normal', {}, dryRun);
    }, { text, dryRun });
}

async function expectDrawerCard(item) {
    await expect(item).toBeVisible();
    await expect(item).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(item).not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    await expect(item).not.toHaveCSS('border-top-left-radius', '0px');
}

async function openMemoryIcon(page) {
    await openTool(page, 'memory');
}

async function ensureMemoryOpen(page) {
    const workspace = page.locator('#chlo-workspace');
    if (!await workspace.isVisible()) {
        await openMemoryIcon(page);
    }
    return workspace;
}

async function recall(page) {
    const workspace = await ensureMemoryOpen(page);
    await workspace.getByRole('button', { name: 'Library', exact: true }).click();
    await workspace.getByRole('button', { name: 'Search history', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Search history', exact: true });
    await expect(drawer).toBeVisible();
    return drawer;
}

function prompt() {
    return requests.at(-1)?.messages.map(item => item.content).join('\n') ?? '';
}

test('the saved scope verifies current passages and reports changed and unavailable chapters', async ({ page }) => {
    const user = path.join(dataRoot, 'default-user');
    const archive = path.join(user, 'chats', 'archivist');
    const file = 'Chapter 02.jsonl';
    const provider = { key: 'openrouter:qa/model', embed: async texts => texts.map(() => [3, 4]) };
    const snapshot = await readRecallChat(archive, file);
    const index = recallVectorIndex({ owner: 'archivist', vectorsDirectory: path.join(user, 'vectors'), provider });
    const entries = await index.prepare(file, snapshot, new AbortController().signal, async () => true);
    const current = path.join(archive, 'Chapter 03.jsonl');
    const [header, ...turns] = (await readFile(current, 'utf8')).split('\n');
    const meta = JSON.parse(header);
    meta.chat_metadata.chloRecall = {
        file: 'Chapter 03.jsonl', avatar: 'archivist.png', automatic: 'meaning', embedding: { source: 'openrouter', model: 'qa/model' },
        links: [{ file, identity: snapshot.ids[0] }, { file: 'Missing.jsonl', identity: 'old' }, { file: 'Chapter 03.jsonl', identity: 'current' }],
    };
    await writeFile(current, [JSON.stringify(meta), ...turns].join('\n'));
    const inspect = () => page.evaluate(async () => {
        const { recallRequest, recallSession } = await import('/scripts/chlolirium/recall/generation.js');
        return await recallRequest(recallSession(), 'index-status', { links: [{ file: 'Alternate Timeline.jsonl' }], qdrant: true });
    });
    const transcript = (chapter, identity) => page.evaluate(async ({ chapter, identity }) => {
        const { recallRequest, recallSession } = await import('/scripts/chlolirium/recall/generation.js');
        const session = recallSession();
        try {
            return await recallRequest(session, 'transcript', { chapter, identity, integrity: session.metadata.integrity });
        } catch (error) {
            return error.status;
        }
    }, { chapter, identity });
    const initial = await inspect();
    expect(await transcript(file, snapshot.ids[0])).toMatchObject({ turns: [{ index: 0, text: turn }] });
    const alternate = 'Alternate Timeline.jsonl';
    expect(await transcript(alternate, (await readRecallChat(archive, alternate)).ids[0])).toBe(404);
    expect(await transcript(file, 'changed')).toBe(404);
    expect(initial.qdrant).toBe(false);
    expect(initial.chapters).toEqual([
        { file, state: 'indexed', total: Object.keys(entries).length },
        { file: 'Missing.jsonl', state: 'unavailable' },
    ]);
    const chapter = path.join(archive, file);
    const original = await readFile(chapter, 'utf8');
    await writeFile(chapter, original.replace('unused alternate swipe', 'different alternate'));
    expect(await inspect()).toEqual(initial);
    await writeFile(chapter, original.replace(opening, 'Another opening.'));
    expect((await inspect()).chapters[0].state).toBe('missing');
    await writeFile(chapter, original.replace('earlier', 'new identity'));
    expect((await inspect()).chapters[0].state).toBe('unavailable');
    expect(await transcript(file, snapshot.ids[0])).toBe(404);
    expect(requests).toHaveLength(0);
});

test('Assistant rejects invalid or stale references and can uncheck a single manual selection', async ({ page }) => {
    const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
    const before = ['0', '1'].map(uid => ({ lorebookName: 'Orchard', uid }));
    await page.evaluate(async referenceEntries => {
        const { chat_metadata, saveChatConditional } = await import('/script.js');
        chat_metadata.chloMemoryBooks = { book: 'Orchard', referenceEntries };
        await saveChatConditional();
    }, before);
    const read = () => page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemoryBooks.referenceEntries);
    let references = ['0', '17'];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const output = { answer: 'Review the selection.', proposal: { references, checked: false } };
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] } });
    });
    await openDamon(page);
    const panel = page.locator('#chlo-workspace, #chlo-damon, #damon-settings');
    const ask = async title => {
        await modelChooses(page, 'references');
        await panel.getByLabel('Ask Damon').fill('Uncheck ' + title + ' in Additional references.');
        await panel.getByLabel('Send to assistant').click();
    };
    const remove = panel.getByRole('button', { name: 'Remove from references' });
    await ask('Gift');
    await expect(page.getByText(/An entry was missing/)).toBeVisible();
    await expect(remove).toHaveCount(0);
    references = ['0'];
    await ask('Gift');
    await expect(remove).toBeVisible();
    const data = JSON.parse(await readFile(file, 'utf8'));
    data.entries[0].comment = 'Another entry';
    await writeFile(file, JSON.stringify(data));
    await remove.click();
    await expect(page.getByText(/This Lorebook changed/)).toBeVisible();
    expect(await read()).toEqual(before);
    await ask('Another entry');
    await expect(panel.locator('.mw-box li')).toHaveText('Another entry');
    await remove.click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    expect(await read()).toEqual([before[1]]);
});

test('assistant edits and summarization require approval, and stale summaries stay out of automatic recall', async ({ page }) => {
    const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
    const read = async () => JSON.parse(await readFile(file, 'utf8')).entries;
    const revised = 'His first gift was a tin.';
    const content = 'The morning plan involved golden apples and a picnic.';
    const writers = [];
    const models = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const { messages, model } = route.request().postDataJSON();
        const system = messages[0].content;
        let output;
        if (system.includes('private story editor')) {
            const { question } = JSON.parse(messages.at(-1).content);
            output = question.includes('edit') ? { answer: 'Here is a shorter draft.', proposal: { uid: 0, content: revised } }
                : { answer: 'Ready to schedule.', proposal: { interval: 1, auto: true, book: 'Orchard', summaryLimit: 120 } };
        } else if (model === 'qa/memory' && messages[1]?.content.includes('"source"')) {
            expect(system).not.toContain('within 120 tokens');
            output = { title: 'The picnic', content, keywords: ['golden apples'] };
        } else {
            writers.push(JSON.stringify(messages));
            return route.fallback();
        }
        models.push(model);
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] } });
    });
    await page.evaluate(async () => {
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/roleplay';
        (await import('/script.js')).setOnlineStatus('Connected');
    });
    await openMemoryIcon(page);
    const panel = page.locator('#chlo-workspace, #chlo-damon, #damon-settings');
    await panel.locator('[data-mw=settings]').click();
    await panel.getByLabel('Memory model', { exact: true }).selectOption('memory');
    await panel.getByRole('button', { name: 'Save settings', exact: true }).click();
    await expect(panel.locator('#mw-side')).toBeHidden();
    await openDamon(page);
    await page.locator('#chlo-damon [data-mw=assistant-model]').click();
    await panel.getByLabel('Assistant connection').selectOption('memory');
    await panel.getByText('Use for all Damon conversations').click();
    await expect(page.locator('#damon-settings')).toBeHidden();
    await openDamonSettings(page);
    await page.locator('#damon-settings [data-section=context]').click();
    await page.getByLabel('Assistant Lorebook').selectOption('Orchard');
    await page.locator('[data-damon=close]').click();
    await modelChooses(page, 'entries');
    await panel.getByLabel('Ask Damon').fill('Please edit Gift to make it shorter.');
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.locator('.mw-byline')).toContainText('Damon');
    await checkReceipt(page, 'OpenRouter · Requested qa/memory');
    await panel.getByText('Review Lorebook edit').click();
    await expect(panel.locator('#mw-details')).toContainText(revised);
    expect((await read())[0].content).not.toBe(revised);
    await panel.getByText('Save edit').click();
    await expect.poll(async () => (await read())[0].content).toBe(revised);
    await modelChooses(page, 'settings');
    await panel.getByLabel('Ask Damon').fill('Automatically summarize every message in Orchard.');
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.getByText('Ready to schedule.')).toBeVisible();
    expect((await read())[2]).toBeUndefined();
    await panel.getByText('Apply settings').click();
    await expect.poll(async () => (await read())[2]?.content).toBe(content);
    expect(models).toEqual(['qa/memory', 'qa/memory', 'qa/memory']);
    expect((await read())[2]).toMatchObject({ disable: true, STMB_start: 0, STMB_end: 0 });
    await openMemoryIcon(page);
    await panel.getByText('Library', { exact: true }).click();
    await panel.locator('[data-mw=story]').click();
    const tool = panel.locator('#mw-tool dialog[open]:visible');
    await tool.getByText('Summary settings', { exact: true }).click();
    await expect(tool.getByLabel('Summary creation')).toHaveValue('auto');
    await tool.getByLabel('Summary creation').selectOption('manual');
    await tool.getByLabel('Token warning threshold').fill('25410');
    await tool.getByText('Save settings', { exact: true }).first().click();
    await expect(tool.getByText('Memory settings saved.')).toBeVisible();
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemoryBooks.tokenWarningThreshold)).toBe(25410);
    await panel.locator('[data-mw=library]').click();
    await reply(page, 'Where did we get golden apples?');
    expect(writers.at(-1)).toContain(content);
    expect(writers.at(-1)).not.toContain('Ready to schedule');
    await panel.locator('[data-mw=inspector]').click();
    await panel.locator('.mw-row:visible').filter({ hasText: 'The picnic' }).click();
    await panel.getByText('Open original scene').click();
    await expect(panel.locator('#mw-details')).toContainText('A new morning. What should we cook?');
    await panel.getByLabel('Back to Memory').click();
    await panel.getByText('Library', { exact: true }).click();
    await panel.getByText('Start next chapter').click();
    await panel.getByText('Create & open chat').click();
    await expect.poll(() => page.evaluate(() => SillyTavern.getContext().chatId)).toBe('Chapter 04');
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory.profile)).toBe('memory');
    await reply(page, 'What happened to the golden apples?');
    expect(writers.at(-1)).toContain(content);
    await panel.locator('[data-mw=inspector]').click();
    await panel.locator('.mw-row:visible').filter({ hasText: 'The picnic' }).click();
    await panel.getByText('Open original scene').click();
    await expect(panel.locator('#mw-details')).toContainText('A new morning. What should we cook?');
    const chapter = path.join(dataRoot, 'default-user', 'chats', 'archivist', 'Chapter 03.jsonl');
    const previous = await readFile(chapter, 'utf8');
    await writeFile(chapter, previous.replace('A new morning. What should we cook?', 'Changed scene.'));

    await reply(page, 'Did you find the golden apples?');
    expect(writers.at(-1)).not.toContain(content);
});

async function dragButton(page, device, start, end) {
    if (device === 'phone') {
        const session = await page.context().newCDPSession(page);
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [end] });
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await session.detach();
    } else {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        await page.mouse.move(end.x, end.y, { steps: 6 });
        await page.mouse.up();
    }
}

for (const [device, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    test.describe(`Memory on ${device}`, () => {
        test.use({ viewport, hasTouch: device === 'phone', isMobile: device === 'phone' });
        const activate = device === 'phone' ? button => button.tap() : button => button.click();

        test('Damon continuity proposes exact edits and keeps reading questions local', async ({ page }) => {
            test.setTimeout(135_000);
            const calls = [];
            const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
            const data = async () => JSON.parse(await readFile(file, 'utf8')).entries;
            const { panel } = await agentFixture(page, input => {
                calls.push(input);
                return { findings: [
                    { kind: 'edit', target: 'main', uid: '0', index: 0, before: 'his first gift', after: 'the first gift', why: 'Verify the gift.' },
                    { kind: 'edit', target: 'main', uid: '1', index: 0, before: 'left behind', after: 'moved', why: 'Verify the piano.' },
                ] };
            });
            await openDamonSettings(page);
            const general = page.locator('#damon-general');
            await general.getByText('Personality & replies').click();
            await general.getByLabel('Reply length').selectOption('Brief');
            await general.getByText('Continuity', { exact: true }).click();
            await general.getByLabel('Main Lorebook for this chapter').selectOption('Orchard');
            await closeDamonSettings(page, device);
            await modelChooses(page, 'continuity');
            await panel.getByLabel('Ask Damon').fill('Check this chapter for lorebook continuity.');
            const send = panel.getByLabel('Send to assistant');
            await send.click();
            await expect(panel.getByText('Verify the gift.')).toHaveCount(1, { timeout: 15000 });
            expect(calls).toHaveLength(1);
            expect(calls[0].stage).toBe('continuity');
            expect(calls[0].replyStyle.length).toContain('sentence');
            expect(calls[0].passages).toHaveLength(1);
            expect((await data())[0].content).toContain('his first gift');
            await panel.locator('.damon-finding summary').first().click();
            await panel.getByLabel('Proposed wording').first().fill('her first gift');
            await panel.getByText('Apply this change').first().click();
            await expect(panel.locator('.damon-finding summary').first()).toContainText('Applied');
            expect((await data())[0].content).toBe('The blue tin was her first gift.');
            await panel.locator('.damon-finding summary').last().click();
            await panel.getByText('Reject', { exact: true }).last().click();
            await expect(panel.locator('.damon-finding summary').last()).toContainText('Rejected');
            expect((await data())[1].content).toBe('The piano was left behind.');
            const input = panel.getByLabel('Ask Damon');
            await input.fill('Which chapter are we in?');
            await send.click();
            await expect(panel.locator('#damon-log')).toContainText('Main — Orchard');
            await input.fill('Did you finish reading all chapters?');
            await send.click();
            await expect(panel.locator('#damon-log')).toContainText('1 full chapter');
            expect(calls).toHaveLength(1);
        });

        test('Damon sends quiet local prompts and checks new turns only with consent', async ({ page }) => {
            test.setTimeout(140_000);
            const calls = [];
            const { panel } = await agentFixture(page, input => {
                calls.push(input);
                return { findings: [{ kind: 'event', why: 'The orchard reopened.' }] };
            });
            const slot = panel.locator('#damon-suggestion');
            await page.evaluate(async () => {
                const ctx = SillyTavern.getContext();
                ctx.chatMetadata.chloMemoryBooks = { book: 'Orchard', interval: 1, remind: true };
                (await import('/scripts/chlolirium/memory-books/index.js')).scheduleSummaries();
            });
            await expect(slot).toContainText('unsummarized');
            const inbox = panel.getByRole('button', { name: '1 unread reminder' });
            await inbox.click();
            await expect(inbox).toBeHidden();
            await expect(slot).toContainText('unsummarized');
            await expect(page.locator('#chlo-summary-notice')).toBeHidden();
            await slot.getByText('Dismiss').click();
            await expect(slot).toBeHidden();
            await page.evaluate(async () => {
                const ctx = SillyTavern.getContext();
                ctx.chatMetadata.chloMemoryBooks = { book: '', remind: false };
                ctx.chatMetadata.chloMemory = { threshold: 1 };
                await ctx.eventSource.emit(ctx.eventTypes.GENERATION_ENDED);
            });
            await expect(slot).toContainText('story tokens');
            await slot.getByText('At 70,000').click();
            await expect(slot).toBeHidden();
            expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory.snooze)).toBe(70000);
            const turn = async text => page.evaluate(async text => {
                const ctx = SillyTavern.getContext();
                ctx.chat.push({ name: 'Author', is_user: true, mes: text });
                await ctx.eventSource.emit(ctx.eventTypes.GENERATION_ENDED);
            }, text);
            await page.evaluate(() => { SillyTavern.getContext().chatMetadata.chloMemory.flashbook = 'Orchard'; });
            await turn('I flashed back to the day we met. ' + 'We went picking apples. '.repeat(15));
            await expect(slot).toContainText('scene from the past');
            await panel.getByLabel('Minimize assistant').click();
            await expect(panel).toHaveAttribute('data-suggestion', '');
            await restoreDamon(page, panel);
            await slot.getByText('Dismiss').click();
            expect(calls).toHaveLength(0);
            await page.evaluate(() => { SillyTavern.getContext().chatMetadata.chloMemory.flashbook = ''; });
            await openDamonSettings(page);
            const general = page.locator('#damon-general');
            await general.getByText('Continuity', { exact: true }).click();
            await general.getByLabel('Main Lorebook for this chapter').selectOption('Orchard');
            await general.getByLabel('Check new scenes with AI in this chapter').check();
            await closeDamonSettings(page, device);
            const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
            const orchard = JSON.parse(await readFile(file, 'utf8'));
            orchard.entries[2] = { uid: 2, comment: 'Orchard', content: 'Restricted orchard notes.',
                characterFilter: [{ type: 'character', name: 'archivist', state: 'excluded' }] };
            await writeFile(file, JSON.stringify(orchard));
            await turn('The orchard reopened!');
            await expect(slot).toContainText('The orchard reopened.');
            expect(calls.map(c => c.stage)).toEqual(['watch']);
            expect(calls[0].recent.length).toBeLessThanOrEqual(3);
            expect(calls[0].excerpts.map(e => e.title).sort()).toEqual(['A piano', 'Gift']);
            const dialog = page.waitForEvent('dialog').then(d => d.dismiss());
            await slot.getByText('Review chapter').click();
            await dialog;
            await expect(panel.getByLabel('Ask Damon')).toHaveValue('');
            await expect(slot).toContainText('The orchard reopened.');
            expect(calls).toHaveLength(1);
        });

        test('Damon separates scene summaries and flashbacks and refuses stale evidence', async ({ page }) => {
            test.setTimeout(140_000);
            const file = name => path.join(dataRoot, 'default-user', 'worlds', name + '.json');
            const load = async name => JSON.parse(await readFile(file(name), 'utf8')).entries;
            const save = (name, entries) => writeFile(file(name), JSON.stringify({ entries }));
            const original = 'The orchard opened.';
            await save('Main', { 0: { uid: 0, comment: 'Story so far', content: original, key: [] } });
            await save('Recaps', { 0: { uid: 0, comment: 'A new morning', content: 'They picked apples.', key: [], disable: true,
                stmemorybooks: true, STMB_chatId: 'Chapter 03', STMB_start: 0, STMB_end: 0 } });
            await page.evaluate(async () => {
                await (await import('/scripts/world-info.js')).updateWorldInfoList();
                const ctx = SillyTavern.getContext();
                ctx.chatMetadata.chloMemoryBooks = { book: 'Recaps' };
                ctx.chatMetadata.chloMemory = { flashbook: 'Orchard' };
                ctx.characters[ctx.characterId].data.extensions.world = 'Main';
            });
            const calls = [];
            const { panel } = await agentFixture(page, input => {
                calls.push(input);
                return { findings: input.intent === 'merge'
                    ? [{ kind: 'edit', target: 'main', uid: '0', index: 'summary', before: original, after: original + ' They picked apples.', why: 'Completed.' }]
                    : [{ kind: 'flashback', title: 'The key', era: 'Last spring', when: 'A brass key', index: 0, why: 'Earlier visit.', after: 'Last spring. They lost a key.' }] };
            });
            const request = async question => {
                await modelChooses(page, question.includes('summary') ? 'merge' : 'flash review');
                await panel.getByLabel('Ask Damon').fill(question);
                await panel.getByLabel('Send to assistant').click();
            };
            await request('Fold the latest saved summary into Story so far.');
            await expect(panel.locator('.damon-finding summary').last()).toContainText('Story so far');
            expect(calls[0].passages).toEqual([]);
            expect(calls[0].summary.content).toBe('They picked apples.');
            expect((await load('Main'))[0].content).toBe(original);
            await panel.locator('.damon-finding summary').last().click();
            await panel.getByText('Apply this change').last().click();
            await expect(panel.locator('.damon-finding summary').last()).toContainText('Applied');
            expect((await load('Main'))[0].content).toContain('picked apples');
            expect((await load('Recaps'))[0].disable).toBe(true);
            const check = () => request('Check this chapter for a new flashback.');
            await check();
            await expect(panel.locator('.damon-finding summary').last()).toContainText('The key');
            expect(calls[1].books.map(b => b.book)).toEqual(['Orchard']);
            await panel.locator('.damon-finding summary').last().click();
            await page.evaluate(() => { SillyTavern.getContext().chat[0].mes += ' Changed.'; });
            await panel.getByText('Apply this change').last().click();
            await expect(page.getByText(/Review again before applying/)).toBeVisible();
            expect(Object.keys(await load('Orchard'))).toHaveLength(2);
            await check();
            await expect(panel.locator('.damon-finding summary')).toHaveCount(3);
            await panel.locator('.damon-finding summary').last().click();
            await panel.getByText('Apply this change').last().click();
            await expect(panel.locator('.damon-finding summary').last()).toContainText('Applied');
            const added = Object.values(await load('Orchard')).find(e => e.comment === 'The key');
            expect(added.chloFlashback).toMatchObject({ era: 'Last spring', when: 'A brass key' });
            expect(added.constant).toBe(false);
        });

        test('minimized Damon preserves drafts and uses the correct position on restore', async ({ page }) => {
            const host = await openDamon(page, false);
            const minimize = host.getByLabel('Minimize assistant');
            const mini = host.getByLabel('Restore assistant');
            await host.getByLabel('Ask Damon').fill('Unsent question');
            const full = await host.boundingBox();
            await minimize.click();
            if (device === 'phone') {
                const controls = page.locator('#chlo-mobile .cm-brand');
                const dock = page.locator('#chlo-toolbar-mobile-slot #chlo-damon .mini');
                await expect(dock).toHaveCount(1);
                await expect(mini).toBeHidden();
                const wand = page.locator('#extensionsMenuButton');
                for (const action of ['Hide Damon', 'Show Damon']) {
                    await wand.tap();
                    await page.locator('#extensionsMenu').getByRole('button', { name: action }).tap();
                    await expect(dock).toHaveCount(action === 'Show Damon' ? 1 : 0);
                }
                await controls.tap();
                await expect(dock).toBeInViewport({ ratio: 1 });
                await expect(dock.locator('[data-name]')).toHaveText('Damon');
                await expect(dock.locator('.mini-image')).toBeVisible();
                await dock.tap();
                await expect(controls).toHaveAttribute('aria-expanded', 'false');
                await expect(host.getByLabel('Ask Damon')).toHaveValue('Unsent question');
                await expect(minimize).toBeVisible();
                await minimize.tap();
                await page.reload();
                await openChat(page);
                await expect(dock).toHaveCount(1);
                await controls.tap();
                await dock.tap();
                await expect(minimize).toBeVisible();
                return;
            }
            const mark = mini.locator('.damon-mark');
            await expect(mark).toBeVisible();
            expect(await mark.evaluate(el => getComputedStyle(el, '::before').maskImage)).toContain('/courtyard/assets/icons/damon.svg');
            const before = await mini.boundingBox();
            const start = { x: before.x + 30, y: before.y + before.height / 2 };
            const end = { x: start.x + 74, y: start.y + 110 };
            await dragButton(page, device, start, end);
            await expect(mini).toBeVisible();
            const moved = await mini.boundingBox();
            expect(moved.x - before.x).toBeCloseTo(74, 0);
            expect(moved.y - before.y).toBeCloseTo(110, 0);
            await mini.press('Shift+ArrowUp');
            const saved = await mini.boundingBox();
            expect(saved.y).toBeCloseTo(moved.y - 30, 0);
            // Switching layouts must leave the saved desktop position untouched.
            await page.setViewportSize({ width: 320, height: 640 });
            const controls = page.locator('#chlo-mobile .cm-brand');
            await controls.click();
            await expect(page.locator('#chlo-toolbar-mobile-slot #chlo-damon .mini')).toBeInViewport({ ratio: 1 });
            await mini.press('ArrowUp');
            await mini.press('Escape');
            await expect(controls).toHaveAttribute('aria-expanded', 'false');
            await page.setViewportSize(viewport);
            await expect.poll(() => mini.boundingBox()).toEqual(saved);
            await activate(mini);
            await expect(host.getByLabel('Ask Damon')).toHaveValue('Unsent question');
            await expect(minimize).toBeVisible();
            const restored = await host.boundingBox();
            expect(restored.x).toBeCloseTo(full.x, 0);
            expect(restored.y).toBeCloseTo(full.y, 0);
            await minimize.click();
            await page.reload();
            await openChat(page);
            await expect(mini).toBeVisible();
            const reloaded = await mini.boundingBox();
            expect(reloaded.x).toBeCloseTo(saved.x, 0);
            expect(reloaded.y).toBeCloseTo(saved.y, 0);
            await mini.press('Enter');
            await expect(minimize).toBeVisible();
        });

        test('Ask Memory and Story Memory share the Additional references checkboxes', async ({ page }) => {
            const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
            const entries = {
                0: { uid: 0, comment: '[CHAPTER 001] The garden', content: 'They planted an apple tree.', disable: true },
                8: { uid: 8, comment: '[CHAPTER 002] The harvest', content: 'They picked three apples.', disable: true },
            };
            const original = JSON.stringify({ entries });
            await writeFile(file, original);
            const other = { lorebookName: 'Another book', uid: '0' };
            await page.evaluate(async ref => {
                const { chat_metadata, saveChatConditional } = await import('/script.js');
                const { oai_settings } = await import('/scripts/openai.js');
                oai_settings.chat_completion_source = 'openrouter';
                oai_settings.openrouter_model = 'qa/roleplay';
                chat_metadata.chloMemoryBooks = { book: 'Orchard', start: 0, end: 0, summaryContext: { limit: 5 }, referenceEntries: [ref] };
                await saveChatConditional();
            }, other);
            const inputs = [];
            await page.route('**/api/backends/chat-completions/generate', async route => {
                const input = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
                inputs.push(input);
                const output = input.source ? { title: 'The orchard', content: 'They cooked.', keywords: ['apples'] }
                    : { answer: 'Review these entries.', proposal: { references: [0, '8', '8'], checked: true } };
                await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] } });
            });
            const read = () => page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemoryBooks.referenceEntries);
            await openDamon(page);
            const panel = page.locator('#chlo-workspace, #chlo-damon, #damon-settings');
            await modelChooses(page, 'references');
            await panel.getByLabel('Ask Damon').fill('Include Chapters 001 and 002 as permanent summary references.');
            await panel.getByLabel('Send to assistant').click();
            const apply = panel.getByRole('button', { name: 'Include in summaries', exact: true });
            await expect(apply).toBeVisible();
            expect(inputs[0].referenceOptions).toEqual([
                { uid: '0', title: entries[0].comment, checked: false }, { uid: '8', title: entries[8].comment, checked: false },
            ]);
            expect(inputs[0].passages).toBeUndefined();
            await expect(panel.locator('.mw-box li')).toHaveText([entries[0].comment, entries[8].comment]);
            expect(await read()).toEqual([other]);
            await apply.click();
            await expect(panel.getByText('Changes applied')).toBeVisible();
            await page.reload();
            await openChat(page);
            await openMemoryIcon(page);
            await panel.getByText('Library', { exact: true }).click();
            await panel.locator('[data-mw=story]').click();
            const tool = panel.locator('#mw-tool dialog[open]:visible');
            await tool.getByText('Summary context', { exact: true }).click();
            await expect(tool.getByLabel('Previous summaries')).toHaveValue('5');
            await expect(tool.getByLabel('Include relevant memories automatically')).not.toBeChecked();
            await tool.getByText('Additional references', { exact: true }).click();
            for (const entry of Object.values(entries)) await expect(tool.getByLabel(entry.comment)).toBeChecked();
            await tool.getByRole('button', { name: 'Create summary', exact: true }).click();
            await expect(tool.getByText('Draft ready to review.')).toBeVisible();
            expect(inputs[1].additionalContext.map(row => row.memory)).toEqual([entries[0].content, entries[8].content]);
            await tool.getByRole('button', { name: 'Discard draft', exact: true }).click();
            await tool.getByLabel(entries[0].comment).uncheck();
            expect(await read()).toEqual([other, { lorebookName: 'Orchard', uid: '8' }]);
            expect(await readFile(file, 'utf8')).toBe(original);
        });

        test('Ask Memory formats new and saved Markdown replies without changing the text', async ({ page }) => {
            const question = 'What does **this** mean?';
            const answer = [
                '## Chapter 2 — The orchard', '', '### Notes',
                '- **Arrival:** At *noon* (#7).', '- A second visit.', '',
                '> “We’ll be back!” — #15', '', '---', '',
                '1. Read the `blue_tin` label.', '2. Bring the basket.', '',
                '#40 is a citation… 2 * 3 = 6. \\*literal\\*', 'Next line.', '',
                '```', '*verbatim* ' + 'x'.repeat(120), '```', '',
                '<p data-mw="close" class="mw-row" style="color:red"><button>Fake action</button></p>',
                '![image](/unwanted-image.png) [link](/unwanted-link)',
            ].join('\n');
            await page.route('**/api/backends/chat-completions/generate', route => route.fulfill({
                json: { choices: [{ message: { role: 'assistant', content: JSON.stringify({ answer }) } }] },
            }));
            await page.evaluate(async () => {
                const { oai_settings } = await import('/scripts/openai.js');
                oai_settings.chat_completion_source = 'openrouter';
                oai_settings.openrouter_model = 'qa/roleplay';
            });
            await openDamon(page);
            const panel = page.locator('#chlo-workspace, #chlo-damon, #damon-settings');
            await panel.getByLabel('Ask Damon').fill(question);
            await panel.getByLabel('Send to assistant').click();
            const rendered = panel.locator('.mw-answer');
            await expect(rendered.locator('h2')).toHaveText('Chapter 2 — The orchard');
            await expect(rendered.locator('h3')).toHaveText('Notes');
            await expect(rendered.locator('ul li strong')).toHaveText('Arrival:');
            await expect(rendered.locator('em')).toHaveText('noon');
            await expect(rendered.locator('blockquote')).toHaveText('“We’ll be back!” — #15');
            await expect(rendered.locator('hr')).toHaveCount(1);
            await expect(rendered.locator('ol li code')).toHaveText('blue_tin');
            await expect(rendered.locator('p:has(br)')).toContainText('#40 is a citation… 2 * 3 = 6. *literal*');
            await expect(rendered.locator('pre code')).toContainText('*verbatim*');
            await expect(rendered.locator('button, img, a, [data-mw], [style], [class]')).toHaveCount(0);
            await expect(panel.locator('.mw-me')).toHaveText(question);
            expect(await panel.locator('#damon-log').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

            await page.reload();
            await openChat(page);
            await openDamon(page);
            await expect(rendered.locator('strong')).toHaveText('Arrival:');
            const saved = await page.evaluate(async () => {
                const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
                const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
                const session = recallSession();
                await syncAssistant(session, 'load');
                return session.assistant.thread[0].answer;
            });
            expect(saved).toBe(answer);
        });

        test('Ask Memory reads whole chapters and exact ranges with the active descriptions', async ({ page }) => {
            const archive = path.join(dataRoot, 'default-user', 'chats', 'archivist');
            const file = 'Chapter 02.jsonl';
            const turns = Array.from({ length: 20 }, (_, i) => i % 2
                ? { is_user: true, name: 'Author', mes: 'I visited the orchard on day ' + i + '.' }
                : { name: 'Archivist', mes: 'The events of the chapter were recorded on day ' + i + '. ' + 'An apple fell to the ground. '.repeat(85) });
            await writeFile(path.join(archive, file), [{ chat_metadata: { integrity: 'earlier' } }, ...turns].map(row => JSON.stringify(row)).join('\n'));
            const snapshot = await readRecallChat(archive, file);
            const scope = { file: 'Chapter 03.jsonl', avatar: 'archivist.png', automatic: 'words', links: [{ file, identity: snapshot.ids[0] }] };
            const current = path.join(archive, scope.file);
            const [header, ...rest] = (await readFile(current, 'utf8')).split('\n');
            const meta = JSON.parse(header);
            meta.chat_metadata.chloRecall = scope;
            await writeFile(current, [JSON.stringify(meta), ...rest].join('\n'));
            await page.evaluate(async scope => {
                const { characters, this_chid, chat_metadata } = await import('/script.js');
                const { power_user } = await import('/scripts/power-user.js');
                const { oai_settings } = await import('/scripts/openai.js');
                oai_settings.chat_completion_source = 'openrouter';
                oai_settings.openrouter_model = 'qa/roleplay';
                oai_settings.openai_max_context = 65536;
                chat_metadata.chloRecall = scope;
                power_user.persona_description = '{{user}} is a clockmaker. ' + 'Detail. '.repeat(450) + 'Age: 25.';
                const card = characters[this_chid];
                card.description = '{{char}} is a gardener.';
                card.data.creator_notes = 'Private notes excluded.';
            }, scope);
            await openDamon(page);
            const panel = page.locator('#chlo-workspace, #chlo-damon, #damon-settings');
            const input = panel.getByLabel('Ask Damon');
            const question = 'What can you tell me about the events of Chapter 2? Please reference the original messages and distinguish confirmed events from assumptions.';
            await modelChooses(page, 'chapters');
            await input.fill(question);
            const share = panel.getByLabel('Include character and persona descriptions');
            await expect(share).toBeChecked();
            await panel.getByLabel('Send to assistant').click();
            await expect(panel.locator('.mw-byline')).toBeVisible();
            const payload = JSON.parse(requests[0].messages.at(-1).content);
            expect(payload.profiles).toEqual([
                { source: 'persona', name: expect.any(String), description: expect.stringMatching(/is a clockmaker.*Age: 25\.$/) },
                { source: 'character', name: expect.any(String), description: expect.stringContaining('is a gardener.') },
            ]);
            for (const profile of payload.profiles) expect(profile.description.startsWith(profile.name + ' is')).toBe(true);
            expect(JSON.stringify(payload)).not.toContain('Private notes excluded.');
            expect(requests).toHaveLength(1);
            expect(payload.stage).toBe('originals');
            expect(payload.recent).toEqual([]);
            expect(payload.reading).toEqual([{ file, kind: 'chapter', count: 20, start: 0, end: 19 }]);
            expect(payload.passages.map(p => p.text)).toEqual(turns.map(turn => turn.mes));
            expect(new Set(payload.passages.map(p => p.speaker))).toEqual(new Set(['Author', 'Archivist']));
            expect(new Set(payload.passages.map(p => p.role))).toEqual(new Set(['user', 'character']));
            expect(payload.passages.map(p => p.index)).toEqual([...new Set(payload.passages.map(p => p.index))].sort((a, b) => a - b));
            await panel.getByText('Sources · 3').click();
            await expect(panel.getByText(/Persona description · /)).toBeVisible();
            await expect(panel.getByText(/Character description · /)).toBeVisible();
            await panel.getByText('Chapter 02 · Full chapter · 20 messages').click();
            await expect(panel.getByText('Author · #19')).toBeVisible();
            await panel.getByLabel('Back to Memory').click();

            await openDamonSettings(page);
            await page.locator('#damon-settings [data-section=context]').click();
            await share.uncheck();
            await expect(share).toBeEnabled();
            await page.locator('[data-damon=close]').click();
            await modelChooses(page, 'story');
            await input.fill('Which speakers are quoted?');
            await panel.getByLabel('Send to assistant').click();
            await expect(panel.locator('.mw-byline')).toHaveCount(2);
            const next = JSON.parse(requests[1].messages.at(-1).content);
            expect(next.profiles).toEqual([]);
            expect(JSON.stringify(next)).not.toContain('is a gardener.');
            expect(JSON.stringify(next)).not.toContain('Age: 25.');
            expect(next.stage).toBe('search');

            async function read(question) {
                const before = requests.length;
                await modelChooses(page, question === 'When did I first mention the orchard?' ? 'story' : 'chapters');
                await input.fill(question);
                await panel.getByLabel('Send to assistant').click();
                await expect(panel.locator('.mw-byline')).toHaveCount(before + 1);
                expect(requests).toHaveLength(before + 1);
                return JSON.parse(requests.at(-1).messages.at(-1).content);
            }
            const range = await read('What happened in messages 2–17 of Chapter 2?');
            expect(range.passages.map(row => row.text)).toEqual(turns.slice(2, 18).map(row => row.mes));
            expect(range.profiles).toEqual([]);
            expect(range.reading).toEqual([{ file, kind: 'range', start: 2, end: 17, count: 16 }]);
            const both = await read('Compare Chapters 2 and 3.');
            expect(both.passages.slice(0, 20)).toEqual(payload.passages);
            expect(both.passages.at(-1)).toMatchObject({ file: scope.file, index: 0, text: 'A new morning. What should we cook?' });
            const lookup = await read('When did I first mention the orchard?');
            expect(lookup.stage).toBe('search');
            expect(lookup.passages.length).toBeGreaterThan(0);
            expect(lookup.passages.length).toBeLessThanOrEqual(6);

            const missing = 'Summarize messages 15 through 30 of Chapter 2';
            await modelChooses(page, 'chapters');
            await input.fill(missing);
            await panel.getByLabel('Send to assistant').click();
            await expect(page.getByText(/message range is outside/)).toBeVisible();
            await expect(input).toHaveValue(missing);
            expect(requests).toHaveLength(5);
        });

        test('Damon enforces one task budget, lets the author stop and rechecks cited originals', async ({ page }) => {
            test.setTimeout(150_000);
            const calls = [];
            const file = 'Chapter 03.jsonl';
            const question = 'Recap this chapter';
            let release;
            const hold = new Promise(resolve => { release = resolve; });
            await page.route('**/api/chatgpt-plan/accounts', route => route.fulfill({ json: {
                accounts: [{ id: 'trial', signedIn: true, enabled: true, label: 'Reader' }],
            } }));
            await page.route('**/api/chatgpt-plan/models', route => route.fulfill({ json: {
                models: [{ id: 'example', name: 'Example', context: 100000, efforts: ['medium', 'xhigh'] }],
            } }));
            // Each long turn fits on its own. Together they exceed the model window.
            await page.route('**/api/tokenizers/openai/count*', route => {
                const body = route.request().postData() ?? '';
                const turns = ['a', 'b'].filter(c => body.includes(c.repeat(1000))).length;
                if (!turns) return route.continue();
                return route.fulfill({ json: { token_count: turns * 60000 } });
            });
            await page.route('**/api/chatgpt-plan/ask', async route => {
                const data = JSON.parse(route.request().postDataJSON().input);
                calls.push(data);
                expect(route.request().postDataJSON().effort).toBe('xhigh');
                if (calls.length === 2) await hold;
                if (calls.length === 4) return route.fulfill({ json: { failed: true, status: 502, message: 'Interrupted stream' } });
                const result = data.stage === 'section'
                    ? { answer: 'Private note', citations: [{ file, index: data.passages[0].index }] }
                    : data.revisited ? { answer: 'Verified result', citations: [{ file, index: 1 }] }
                        : { answer: 'Provisional answer', revisit: [{ file, index: 1 }, { file: 'Unrelated', index: 0 }] };
                await route.fulfill({ json: { text: JSON.stringify(result), usage: { total_tokens: 61000 } } });
            });
            await page.evaluate(async () => {
                const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
                const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
                const session = recallSession();
                await syncAssistant(session, 'load');
                await syncAssistant(session, 'choose', { plan: { id: 'trial', model: 'example', name: 'Example' } });
                const { chat } = await import('/script.js');
                chat.splice(0, chat.length, { name: 'Reader', is_user: true, mes: 'a'.repeat(260000) }, { name: 'Archivist', mes: 'b'.repeat(260000) });
            });
            const host = await openDamon(page);
            const input = host.getByLabel('Ask Damon');
            const send = host.getByLabel('Send to assistant');
            const settings = page.locator('#damon-settings');
            const mode = settings.getByLabel('Context per request');
            await host.locator('[data-mw=assistant-model]').click();
            const effort = settings.getByLabel('Reasoning effort');
            await expect(effort).toBeVisible();
            await expect(effort.locator('option')).toHaveText(['Provider default', 'Medium', 'Very High']);
            await effort.selectOption('xhigh');
            await settings.getByText('Use for all Damon conversations').click();
            await host.locator('[data-mw=assistant-model]').click();
            await expect(effort).toHaveValue('xhigh');
            await settings.getByLabel('Close assistant settings').click();
            // The outgoing Connections drawer is still visible during its exit transition.
            await expect(settings).toBeHidden();
            const task = settings.getByLabel('Total task budget');
            const save = async () => {
                await settings.getByText('Save context').click();
                await expect(settings.getByText('Context saved')).toBeVisible();
                await closeDamonSettings(page, device);
                await expect(settings).toBeHidden();
            };
            await openDamonSettings(page);
            await expect(mode).toHaveValue('auto');
            await mode.selectOption('maximum');
            await task.selectOption('custom');
            await settings.getByLabel('Tokens per task').fill('90000');
            await expect(settings.getByLabel('Assistant context in tokens')).toBeHidden();
            await save();
            await modelChooses(page, 'chapters');
            await input.fill(question);
            await send.click();
            await expect(page.getByText(/Task budget reached/)).toBeVisible();
            await expect(input).toHaveValue(question);
            expect(calls).toHaveLength(1);
            await openDamonSettings(page);
            await expect(mode).toHaveValue('maximum');
            await expect(settings.getByLabel('Tokens per task')).toHaveValue('90000');
            await task.selectOption('unlimited');
            await save();
            const resume = host.getByRole('button', { name: 'Resume', exact: true });
            await resume.click();
            await expect(host.locator('#damon-progress')).toBeVisible();
            await expect.poll(() => calls.length).toBe(2);
            await expect(host.locator('#damon-log #damon-progress small')).toHaveText(/Reading|Reviewing/);
            await expect(host.locator('#damon-log .from-user')).toHaveText(question);
            await host.getByRole('button', { name: 'Stop', exact: true }).click();
            await expect(input).toHaveValue(question);
            await expect(host.locator('#damon-progress')).toBeHidden();
            await expect(host.locator('#damon-log .from-user')).toHaveCount(0);
            release();
            await expect(host.locator('.mw-answer')).toHaveCount(0);
            await resume.click();
            await expect(page.getByText('Interrupted stream')).toBeVisible();
            await host.getByText('2 of 2 parts saved').click();
            await expect(host.locator('#damon-resume p')).toHaveText(['Private note', 'Private note']);
            await expect(host.locator('#damon-resume')).toBeInViewport();
            await expect(resume).toBeInViewport();
            expect(await host.locator('#damon-resume').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
            await resume.click();
            await expect(host.locator('.mw-answer')).toHaveText('Verified result');
            await expect(host.locator('.mw-byline')).not.toContainText('Very High');
            expect(calls.map(call => call.stage)).toEqual(['section', 'section', 'section', 'synthesis', 'synthesis', 'synthesis']);
            expect(calls.at(-1).revisited).toMatchObject([{ file, index: 1 }]);
            await expect(host.getByRole('button', { name: 'Chapter 03 · #1', exact: true })).toBeVisible();
            await expect(host.getByText('Private note')).toHaveCount(0);
            const stats = await statistics(page);
            await expect(stats).toContainText('Very High');
            await expect(stats.getByText(/5 requests ·/)).toBeVisible();
            await expect(stats.getByText(/Context per request · 100.000/)).toBeVisible();
            await expect(stats.getByText('Task budget · Unlimited')).toBeVisible();
            expect(requests).toHaveLength(0);
        });

        test('Ask Memory combines a long read on the selected plan into a single reply', async ({ page }) => {
            const calls = [];
            await page.route('**/api/chatgpt-plan/ask', async route => {
                const { id, model, input } = route.request().postDataJSON();
                expect([id, model]).toEqual(['trial', 'example']);
                const data = JSON.parse(input);
                calls.push(data);
                const answer = data.stage === 'section' ? 'Section ' + calls.length : 'Combined answer';
                await route.fulfill({ json: { text: JSON.stringify({ answer }), model } });
            });
            // Each long turn fits on its own. Together they exceed the model window.
            await page.route('**/api/tokenizers/openai/count*', route => {
                const body = route.request().postData() ?? '';
                const turns = ['a', 'z'].filter(c => body.includes(c.repeat(1000))).length;
                if (!turns) return route.continue();
                return route.fulfill({ json: { token_count: turns * 60000 } });
            });
            await page.evaluate(async () => {
                const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
                const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
                const { getStringHash } = await import('/shared/string-hash.js');
                const session = recallSession();
                await syncAssistant(session, 'load');
                await syncAssistant(session, 'choose', { plan: { id: 'trial', model: 'example', name: 'Example' } });
                const { requestPersonal } = await import('/scripts/chlolirium/memory/personal.js');
                await requestPersonal(session, { action: 'save', revision: null, text: 'Use plain English.', category: 'writing', shared: true, pinned: false });
                const { chat } = await import('/script.js');
                chat.splice(0, chat.length,
                    { name: 'Reader', is_user: true, mes: 'a'.repeat(260000), swipes: ['unused'] },
                    { is_system: true, mes: 'system' },
                    { name: 'Archivist', mes: 'carried', extra: { chloContinuation: { digest: getStringHash('carried') } } },
                    { name: 'Archivist', mes: 'z'.repeat(260000) });
            });
            await openDamon(page);
            const panel = page.locator('#chlo-workspace, #chlo-damon, #damon-settings');
            await modelChooses(page, 'chapters');
            await panel.getByLabel('Ask Damon').fill('Recap this chapter');
            await panel.getByLabel('Send to assistant').click();
            await expect(panel.locator('.mw-answer')).toHaveText('Combined answer');
            expect(calls.map(call => call.stage)).toEqual(['section', 'section', 'synthesis']);
            expect(calls[0].passages).toMatchObject([{ index: 0, text: 'a'.repeat(260000) }]);
            expect(calls[1].passages).toMatchObject([{ index: 3, text: 'z'.repeat(260000) }]);
            expect(calls[0].personalMemory).toBeUndefined();
            expect(calls[2].personalMemory).toEqual([{ text: 'Use plain English.', category: 'writing' }]);
            expect(calls[2].notes).toEqual(['Section 1', 'Section 2']);
            expect(calls[2].passages).toBeUndefined();
            await panel.getByText(/^Sources ·/).click();
            await expect(panel.getByText(/Read in 2 parts/)).toBeVisible();
            expect(requests).toHaveLength(0);
        });

        test('Memory plan keeps the original selection, routes summaries and flashbacks and respects Damon’s override', async ({ page }) => {
            test.setTimeout(150_000);
            await page.evaluate(async () => {
                const { chat_metadata, saveChatConditional } = await import('/script.js');
                chat_metadata.chloMemory = { profile: 'memory', flashbacks: true, flashbook: 'Orchard' };
                chat_metadata.chloMemoryBooks = { book: 'Orchard', start: 0, end: 0, interval: 25, tokenWarningThreshold: 25000 };
                await saveChatConditional();
            });
            const calls = [], catalogs = [];
            const account = { id: 'one', label: 'private@example.test', signedIn: true, enabled: true };
            let signedIn = true;
            await page.route('**/api/chatgpt-plan/**', route => {
                const action = route.request().url().split('/').pop();
                const data = route.request().postDataJSON();
                if (action === 'accounts') return route.fulfill({ json: { accounts: [
                    { ...account, signedIn, enabled: signedIn }, { id: 'two', label: 'Disabled', signedIn: true, enabled: false },
                ] } });
                if (action === 'models') {
                    catalogs.push(data);
                    return route.fulfill({ json: { models: [{ id: 'writer', name: 'Writer' }, { id: 'reader', name: 'Reader' }] } });
                }
                calls.push({ action, ...data });
                if (!signedIn) return route.fulfill({ status: 401, json: { message: 'Please reconnect.' } });
                const input = JSON.parse(data.input);
                const output = action === 'ask' ? { answer: 'Answer by ' + data.model } : input.candidates ? { ids: ['0'] }
                    : { title: 'The orchard', content: 'They cooked.', keywords: ['apples'] };
                return route.fulfill({ json: { text: JSON.stringify(output), model: data.model + '-actual',
                    usage: { prompt_tokens: 70, completion_tokens: 31, total_tokens: 101 } } });
            });
            const panel = page.locator('#chlo-workspace, #chlo-damon, #damon-settings');
            const main = panel.getByLabel('Memory model', { exact: true });
            const flash = panel.getByLabel('Flashbacks and shared moments', { exact: true });
            const save = async () => {
                await panel.getByRole('button', { name: 'Save settings', exact: true }).click();
                await expect(panel.locator('#mw-side')).toBeHidden();
            };
            await openMemoryIcon(page);
            await panel.locator('[data-mw=settings]').click();
            await expect(main.locator('optgroup option')).toHaveCount(2);
            expect(catalogs).toEqual([{ id: 'one' }]);
            await expect(main).toHaveValue('memory');
            await main.selectOption('chatgpt-plan:one:writer');
            await expect(panel.getByText('Manage usage')).toBeVisible();
            await panel.getByText('Task models', { exact: true }).click();
            await flash.selectOption('chatgpt-plan:one:reader');
            await save();
            await page.reload();
            await openChat(page);
            const metadata = await page.evaluate(() => SillyTavern.getContext().chatMetadata);
            expect(metadata.chloMemory).toMatchObject({ profile: 'chatgpt-plan:one:writer', flashRoute: 'chatgpt-plan:one:reader' });
            expect(JSON.stringify(metadata)).not.toContain(account.label);
            expect(metadata.chloMemoryBooks).toMatchObject({ interval: 25, tokenWarningThreshold: 25000 });
            expect(calls).toHaveLength(0);
            await openMemoryIcon(page);
            await panel.locator('[data-mw=settings]').click();
            await expect(main.locator('optgroup option')).toHaveCount(2);
            await expect(main).toHaveValue('chatgpt-plan:one:writer');
            await expect(flash).toHaveValue('chatgpt-plan:one:reader');
            await panel.getByLabel('Back to Memory').click();
            await panel.getByText('Library', { exact: true }).click();
            await panel.locator('[data-mw=story]').click();
            const tool = panel.locator('#mw-tool dialog[open]:visible');
            await tool.getByRole('button', { name: 'Create summary', exact: true }).click();
            await expect(tool.getByText('Draft ready to review.')).toBeVisible();
            expect(calls[0]).toMatchObject({ action: 'memory', id: 'one', model: 'writer' });
            await expect(tool.locator('[data-role=receipts]')).toContainText('writer-actual: 101 tokens');
            expect(calls[0].instructions).toBeTruthy();
            expect(calls[0].input).toContain('What should we cook?');
            await tool.getByRole('button', { name: 'Discard draft', exact: true }).click();
            await panel.locator('[data-mw=library]').click();
            await panel.getByRole('button', { name: 'Close Memory', exact: true }).click();
            await openDamon(page);
            const ask = async () => {
                await panel.getByLabel('Ask Damon').fill('What did we cook?');
                await panel.getByLabel('Send to assistant').click();
            };
            await expect(panel.locator('[data-mw=assistant-model]')).not.toContainText('writer');
            await panel.locator('[data-mw=assistant-model]').click();
            await panel.getByLabel('Assistant connection').selectOption('chatgpt-plan:one:writer');
            await panel.getByText('Use for all Damon conversations').click();
            await ask();
            await expect(panel.locator('.mw-answer').last()).toHaveText('Answer by writer');
            await panel.locator('[data-mw=assistant-model]').click();
            await panel.getByLabel('Assistant connection').selectOption('chatgpt-plan:one:reader');
            await panel.getByText('Use for all Damon conversations').click();
            await expect(panel.locator('#mw-side')).toBeHidden();
            await ask();
            await expect(panel.locator('.mw-answer').last()).toHaveText('Answer by reader');
            expect(calls.slice(1).map(row => [row.action, row.model])).toEqual([['ask', 'writer'], ['ask', 'reader']]);
            expect(requests).toHaveLength(0);
            await reply(page, 'What was in the blue tin?');
            expect(calls.at(-1)).toMatchObject({ action: 'memory', id: 'one', model: 'reader' });
            expect(JSON.parse(calls.at(-1).input).candidates).toBeTruthy();
            expect(requests.map(r => r.model)).toEqual(['qa/roleplay']);
            expect(prompt()).toContain('The blue tin was his first gift.');

            signedIn = false;
            await page.reload();
            await openChat(page);
            await openMemoryIcon(page);
            await panel.locator('[data-mw=settings]').click();
            await expect(panel.getByText(/A selected ChatGPT model is unavailable/)).toBeVisible();
            await expect(main).toHaveValue('chatgpt-plan:one:writer');
            const failure = await page.evaluate(async () => {
                const { requestMemoryCompletion } = await import('/scripts/chlolirium/memory-books/agents.js');
                return requestMemoryCompletion(SillyTavern.getContext().chatMetadata.chloMemory.profile,
                    [{ content: 'Summarize' }, { content: 'scene' }], 4096).catch(error => error.message);
            });
            expect(failure).toBe('Please reconnect.');
            expect(requests).toHaveLength(1);
            await main.selectOption('memory');
            await flash.selectOption('inherit');
            await save();
            expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory)).toMatchObject({ profile: 'memory', flashRoute: null });
        });

        test('ChatGPT plan stays optional and never forwards failed questions to the chat provider', async ({ page }) => {
            const account = { id: 'one', label: 'Reader', signedIn: true, enabled: true };
            const choice = { id: account.id, model: 'example' };
            const stale = JSON.parse(await readFile(path.join(dataRoot, 'default-user', 'settings.json'), 'utf8'));
            let signedIn = false;
            const calls = { finish: [], test: [], ask: [] };
            const question = 'What happened in messages 0 through 0?';
            await page.context().route(url + '/sign-in/**', route => route.fulfill({ contentType: 'text/html', body: 'Sign in' }));
            await page.route('**/api/chatgpt-plan/**', route => {
                const action = route.request().url().split('/').pop();
                const data = route.request().postDataJSON();
                calls[action]?.push(data);
                switch (action) {
                    case 'accounts':
                        return signedIn ? route.fulfill({ json: { accounts: [account] } }) : route.continue();
                    case 'start':
                        return route.fulfill({ json: { ticket: 'trial', url: url + '/sign-in/qa' } });
                    case 'finish':
                        signedIn = true;
                        return route.fulfill({ json: { accounts: [account], id: account.id, welcome: true } });
                    case 'models':
                        return route.fulfill({ json: { models: [{ id: 'example', name: 'Example' }] } });
                    case 'test':
                        return route.fulfill({ json: { connected: true } });
                    case 'ask':
                        if (calls.ask.length === 3) return route.fulfill({ status: 504, json: { message: 'ChatGPT stream interrupted.' } });
                        if (calls.ask.length > 1) return route.fulfill({ status: 429, json: {} });
                        return route.fulfill({ json: { text: JSON.stringify({ answer: '**Plan answer**' }), model: 'example-actual' } });
                    case 'logout':
                        return route.fulfill({ json: { confirmed: true, accounts: [{ ...account, enabled: false, signedIn: false }] } });
                    default:
                        throw new Error('Unexpected request ' + action);
                }
            });
            await openDamon(page);
            const panel = page.locator('#chlo-workspace, #chlo-damon, #damon-settings');
            const picker = panel.locator('[data-mw=assistant-model]');
            await expect(panel.locator('[data-damon=options]')).toHaveCount(0);
            await picker.click();
            await panel.getByText('Continue with ChatGPT').click();
            await page.getByText('Got it', { exact: true }).click();
            await panel.getByLabel('Assistant connection').selectOption('chatgpt-plan:one:example');
            await expect(panel.getByLabel('Reasoning effort')).toBeHidden();
            await panel.getByText('Test connection').click();
            await expect(panel.getByText('Connected. The model answered the test message.')).toBeVisible();
            expect(calls.finish).toEqual([{ ticket: 'trial' }]);
            expect(calls.test).toEqual([choice]);
            await panel.getByText('Use for all Damon conversations').click();
            await expect(picker).toHaveText('ChatGPT · Example');
            const input = panel.getByLabel('Ask Damon');
            await page.evaluate(async () => {
                const { power_user } = await import('/scripts/power-user.js');
                power_user.persona_description = 'The reader is an architect.';
            });
            await modelChooses(page, 'chapters');
            await input.fill(question);
            await panel.getByLabel('Send to assistant').click();
            await expect(panel.locator('.mw-answer strong')).toHaveText('Plan answer');
            expect(JSON.parse(calls.ask[0].input).passages).toMatchObject([{ file: 'Chapter 03.jsonl', index: 0, text: 'A new morning. What should we cook?' }]);
            expect(JSON.parse(calls.ask[0].input).profiles).toEqual(expect.arrayContaining([
                expect.objectContaining({ source: 'persona', description: 'The reader is an architect.' }),
                expect.objectContaining({ source: 'character' }),
            ]));
            const share = panel.getByLabel('Include character and persona descriptions');
            await openDamonSettings(page);
            await page.locator('#damon-settings [data-section=context]').click();
            await share.uncheck();
            await expect(share).toBeEnabled();
            await closeDamonSettings(page, device);
            await checkReceipt(page, 'ChatGPT · example-actual');
            // A tab opened before model selection may save stale global preferences.
            await page.evaluate(async stale => {
                const { getRequestHeaders } = await import('/script.js');
                const result = await fetch('/api/settings/save', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(stale) });
                if (!result.ok) throw new Error('Settings save failed');
            }, stale);
            await page.reload();
            await openChat(page);
            await openDamon(page);
            await expect(picker).toHaveText('ChatGPT · Example');
            await checkReceipt(page, 'ChatGPT · example-actual');
            await modelChooses(page, 'chapters');
            await input.fill(question);
            await panel.getByLabel('Send to assistant').click();
            await expect(page.getByText(/ChatGPT usage limit reached/)).toBeVisible();
            await expect(share).not.toBeChecked();
            expect(JSON.parse(calls.ask[1].input).profiles).toEqual([]);
            await expect(input).toHaveValue(question);
            expect(calls.ask).toMatchObject([choice, choice]);
            expect(calls.ask.map(row => JSON.parse(row.input).question)).toEqual([question, question]);
            await panel.getByLabel('Send to assistant').click();
            await expect(page.getByText(/ChatGPT stream interrupted/)).toBeVisible();
            await expect(input).toHaveValue(question);
            expect(requests).toHaveLength(0);
            await picker.click();
            await expect(panel.getByText('In use for all Damon conversations')).toBeDisabled();
            await panel.getByText('Sign out', { exact: true }).click();
            await expect(panel.getByText('Continue with ChatGPT')).toBeVisible();
            await panel.getByLabel('Assistant connection').selectOption('');
            await panel.getByText('Use for all Damon conversations').click();
            await expect(picker).toHaveText('Current chat connection');
            await checkReceipt(page, 'ChatGPT · example-actual');
            // Another tab opts back in. Stop before a stale tab can send to the previous route.
            const chooseInOtherTab = plan => page.evaluate(async plan => {
                const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
                const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
                const session = recallSession();
                await syncAssistant(session, 'load');
                await syncAssistant(session, 'choose', { plan });
            }, plan);
            await chooseInOtherTab({ ...choice, name: 'Example' });
            await modelChooses(page, 'chapters');
            await input.fill(question);
            await panel.getByLabel('Send to assistant').click();
            await expect(page.getByText(/Another tab changed the Assistant/)).toBeVisible();
            await expect(input).toHaveValue(question);
            await expect(picker).toHaveText('ChatGPT · Example');
            expect(requests).toHaveLength(0);
            await picker.click();
            await expect(panel.getByText('In use for all Damon conversations')).toBeDisabled();
            await chooseInOtherTab({ id: account.id, model: 'newer', name: 'Newer' });
            await panel.getByLabel('Assistant connection').selectOption('');
            await panel.getByText('Use for all Damon conversations').click();
            await expect(panel.locator('#mw-side')).toBeHidden();
            await expect(picker).toHaveText('ChatGPT · Newer');
            await expect(input).toHaveValue(question);
            await reply(page, 'Hello');
            expect(requests).toHaveLength(1);
            expect(calls.ask).toHaveLength(3);
        });

        test('chapter status verifies Qdrant after refresh and keeps unsaved links out of the index', async ({ page }) => {
            const panel = page.locator('#chlo-workspace');
            const side = panel.locator('#mw-details');
            const library = panel.locator('#mw-body');
            const chapters = [{ file: 'Chapter 02.jsonl', state: 'offline', total: 14 }];
            let runs = 0, release;
            const hold = new Promise(resolve => { release = resolve; });
            await page.route('**/api/recall/prepare', async route => {
                if (++runs === 2) await hold;
                await route.fulfill({ json: { ready: true, qdrant: runs === 2 } });
            });
            await page.route('**/api/recall/index-status', route => route.fulfill({ json: { chapters, qdrant: true } }));
            await openMemoryIcon(page);
            await panel.getByText('Library', { exact: true }).click();
            await library.getByText('Link chapters', { exact: true }).click();
            await expect(side.getByRole('button', { name: 'Refresh index' })).toHaveCount(0);
            await side.getByText('Automatic recall', { exact: true }).click();
            await side.getByLabel('Retrieve by').selectOption('meaning');
            await side.getByLabel('Use local Qdrant').check();
            await panel.getByRole('button', { name: 'Save settings', exact: true }).click();
            await expect(library).toContainText('Qdrant · 0 of 1 indexed');
            await expect(library).toContainText('Local search still works');
            const badge = library.locator('.mw-index-state');
            await expect(badge).toHaveText('Needs attention');
            await expect(library.locator('.mw-row').filter({ hasText: 'Current' }).locator('.mw-index-state')).toHaveCount(0);
            await library.getByText('Link chapters', { exact: true }).click();
            await expect(side.locator('.mw-index-state')).toHaveText('Needs attention');
            const other = side.getByRole('checkbox', { name: 'Alternate Timeline' });
            await other.check();
            const refresh = side.getByRole('button', { name: 'Refresh index' });
            await expect(refresh).toBeDisabled();
            await expect(panel.getByRole('button', { name: 'Refresh index' })).toHaveCount(1);
            await other.uncheck();
            expect(runs).toBe(1);
            chapters[0].state = 'incomplete';
            await refresh.click();
            await expect(side.locator('.mw-index-state')).toHaveText('Indexing…');
            await expect(side.locator('.mw-index-bar button')).toBeDisabled();
            chapters[0].state = 'indexed';
            release();
            await expect(side).toContainText('Qdrant · 1 of 1 indexed');
            await expect(side.locator('.mw-index-state')).toHaveText('Indexed');
            await expect(refresh).toBeEnabled();
            expect(await side.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
            await panel.getByLabel('Back to Memory').click();
            await expect(badge).toHaveText('Indexed');
            expect(runs).toBe(2);
            expect(requests).toHaveLength(0);
        });

        test('Memory docks independently and continues the selected reply in the next chapter', async ({ page }) => {
            await page.evaluate(() => {
                SillyTavern.getContext().chatMetadata.chloMemory = { threads: [{ id: 'legacy', text: 'Old plan', done: false }] };
            });
            await openMemoryIcon(page);
            const panel = page.locator('#chlo-workspace');
            await expect(panel.locator('[data-mw=assistant]')).toHaveCount(0);
            const picker = panel.locator('[data-mw=links]');
            await expect(picker.locator('.fa-chevron-down')).toBeVisible();
            await picker.getByText('Review links').click();
            const chapter = panel.getByRole('checkbox', { name: 'Chapter 02' });
            await expect(chapter).toBeVisible();
            const offset = await chapter.evaluate(input => {
                const row = input.closest('label').getBoundingClientRect();
                const box = input.getBoundingClientRect();
                return Math.abs((row.top + row.bottom - box.top - box.bottom) / 2);
            });
            expect(offset).toBeLessThan(2);
            await panel.getByLabel('Back to Memory').click();
            await openDamon(page);
            await openDamonSettings(page, 'context');
            await page.getByText('Set up linked chapters').click();
            await expect(chapter).toBeChecked();
            await expect(panel.getByRole('checkbox', { name: 'Alternate Timeline' })).not.toBeChecked();
            await panel.getByText('Save settings').click();
            await expect(panel.locator('#mw-side')).toBeHidden();
            await page.evaluate(async () => {
                const { oai_settings } = await import('/scripts/openai.js');
                oai_settings.chat_completion_source = 'openrouter';
                oai_settings.openrouter_model = 'qa/roleplay';
                (await import('/script.js')).setOnlineStatus('Connected');
            });
            await page.getByLabel('Ask Damon').fill('Do you remember the lingonberry cookies?');
            await page.getByLabel('Send to assistant').click();
            await expect(page.getByText('I remember our conversation.')).toBeVisible();
            expect(prompt()).toContain(line);
            expect(prompt()).not.toContain('formal ceremony');
            await page.getByLabel('Ask Damon').fill('Can you summarize chapter 2?');
            await page.getByLabel('Send to assistant').click();
            await expect(page.getByText('I remember our conversation.')).toHaveCount(2);
            expect(prompt()).toContain(opening);
            expect(prompt()).not.toContain('formal ceremony');
            await openMemoryIcon(page);
            await panel.getByText('Library', { exact: true }).click();
            await panel.getByText('Start next chapter').click();
            await expect(panel.getByLabel('New chat title')).toHaveValue('Chapter 04');
            if (viewport.width > 1000) {
                const box = await panel.boundingBox();
                const chat = await page.locator('#sheld').boundingBox();
                expect(chat.x).toBeGreaterThanOrEqual(box.x + box.width - 1);
            }
            await panel.getByText('Create & open chat').click();
            await expect.poll(() => page.evaluate(() => SillyTavern.getContext().chatId)).toBe('Chapter 04');
            expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory.threads)).toBeUndefined();
            expect(await page.evaluate(() => SillyTavern.getContext().chat.map(row => row.mes))).toEqual(['A new morning. What should we cook?']);
            expect(requests).toHaveLength(2);
            await reply(page, 'Do you remember the lingonberry cookies?');
            expect(prompt()).toContain(line);
            expect(prompt()).not.toContain('formal ceremony');
            await panel.locator('[data-mw=inspector]').click();
            await panel.locator('.mw-row:visible').filter({ hasText: 'Chapter 02' }).first().click();
            await expect(panel.locator('#mw-details')).toContainText(line);
            await panel.getByText('Open original').click();
            await expect(panel.locator('#mw-details')).toContainText(opening);
        });

        test('Memory opens its tools and uses flashbacks without a tracker or a chat overlay', async ({ page }) => {
            const panel = page.locator('#chlo-workspace');
            await openMemoryIcon(page);
            await expect(panel.locator('[data-mw=assistant]')).toHaveCount(0);
            await panel.getByText('Library', { exact: true }).click();
            await expectDrawerCard(panel.locator('nav[aria-label="Memory views"]'));
            await expect(panel.locator('nav[aria-label="Memory views"] button')).toHaveText(['Library', 'Story Memory', 'Flashbacks', 'Inspector']);
            await expect(panel.locator('nav [data-mw=recall]')).toHaveCount(0);
            await expectDrawerCard(panel.locator('#mw-body .mw-row:not([aria-pressed=true])').first());
            for (const [title, control] of [['Story Memory', '[name=book]'], ['Search history', '[name=query]']]) {
                await panel.getByRole('button', { name: title, exact: true }).click();
                const tool = panel.locator('#mw-tool dialog[open]:visible');
                await expect(tool).toBeVisible();
                await expect(tool.locator(control)).toBeVisible();
                await expect(page.locator('dialog:modal')).toHaveCount(0);
                await panel.locator('[data-mw=library]').click();
            }
            await panel.locator('[data-mw=recall]').click();
            const query = panel.locator('[data-page=recall] [name=query]');
            await query.fill('blue tin');
            await expect(panel.locator('[data-mw=library]')).toHaveAttribute('aria-pressed', 'true');
            await expect(panel.locator('[data-mw=recall]')).toHaveAttribute('aria-pressed', 'true');
            await query.press('Escape');
            await expect(panel.locator('[data-mw=recall]')).toBeFocused();
            await expect(panel.locator('[data-page=library]')).toBeVisible();
            await panel.locator('[data-mw=inspector]').click();
            await expect(panel.locator('[data-mw=recall]')).toBeHidden();
            await panel.locator('[data-mw=flashbacks]').click();
            const bounds = await panel.boundingBox();
            await expect(panel.locator('#mw-side')).toBeHidden();
            await expect(panel.locator('[data-page]:visible')).toHaveCount(1);
            await expect(panel.getByLabel('Flashback connection')).toHaveCount(0);
            await expect(panel.locator('#mw-details')).not.toContainText('Messages per summary');
            await panel.getByLabel('Recall relevant flashbacks').check();
            await panel.getByLabel('Flashback Lorebook').selectOption('Orchard');
            await panel.locator('[data-mw=library]').click();
            await panel.locator('[data-mw=recall]').click();
            await expect(query).toHaveValue('blue tin');
            await panel.locator('[data-mw=flashbacks]').click();
            await expect(panel.getByLabel('Flashback Lorebook')).toHaveValue('Orchard');
            expect((await panel.boundingBox()).width).toBe(bounds.width);
            await panel.getByRole('button', { name: 'Save settings', exact: true }).click();
            await expect(panel.locator('#mw-side')).toBeHidden();
            expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloRecall)).toBeUndefined();
            await panel.getByText('Memory settings', { exact: true }).click();
            await expect(panel.locator('#mw-details')).not.toContainText('Summary Lorebook');
            await panel.getByLabel('Memory model', { exact: true }).selectOption('memory');
            await panel.getByText('Chapter reminders').click();
            await panel.getByLabel('Chapter reminder in tokens').fill('1');
            await panel.getByRole('button', { name: 'Save settings', exact: true }).click();
            await expect(panel.locator('#mw-side')).toBeHidden();
            await panel.getByRole('button', { name: 'Close Memory', exact: true }).click();
            const reminder = page.locator('#chlo-chapter-notice');
            await expect(reminder).toBeVisible();
            await reminder.getByText('Start next chapter', { exact: false }).click();
            await expect(panel.getByLabel('New chat title')).toHaveValue('Chapter 04');
            await panel.getByLabel('Back to Memory').click();
            await panel.getByRole('button', { name: 'Close Memory', exact: true }).click();
            await reminder.getByText('Remind me later').click();
            await expect(reminder).toBeHidden();
            let flashbackModel;
            await page.route('**/api/backends/chat-completions/generate', async route => {
                if (!JSON.stringify(route.request().postDataJSON().messages).includes('Select up to two genuinely useful past memories')) return route.fallback();
                flashbackModel = route.request().postDataJSON().model;
                await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: '{"ids":["0"]}' } }] } });
            });
            await reply(page, 'What was in the blue tin?');
            expect(flashbackModel).toBe('qa/memory');
            expect(prompt().split('The blue tin was his first gift.')).toHaveLength(2);
            expect(prompt()).not.toContain('The piano was left behind.');
        });

        test('reviews imported flashback cues in place and passes indirect context to the selector', async ({ page }) => {
            const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
            const read = async () => JSON.parse(await readFile(file, 'utf8'));
            const local = await read();
            local.entries[0].chloFlashback = { era: 'Last winter', when: 'Original cue', paused: false };
            await writeFile(file, JSON.stringify(local));
            const when = 'A visitor arrives and the host hides an old gift in the pantry.';
            const imported = { entries: {
                0: { uid: 0, comment: 'Gift', content: 'Do not overwrite', chloFlashback: { when, era: 'Wrong year', paused: true } },
                1: { uid: 1, comment: 'A piano', chloFlashback: { when: 'A melody' } },
            } };
            await page.evaluate(() => {
                SillyTavern.getContext().chatMetadata.chloMemory = { configured: true, profile: 'memory', flashbacks: true, flashbook: 'Orchard' };
            });
            await openMemoryIcon(page);
            const panel = page.locator('#chlo-workspace');
            await panel.locator('[data-mw=flashbacks]').click();
            await panel.getByText('Recall settings', { exact: true }).click();
            const chooser = page.waitForEvent('filechooser');
            await panel.getByRole('button', { name: 'Import recall cues' }).click();
            await (await chooser).setFiles({ name: 'Other name.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(imported)) });
            await expect(panel.getByText('Current · Original cue', { exact: true })).toBeVisible();
            await expect(panel.getByText(when)).toBeVisible();
            expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            expect(await read()).toEqual(local);
            await panel.getByRole('checkbox', { name: 'A piano' }).uncheck();
            await panel.getByRole('button', { name: 'Apply cues (1)' }).click();
            await expect(panel.getByRole('button', { name: /Gift/ })).toBeVisible();
            local.entries[0].chloFlashback.when = when;
            expect(await read()).toEqual(local);
            await panel.getByRole('button', { name: 'Close Memory', exact: true }).click();
            const calls = [];
            await page.route('**/api/backends/chat-completions/generate', async route => {
                const { messages, model } = route.request().postDataJSON();
                if (model !== 'qa/memory') return route.fallback();
                calls.push({ instructions: messages[0].content, ...JSON.parse(messages[1].content) });
                const ids = calls.length === 2 ? ['0'] : [];
                await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify({ ids }) } }] } });
            });
            const visitor = 'He called to say he was on the way.';
            const action = 'I slipped the parcel behind the flour and closed the cupboard.';
            await reply(page, visitor);
            expect(prompt()).not.toContain('Flashbacks are optional background');
            await reply(page, action);
            expect(calls).toHaveLength(2);
            expect(calls[1].instructions).toContain('Situational association');
            expect(calls[1].turns.map(turn => turn.text)).toEqual([visitor, 'I remember our conversation.', action]);
            expect(calls[1].candidates[0]).toMatchObject({ when, era: 'Last winter' });
            expect(calls[1].candidates[0]).not.toHaveProperty('text');
            expect(prompt()).toContain('Last winter');
            expect(prompt()).toContain('stay unspoken');
            expect(prompt()).toContain('The blue tin was his first gift.');
            expect(prompt()).not.toContain(when);
        });

        test('reviews linked flashbacks before saving and keeps the selected memory out of the next turn', async ({ page }) => {
            const panel = page.locator('#chlo-workspace');
            let side = panel.locator('#mw-side');
            const read = async () => JSON.parse(await readFile(path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json'), 'utf8')).entries;
            const candidates = [];
            const drafts = [];
            await page.route('**/api/backends/chat-completions/generate', async route => {
                const { messages, model } = route.request().postDataJSON();
                const system = messages[0].content;
                let output;
                if (system.includes('Suggest one flashback')) {
                    const { passages } = JSON.parse(messages[1].content);
                    drafts.push({ model, passages });
                    output = { title: 'The cookies', source: passages.find(p => p.text.includes(line))?.number,
                        era: 'Winter', when: 'When asked about the dare', memory: 'The cookies were a dare.' };
                } else if (system.includes('genuinely useful past memory')) {
                    candidates.push(JSON.parse(messages[1].content).candidates);
                    output = { ids: ['2', '0'] };
                } else return route.fallback();
                await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] } });
            });
            await openMemoryIcon(page);
            await panel.getByText('Memory settings', { exact: true }).click();
            await side.getByLabel('Memory model', { exact: true }).selectOption('memory');
            await side.getByText('Linked chapters', { exact: true }).click();
            await expect(side.getByLabel('Chapter 02')).toBeChecked();
            await side.getByLabel('Retrieve by').selectOption('off');
            await side.getByText('Save settings', { exact: true }).click();
            await expect(side).toBeHidden();
            await panel.getByText('Library', { exact: true }).click();
            side = panel.locator('[data-page=flashbacks]');
            const open = panel.locator('[data-mw=flashbacks]');
            await open.click();
            await side.getByLabel('Recall relevant flashbacks').check();
            await side.getByLabel('Flashback Lorebook').selectOption('Orchard');
            await side.getByText('Recall settings', { exact: true }).click();
            await side.getByLabel('Max per reply').fill('1');
            await side.getByLabel('Cooldown').fill('2');
            await side.getByText('Recall settings', { exact: true }).click();
            await side.getByRole('button', { name: 'Gift' }).click();
            await side.getByLabel('When to recall').fill('When someone asks about the first gift');
            await side.getByRole('button', { name: 'Save flashback' }).click();
            await side.getByRole('button', { name: 'New flashback' }).click();
            await side.getByLabel('Title', { exact: true }).fill('Unsaved entry');
            await side.getByRole('button', { name: 'Back to list' }).click();
            expect((await read())[0]).toMatchObject({ key: ['blue tin'], chloFlashback: { when: 'When someone asks about the first gift' } });
            await side.getByRole('button', { name: 'Suggest from chapter' }).click();
            await expect(side.getByLabel('Linked chapter').locator('option')).toHaveCount(1);
            await side.getByLabel('Focus (optional)').fill('lingonberry cookies');
            await side.getByRole('button', { name: 'Suggest flashback' }).click();
            await expect(side.getByText('Review flashback', { exact: true })).toBeVisible();
            expect(drafts[0].model).toBe('qa/memory');
            expect(JSON.stringify(drafts)).not.toMatch(/unused alternate swipe|formal ceremony|secret shop/);
            expect((await read())[2]).toBeUndefined();
            await expect(side).toContainText(line);
            await side.getByLabel('Memory', { exact: true }).fill('The cookie dare started at dawn.');
            await side.getByRole('button', { name: 'Save flashback' }).click();
            await expect(side.getByRole('button', { name: /The cookies/ })).toBeVisible();
            expect((await read())[2]).toMatchObject({ key: [], constant: false, vectorized: false, disable: false,
                content: 'The cookie dare started at dawn.', chloFlashback: { source: { file: 'Chapter 02.jsonl' } } });
            expect(await side.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            await side.getByText('Save settings', { exact: true }).click();
            await expect(side).toBeHidden();
            await panel.getByRole('button', { name: 'Close Memory', exact: true }).click();
            await reply(page, 'What was the dare?');
            expect(prompt()).toContain('The cookie dare started at dawn.');
            expect(prompt()).not.toContain('The blue tin was his first gift.');
            await reply(page, 'What was the first gift?');
            expect(candidates[1].map(row => row.id)).not.toContain('2');
            expect(prompt()).not.toContain('The cookie dare started at dawn.');
            expect(prompt()).toContain('The blue tin was his first gift.');
            await openMemoryIcon(page);
            await panel.getByText('Library', { exact: true }).click();
            await open.click();
            await side.getByText('Recently recalled').click();
            await expect(side.getByText('1 turn ago', { exact: true })).toBeVisible();
        });

        test('shared moments select from linked chapters, abstain and share a request with flashbacks', async ({ page }) => {
            test.setTimeout(145_000);
            const panel = page.locator('#chlo-workspace');
            const side = panel.locator('#mw-side');
            const calls = [];
            await page.route('**/api/backends/chat-completions/generate', async route => {
                const { messages, model } = route.request().postDataJSON();
                if (model !== 'qa/memory') return route.fallback();
                const data = JSON.parse(messages[1].content);
                calls.push({ instructions: messages[0].content, ...data });
                if (calls.length === 5) return route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'unusable' } }] } });
                const ids = calls.length === 2 ? ['m999', '0', 'm0', 'm0', '1'] : calls.length === 4 ? ['m2', 'm1'] : [];
                await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify({ ids }) } }] } });
            });
            await openMemoryIcon(page);
            await panel.locator('[data-mw=settings]').click();
            const check = side.getByLabel('Recall shared moments', { exact: true });
            await expect(check).not.toBeChecked();
            await side.getByLabel('Retrieve by').selectOption('off');
            await expect(check).toBeDisabled();
            await side.getByLabel('Retrieve by').selectOption('words');
            await side.getByLabel('Memory model', { exact: true }).selectOption('memory');
            await check.check();
            expect(await side.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
            await side.getByText('Save settings', { exact: true }).click();
            await expect(side).toBeHidden();
            await panel.locator('[data-mw=close]').click();

            // Only a single matching word, below the ordinary keyword threshold.
            await reply(page, 'The shelf of cookies was empty.');
            expect(calls).toHaveLength(1);
            expect(calls[0].moments).toHaveLength(1);
            expect(calls[0].moments[0]).toMatchObject({ id: 'm0', chapter: 'Chapter 02', excerpt: expect.stringContaining(line) });
            expect(calls[0].candidates).toEqual([]);
            expect(calls[0].instructions).toContain('Normally choose none');
            expect(JSON.stringify(calls[0])).not.toMatch(/formal ceremony|secret shop|unused alternate/);
            expect(prompt()).not.toContain('Recall: quoted passages');

            await openMemoryIcon(page);
            await panel.locator('[data-mw=flashbacks]').click();
            const flash = panel.locator('[data-page=flashbacks]');
            await flash.getByLabel('Recall relevant flashbacks').check();
            await flash.getByLabel('Flashback Lorebook').selectOption('Orchard');
            await flash.getByText('Recall settings', { exact: true }).click();
            await flash.getByLabel('Max per reply').fill('1');
            await flash.getByRole('button', { name: 'Save settings' }).click();
            await expect(panel.locator('[data-page=library]')).toBeVisible();
            await panel.locator('[data-mw=close]').click();
            await reply(page, 'I reach for the blue tin and grin.');
            expect(calls).toHaveLength(2);
            expect(calls[1].moments).toHaveLength(1);
            expect(calls[1].candidates).toHaveLength(2);
            expect(calls[1].candidates[0]).not.toHaveProperty('text');
            expect(prompt()).toContain('The blue tin was his first gift.');
            expect(prompt()).not.toContain('The piano was left behind.');
            expect(prompt().split(line)).toHaveLength(2);
            expect(prompt()).toContain('small gesture');
            expect(prompt()).not.toContain('formal ceremony');
            await openMemoryIcon(page);
            await panel.locator('[data-mw=inspector]').click();
            await expect(panel.locator('[data-page=inspector]')).toContainText('Shared moment');
            await panel.locator('[data-mw=close]').click();
            await reply(page, 'I arrange the lingonberry cookies on a plate.');
            expect(calls).toHaveLength(3);
            expect(calls[2].moments).toBeUndefined();
            expect(prompt()).not.toContain(line);
            expect(requests).toHaveLength(3);

            // Simulate an embedding provider finding matches without shared words.
            const matches = Array.from({ length: 8 }, (_, index) => ({
                file: 'Chapter 02.jsonl', index, name: 'Reader', role: 'user', hash: 'past' + index,
                reason: 'Semantic match', text: 'I always leave the last berry for you. Passage ' + index,
            }));
            await page.route('**/api/recall/search', route => route.fulfill({ json: { results: matches } }));
            await reply(page, 'We split dessert in two.');
            expect(calls[3].moments).toHaveLength(6);
            expect(prompt()).toContain(matches[2].text);
            expect(prompt()).not.toContain(matches[1].text);
            await reply(page, 'I hold out my fork.');
            expect(calls).toHaveLength(5);
            expect(prompt()).not.toContain('last berry');
            expect(requests).toHaveLength(5);
        });

        test('searches original passages, attaches once, and automatically recalls only linked chapters', async ({ page }) => {
            test.setTimeout(150_000);
            const panel = await recall(page);
            await expect(panel.locator('[name=automatic], [data-role=linked]')).toHaveCount(0);
            const box = await panel.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
            expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
            await panel.getByLabel('What do you remember?').fill('lingonberry cookies');
            await panel.getByRole('button', { name: 'Search', exact: true }).click();
            const results = panel.getByRole('list', { name: 'Search results' });
            await expect(results.getByRole('listitem')).toHaveCount(2);
            const hit = results.getByRole('listitem').filter({ hasText: 'Chapter 02' });
            await expect(hit).toContainText(line);
            await expect(hit).not.toContainText(opening);
            await hit.getByRole('button', { name: 'View full message' }).click();
            await expect(hit).toContainText(opening);
            await hit.getByRole('button', { name: 'Use full message' }).click();
            await expect(panel).toBeHidden();

            await reply(page, '', true);
            expect(requests).toHaveLength(0);
            await reply(page, 'What happened on the previous morning?');
            expect(prompt()).toContain('Recall: quoted passages');
            expect(prompt()).toContain(line);
            expect(prompt()).toContain(opening);
            expect(prompt()).not.toContain('formal ceremony');
            await reply(page, 'What about the lingonberry cookies?');
            expect(prompt()).not.toContain('Recall: quoted passages');
            expect(prompt()).not.toContain(line);

            // Legacy notes must survive a settings save without being sent to the model.
            const oldNote = 'Buy lingonberry cookies for the winter fair';
            await page.evaluate(text => {
                SillyTavern.getContext().chatMetadata.chloMemory = { threads: [{ id: 'legacy', text, done: false }] };
            }, oldNote);
            const workspace = await ensureMemoryOpen(page);
            await workspace.locator('[data-mw=settings]').click();
            const settings = workspace.locator('#mw-side');
            await settings.getByText('Linked chapters', { exact: true }).click();
            await settings.getByRole('checkbox', { name: 'Chapter 02' }).check();
            await expect(settings.getByRole('checkbox', { name: 'Another Character', exact: true })).toHaveCount(0);
            await settings.getByLabel('Retrieve by').selectOption('words');
            await settings.getByRole('button', { name: 'Save settings', exact: true }).click();
            await expect(settings).toBeHidden();
            await expect(workspace.locator('#mw-status')).toHaveText('Settings saved');
            await page.reload();
            await openChat(page);
            expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory.threads[0].text)).toBe(oldNote);
            await reply(page, 'Do you remember the lingonberry cookies?');
            expect(prompt()).not.toContain(oldNote);
            expect(prompt()).toContain('Recall: quoted passages');
            expect(prompt()).toContain(line);
            expect(prompt()).not.toContain(opening);
            expect(prompt()).not.toContain('formal ceremony');

            const linked = await recall(page);
            await linked.getByLabel('Search in').selectOption('linked');
            await linked.getByLabel('What do you remember?').fill('lingonberry cookies');
            await linked.getByRole('button', { name: 'Search', exact: true }).click();
            await expect(linked.getByRole('list', { name: 'Search results' }).getByRole('listitem')).toHaveCount(1);
            await linked.getByRole('button', { name: 'Use in next reply' }).click();
            await openChat(page, 'Alternate Timeline');
            await reply(page, 'Do you remember the lingonberry cookies?');
            expect(prompt()).not.toContain('Recall: quoted passages');
            expect(prompt()).not.toContain(line);
        });
    });
}

test('Memory and Damon align cards with tabs on short and scrolling pages', async ({ page }) => {
    test.setTimeout(140_000);
    await page.setViewportSize({ width: 1920, height: 950 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => document.documentElement.style.setProperty('--sheldWidth', '50dvw', 'important'));
    const memory = page.locator('#chlo-workspace');
    const damon = page.locator('#damon-settings');
    async function checkEdges(panel, selector) {
        const card = panel.locator(selector).first();
        await expect(card).toBeVisible();
        const tabs = await panel.locator('.mw-pane > nav').boundingBox();
        const box = await card.boundingBox();
        expect(Math.abs(box.x - tabs.x)).toBeLessThan(1);
        expect(Math.abs(box.x + box.width - tabs.x - tabs.width)).toBeLessThan(1);
    }
    await openMemoryIcon(page);
    await memory.locator('[data-mw=flashbacks]').click();
    const card = '[data-page=flashbacks] .mw-card';
    await checkEdges(memory, card);
    await page.setViewportSize({ width: 390, height: 700 });
    await memory.getByText('Recall settings', { exact: true }).click();
    await expect(memory.getByRole('button', { name: 'Save settings', exact: true })).toBeInViewport({ ratio: 1 });
    await checkEdges(memory, card);
    await memory.locator('[data-mw=story]').click();
    await checkEdges(memory, '.chlo-memory-scroll [data-role=destination]');
    await memory.locator('[data-mw=library]').click();
    await memory.locator('[data-mw=recall]').click();
    const search = memory.getByRole('dialog', { name: 'Search history' });
    await search.getByLabel('Search in').selectOption('linked');
    await search.getByLabel('Match by').selectOption('meaning');
    for (const width of [1920, 1440, 390, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await checkEdges(memory, '.chlo-recall-scroll [data-role=search]');
        const [library, story, flashbacks, inspector] = await memory.locator('.mw-pane > nav button')
            .evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().toJSON()));
        expect(Math.abs(library.left - flashbacks.left)).toBeLessThan(1);
        expect(Math.abs(story.right - inspector.right)).toBeLessThan(1);
        expect(Math.abs(library.width - story.width)).toBeLessThan(1);
        expect(Math.abs(flashbacks.width - inspector.width)).toBeLessThan(1);
        expect(Math.abs(flashbacks.width - library.width)).toBeLessThan(1);
        expect(Math.abs(flashbacks.height - library.height)).toBeLessThan(1);
        expect(story.top).toBe(library.top);
        expect(inspector.top).toBe(flashbacks.top);
        expect(flashbacks.top).toBeGreaterThanOrEqual(library.bottom);
        const [scope, match] = await search.locator('select').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().toJSON()));
        expect(Math.abs(scope.width - match.width)).toBeLessThan(1);
        expect(scope.height).toBe(match.height);
        expect(scope.top === match.top || scope.left === match.left).toBe(true);
        expect(await search.locator('.chlo-recall-scroll').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await memory.locator('[data-mw=recall]').click();
    await expect(search).toBeHidden();
    await expect(memory.locator('[data-page=library]')).toBeVisible();
    await memory.locator('[data-mw=close]').click();

    await page.setViewportSize({ width: 1920, height: 950 });
    await page.locator('#rn-left-rail [data-rn-key="damon"]').click();
    await checkEdges(damon, '[data-settings=general] .mw-card');
    const tabs = damon.locator('[data-section]');
    await expect(tabs).toHaveCount(8);
    const top = await damon.locator('[data-section=connections]').boundingBox();
    const tools = damon.locator('[data-section=tools]');
    const bottom = await tools.boundingBox();
    expect(bottom.x).toBe(top.x);
    expect(bottom.width).toBe(top.width);
    await tools.click();
    await checkEdges(damon, '[data-settings=tools] .mw-card');
    await damon.getByLabel('Tool for next question').selectOption('books');
    await damon.locator('[data-section=appearance]').click();
    await page.setViewportSize({ width: 390, height: 700 });
    await checkEdges(damon, '[data-settings=appearance] .mw-card');
    await tools.click();
    await expect(damon.getByLabel('Tool for next question')).toHaveValue('books');
    await damon.getByLabel('Tool for next question').selectOption('');
    await expect(damon.getByRole('button', { name: 'Investigate memory', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Ask Damon')).toHaveValue('');
    expect(requests).toHaveLength(0);
});

test('Memory and Damon keep the standard drawer width and slide without moving chat', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 950 });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
        document.documentElement.style.setProperty('--sheldWidth', '50dvw', 'important');
        document.body.classList.remove('reduced-motion');
        document.body.style.setProperty('--animation-duration', '160ms');
        document.addEventListener('transitionrun', event => {
            if (event.propertyName === 'transform' && event.target.matches('#chlo-workspace, #damon-settings')) {
                event.target.dataset.slide = event.target.hidden ? 'out' : 'in';
            }
        });
    });
    const chat = page.locator('#sheld');
    const before = await chat.boundingBox();
    const lore = page.locator('#WorldInfo');
    await page.locator('#rn-left-rail [data-rn-key="worldinfo"]').click();
    await expect(lore).toBeVisible();
    await lore.evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished)));
    const loreBounds = await lore.boundingBox();
    expect(loreBounds.width).toBe(720);
    const bounds = { ...loreBounds, width: before.x - loreBounds.x };
    const font = await lore.locator('.chlo-lore-tabs button').first().evaluate(el => getComputedStyle(el).fontSize);
    await page.locator('#chlo-close-lorebooks').click();
    await expect(lore).toBeHidden();

    for (const [key, selector, close] of [['memory', '#chlo-workspace', '[data-mw=close]'], ['damon', '#damon-settings', '[data-damon=close]']]) {
        const drawer = page.locator(selector);
        await page.locator('#rn-left-rail [data-rn-key="' + key + '"]').click();
        await expect(drawer).toHaveAttribute('data-slide', 'in');
        await expect.poll(() => drawer.boundingBox()).toEqual(bounds);
        expect(await chat.boundingBox()).toEqual(before);
        await expect(drawer.locator('.mw-pane > nav button').first()).toHaveCSS('font-size', font);
        await drawer.locator(close).click();
        await expect(drawer).toHaveAttribute('data-slide', 'out');
        await expect(drawer).toBeHidden();
        expect(await chat.boundingBox()).toEqual(before);
    }
    const memory = page.locator('#chlo-workspace');
    await openMemoryIcon(page);
    await memory.locator('[data-mw=links]').click();
    await expect(memory.getByLabel('Back to Memory')).toBeVisible();
    // Reopen before the old details have finished sliding away.
    await memory.evaluate(el => {
        el.addEventListener('transitionrun', event => {
            if (event.target === el && el.hidden) document.querySelector('#chlo-memory-button > button').click();
        }, { once: true });
        document.querySelector('#chlo-memory-button > button').click();
    });
    await expect(memory.locator('#mw-body .mw-row').first()).toBeVisible();
    await expect(memory.locator('#mw-side')).toBeHidden();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(memory).toHaveCSS('transition-duration', '0s');
});

async function openDamonSettings(page, section = 'general') {
    const drawer = page.locator('#damon-settings');
    if (await page.locator('#damon-settings[hidden]').count()) await expect(drawer).toBeHidden();
    if (!await drawer.isVisible()) {
        await openTool(page, 'damon');
    }
    const tab = drawer.locator('[data-section=' + section + ']');
    await expect(tab).toBeVisible();
    if (await tab.getAttribute('aria-pressed') !== 'true') await tab.click();
    return drawer;
}

async function statistics(page) {
    return (await openDamonSettings(page, 'statistics')).locator('#damon-statistics');
}

async function checkReceipt(page, text) {
    await expect(await statistics(page)).toContainText(text);
    await closeDamonSettings(page, page.viewportSize().width < 700 ? 'phone' : 'desktop');
}

async function closeDamonSettings(page, device) {
    await page.getByLabel('Close assistant settings').click();
    await expect(page.locator('#damon-settings')).toBeHidden();
    // The phone returns to the sidebar when a section closes.
    const close = page.locator('#cm-sidebar:not([inert])').getByRole('button', { name: 'Close menu' });
    if (device === 'phone' && await close.isVisible()) await close.click();
}

async function restoreDamon(page, host) {
    if (await page.locator('#chlo-toolbar-mobile-slot #chlo-damon').count()) {
        await page.locator('#chlo-mobile .cm-brand').click();
    }
    await host.getByLabel('Restore assistant').click();
}

async function openDamon(page, history = true) {
    const host = page.locator('#chlo-damon');
    if (!await host.isVisible()) {
        await openTool(page, 'damon');
        await page.locator('[data-damon=toggle]').click();
    }
    await expect(host).toBeVisible();
    if (history && !await host.locator('#damon-log').isVisible()) await host.locator('[data-damon=history]').click();
    return host;
}

for (const width of [1440, 390]) {
    test('Damon portraits and independent tints persist at ' + width, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: 860 });
        const host = await openDamon(page);
        await expect(host.locator('.tasks, [data-task], [data-damon=options], #damon-review')).toHaveCount(0);
        await expect(host.locator('#damon-log')).toBeEmpty();
        const header = host.locator('.widget-head');
        const [left, center, right] = await header.evaluate(el =>
            [...el.children].slice(0, 3).map(c => c.getBoundingClientRect()).map(r => r.x + r.width / 2));
        expect(Math.abs(center - (left + right) / 2)).toBeLessThan(1);
        await host.getByLabel('Ask Damon').fill('Which chapter are we in?');
        await host.getByLabel('Send to assistant').click();
        const me = host.locator('.from-user');
        const reply = host.locator('.from-assistant');
        const face = row => row.evaluate(el => getComputedStyle(el, '::before').backgroundImage);
        await expect(reply).toBeVisible();
        expect(await face(me)).toContain('rose.webp');
        expect(await face(reply)).toContain('film.webp');
        const drawer = await openDamonSettings(page, 'appearance');
        const choices = drawer.locator('.portrait-row button');
        await expect(choices).toHaveText(['Mint', 'Olive', 'Gold', 'Rose']);
        const effects = () => host.evaluate(el => ['--film', '--blur', '--frost'].map(k => el.style.getPropertyValue(k)));
        const before = await effects();
        for (const [tint, accent] of Object.entries({ Rosewood: '#cf948d', Celadon: '#a6cec1', Olive: '#adb28a', Glimmer: '#c1a9a9' })) {
            await drawer.locator('.choices').getByText(tint).click();
            await expect(drawer.locator('[name=pearl]')).toHaveValue(accent);
            expect(await effects()).toEqual(before);
        }
        for (const choice of await choices.all()) {
            await choice.click();
            await expect(choice).toHaveAttribute('aria-pressed', 'true');
            expect(await face(me)).toContain(await choice.getAttribute('data-user') + '.webp');
            await choice.evaluate(async el => {
                const image = new Image();
                image.src = getComputedStyle(el, '::before').backgroundImage.slice(5, -2);
                await image.decode();
            });
        }
        await drawer.locator('[data-user=mint]').click();
        expect(await choices.evaluateAll(items => new Set(items.map(item => item.offsetTop)).size)).toBe(1);
        await drawer.getByLabel('Show my portrait').uncheck();
        expect(await face(me)).toBe('none');
        await drawer.getByLabel('Show my portrait').check();
        for (const role of ['user', 'assistant']) {
            const picker = page.waitForEvent('filechooser');
            await drawer.locator('[data-upload=' + role + ']').click();
            await (await picker).setFiles(path.join(root, 'default/content/default_Seraphina.png'));
            await expect.poll(() => face(role === 'user' ? me : reply)).toContain('blob:');
        }
        await drawer.locator('[data-user=mint]').click();
        await expect(host.locator('.gallery img')).toHaveCount(0);
        await drawer.getByLabel('Close assistant settings').click();
        await page.reload();
        await openChat(page);
        await openDamon(page);
        await expect.poll(() => face(me)).toContain('mint.webp');
        await expect.poll(() => face(reply)).toContain('blob:');
        expect(await host.evaluate(el => el.style.getPropertyValue('--pearl'))).toBe('#c1a9a9');
        await openDamonSettings(page, 'appearance');
        await drawer.locator('[data-user=custom]').click();
        await expect.poll(() => face(me)).toContain('blob:');
        await drawer.locator('[data-remove=assistant]').click();
        await expect.poll(() => face(reply)).toContain('film.webp');
        expect(requests).toHaveLength(0);
    });

    test('Damon counts unread reminders per chapter across reloads at ' + width, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: 860 });
        const host = await openDamon(page, false);
        const inbox = host.locator('#damon-inbox');
        const cards = host.locator('#damon-suggestion .damon-message');
        await page.evaluate(async () => {
            const ctx = SillyTavern.getContext();
            ctx.chatMetadata.chloMemory = { flashbook: 'Orchard', threshold: 1 };
            ctx.chat.push({ name: 'Writer', is_user: true, mes: 'I flashed back to the day we met. ' + 'We went picking apples. '.repeat(15) });
            await (await import('/script.js')).saveChatConditional();
            await ctx.eventSource.emit(ctx.eventTypes.GENERATION_ENDED);
        });
        await expect(inbox).toHaveAccessibleName('2 unread reminders');
        await expect(inbox).toBeInViewport({ ratio: 1 });
        await expect(host.getByLabel('Send to assistant')).toBeInViewport({ ratio: 1 });
        await expect(cards).toHaveCount(2);
        await expect(cards.last().getByText('Dismiss')).toBeInViewport();
        await host.getByLabel('Minimize assistant').click();
        await expect(host.locator('.mini .damon-mark')).toBeHidden();
        await expect(host.locator('.mini .mail')).toHaveText('2');
        await page.reload();
        await openChat(page);
        await expect(host.locator('.mini .mail')).toHaveText('2');
        await restoreDamon(page, host);
        await expect(inbox).toBeHidden();
        await expect(cards).toHaveCount(2);
        await expect(cards.first()).toBeFocused();
        await page.reload();
        await openChat(page);
        await expect(cards).toHaveCount(2);
        await expect(inbox).toBeHidden();
        await cards.first().getByText('Dismiss').click();
        await expect(cards).toHaveCount(1);
        await openChat(page, 'Alternate Timeline');
        await expect(cards).toHaveCount(0);
        await openChat(page);
        // The chapter token count is rebuilt asynchronously on each switch.
        await expect(cards).toHaveCount(1, { timeout: 15000 });
        await expect(inbox).toBeHidden();
        expect(requests).toHaveLength(0);
    });

    test('Damon slides the gallery away for long conversations at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 860 });
        const { ask, panel } = await agentFixture(page, () => ({}));
        await ask('Compare the following chapter notes. ' + 'An afternoon at the orchard. '.repeat(60));
        const log = panel.locator('#damon-log');
        const input = panel.getByLabel('Ask Damon');
        const gallery = panel.locator('#damon-gallery');
        const toggle = panel.locator('[data-damon=gallery]');
        const ribbon = page.locator('#damon-settings [name=ribbon]');
        const waitForSlide = () => panel.evaluate(el => Promise.all(el.getAnimations({ subtree: true })
            .filter(animation => animation instanceof window.CSSTransition).map(animation => animation.finished)));
        await waitForSlide();
        const fullHeight = await log.evaluate(el => el.clientHeight);
        await input.fill('My unfinished question');
        await log.evaluate(el => { el.scrollTop = 90; });
        await toggle.click();
        await waitForSlide();
        await expect(gallery).toBeHidden();
        await expect(toggle).toHaveAccessibleName('Show gallery');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(ribbon).not.toBeChecked();
        expect(await log.evaluate(el => el.clientHeight)).toBeGreaterThan(fullHeight + 100);
        expect(await log.evaluate(el => el.scrollTop)).toBe(90);
        await expect(panel.getByLabel('Send to assistant')).toBeInViewport({ ratio: 1 });
        await expect(panel.getByLabel('Minimize assistant')).toBeInViewport({ ratio: 1 });

        await log.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await toggle.press('Enter');
        await waitForSlide();
        await expect(panel.locator('.poem')).toBeVisible();
        await expect(toggle).toHaveAccessibleName('Hide gallery');
        await expect(ribbon).toBeChecked();
        expect(await log.evaluate(el => el.clientHeight)).toBe(fullHeight);
        expect(await log.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1);

        await page.emulateMedia({ reducedMotion: 'reduce' });
        await panel.locator('[data-damon=history]').click();
        await toggle.click();
        await expect(log).toBeVisible();
        await expect(gallery).toBeHidden();
        await expect(input).toHaveValue('My unfinished question');
        await expect(log.locator('.mw-me')).toHaveCount(1);
        await panel.locator('[data-damon=history]').click();
        await expect(gallery).toBeVisible();
        await panel.locator('[data-damon=history]').click();
        await expect(gallery).toBeHidden();
    });

    test('Damon gallery stays independent, customizable and on screen at ' + width, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: 860 });

        const host = await openDamon(page, false);
        await expect(host.getByLabel('Ask Damon')).toBeVisible();
        const conversation = host.locator('[data-damon=history]');
        await expect(host.locator('.gallery .frame:visible')).toHaveCount(4);
        await conversation.click();
        await expect(host.locator('#damon-log')).toBeVisible();
        await expect(host.locator('.gallery .frame:visible')).toHaveCount(4);
        await expect(host.locator('.poem')).toBeVisible();
        await host.getByLabel('Ask Damon').fill('My unfinished question');
        await conversation.click();
        await expect(host.locator('#damon-log')).toBeHidden();
        await expect(host.getByLabel('Ask Damon')).toHaveValue('My unfinished question');
        await host.getByLabel('Ask Damon').fill('');
        await expect(page.locator('#chlo-workspace')).toBeHidden();

        await openDamonSettings(page);
        const drawer = page.locator('#damon-settings');
        await drawer.getByLabel('Assistant name').fill('Raven');
        await drawer.locator('[data-section=tools]').click();
        await drawer.getByText('Routines', { exact: true }).click();
        await expectDrawerCard(drawer.locator('nav[aria-label="Assistant sections"]'));
        await expectDrawerCard(drawer.locator('#damon-routine-list > details').first());
        await drawer.getByText('New routine', { exact: true }).click();
        await drawer.getByLabel('Routine name').fill('Nightly');
        await drawer.getByLabel('Steps · one per line').fill('Check continuity.\nWhich scenes need summaries?');
        await drawer.getByText('Save routine', { exact: true }).click();
        await drawer.getByText('Nightly', { exact: true }).click();
        await expect(drawer.getByText('2. Which scenes need summaries?')).toBeVisible();
        await drawer.getByText('Appearance', { exact: true }).click();
        await drawer.getByText('Celadon', { exact: true }).click();
        await drawer.getByLabel('Layout').selectOption('banner');
        const picker = page.waitForEvent('filechooser');
        await drawer.getByLabel('Replace first image').click();
        await (await picker).setFiles({
            name: 'portrait.gif', mimeType: 'image/gif', buffer: Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'),
        });
        await expect(host.locator('.frame img')).toHaveCount(1);
        await expect(drawer.locator('[data-damon=toggle]')).toHaveText(width > 1000 ? 'Hide widget' : 'Open widget');
        await drawer.getByLabel('Close assistant settings').click();
        if (width <= 1000) await page.locator('#cm-sidebar').getByRole('button', { name: 'Close menu' }).click();
        await expect(host.locator('.frame:visible')).toHaveCount(1);
        await host.getByLabel('Minimize assistant').click();
        await page.reload();
        await openChat(page);
        await restoreDamon(page, host);
        await expect(host.getByLabel('Ask Damon')).toHaveAttribute('placeholder', 'Ask Raven…');
        await expect(host.locator('.frame img')).toHaveCount(1);
        await host.locator('[data-action=move]').press('Shift+ArrowRight');
        const rect = await host.boundingBox();
        expect(rect.x + rect.width).toBeLessThanOrEqual(width);
        await host.locator('[data-damon=history]').click();
        await openDamonSettings(page);

        await drawer.locator('[data-section=context]').click();
        await expect(drawer.getByLabel('Assistant Lorebook')).toBeVisible();
        expect(requests).toHaveLength(0);
    });
}

test('Damon reviews a combined cleanup, checks references and drafts with the real summary writer', async ({ page }) => {
    const worlds = path.join(dataRoot, 'default-user', 'worlds');
    const archive = path.join(worlds, 'Orchard.json');
    const main = path.join(worlds, 'Main.json');
    const data = file => readFile(file, 'utf8').then(JSON.parse);
    const entries = (await data(archive)).entries;
    entries[0].chloMemory = { tier: 0 };
    entries[4] = { uid: 4, comment: 'Earlier arc', stmemorybooks: true, stmbSummary: true, content: 'Old draft' };
    await writeFile(archive, JSON.stringify({ entries }));
    await writeFile(main, JSON.stringify({ entries: {
        0: { uid: 0, comment: '[CHAPTER 001] Arrival', content: 'They arrived.', chloMemory: { tier: 2 }, disable: true },
        1: { uid: 1, comment: '[CHAPTER 002] Return', content: 'They returned.', chloMemory: { tier: 2 }, key: ['return'] },
        2: { uid: 2, comment: 'Unrelated', content: 'Keep me.' },
    } }));
    await page.evaluate(async () => {
        const { chat_metadata, saveChatConditional, characters, this_chid } = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/roleplay';
        await (await import('/scripts/world-info.js')).updateWorldInfoList();
        characters[this_chid].data.extensions.world = 'Main';
        chat_metadata.chloMemoryBooks = { book: 'Orchard', referenceEntries: [{ lorebookName: 'Orchard', uid: '0' }] };
        await saveChatConditional();
    });
    let proposal = { changes: [
        { action: 'delete', book: 'Orchard', allMemories: true },
        { action: 'move', book: 'Main', to: 'Orchard', uids: [0, '1'], reference: true },
    ] };
    const inputs = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const input = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
        inputs.push(input);
        const output = input.source ? { title: 'The recipe', content: 'Breakfast.', keywords: ['apples'] } : { answer: 'Please review.', proposal };
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] } });
    });
    const panel = await openDamon(page);
    const ask = async question => {
        await panel.getByLabel('Ask Damon').fill(question);
        await panel.getByLabel('Send to assistant').click();
    };
    const cleanup = 'Clear all memories from Orchard, move both chapters from my main Lorebook into it and include them in future summaries.';
    await modelChooses(page, 'organize');
    await ask(cleanup);
    const apply = panel.getByText('Apply 4 changes');
    await expect(apply).toBeVisible();
    await expect(apply).toBeDisabled();
    expect(inputs[0].stage).toBe('organize');
    expect(JSON.stringify(inputs[0])).not.toContain('They arrived.');
    expect((await data(archive)).entries).toEqual(entries);
    await panel.getByLabel('Delete 2 entries permanently').check();
    const newer = await data(main);
    newer.entries[2].content = 'Updated separately.';
    await writeFile(main, JSON.stringify(newer));
    await apply.click();
    await expect(page.getByText(/A Lorebook or reference changed/)).toBeVisible();
    expect((await data(archive)).entries).toEqual(entries);
    await modelChooses(page, 'organize');
    await ask(cleanup);
    await panel.getByLabel('Delete 2 entries permanently').check();
    await apply.click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    expect((await data(main)).entries).toEqual({ 2: newer.entries[2] });
    const moved = (await data(archive)).entries;
    expect(moved[1]).toEqual(entries[1]);
    expect(moved[2]).toMatchObject({ content: 'They arrived.', disable: true });
    expect(moved[3]).toMatchObject({ content: 'They returned.', key: ['return'] });
    expect(moved[0]).toBeUndefined();
    expect(moved[4]).toBeUndefined();
    const refs = ['2', '3'].map(uid => ({ lorebookName: 'Orchard', uid }));
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemoryBooks.referenceEntries)).toEqual(refs);
    proposal = { settings: { previous: 2, tokenWarningThreshold: 26000, flashCooldown: 9 } };
    await modelChooses(page, 'settings');
    await ask('Set previous summaries to 2, the summary warning to 26000 and flashback cooldown to 9.');
    await panel.getByText('Apply settings').click();
    await expect(panel.getByText('Changes applied')).toHaveCount(2);
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata)).toMatchObject({
        chloMemory: { flashCooldown: 9 }, chloMemoryBooks: { tokenWarningThreshold: 26000, summaryContext: { limit: 2 }, referenceEntries: refs },
    });
    await modelChooses(page, 'summary');
    await ask('Create a summary of messages 0 through 0 and save it to the Lorebook.');
    await panel.getByText('Generate draft for review').click();
    const writer = page.locator('#mw-tool');
    await expect(writer.getByText('Draft ready to review.')).toBeVisible();
    expect(inputs.at(-1).additionalContext.map(row => row.memory)).toEqual(['They arrived.', 'They returned.']);
    expect(inputs.at(-1).source).toHaveLength(1);
    expect((await data(archive)).entries).toEqual(moved);
    await writer.getByText('Save Memory', { exact: true }).click();
    await expect.poll(async () => (await data(archive)).entries[0]?.comment).toMatch(/001.*The recipe/);
});

test('Damon keeps the context choice separate and inserts a reply without sending', async ({ page }) => {
    test.setTimeout(120_000);
    const host = await openDamon(page);
    const original = await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.openai_max_context);
    await openDamonSettings(page);
    await page.getByLabel('Context per request').selectOption('custom');
    await page.getByLabel('Assistant context in tokens').fill('128000');
    await page.getByText('Save context').click();
    await expect(page.getByText('Context saved')).toBeVisible();
    await page.reload();
    await openChat(page);
    await openDamon(page);
    await openDamonSettings(page);
    await expect(page.getByLabel('Assistant context in tokens')).toHaveValue('128000');
    expect(await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.openai_max_context)).toBe(original);
    const draft = 'We could bake apple pie.';
    await page.route('**/api/backends/chat-completions/generate', async route => {
        requests.push(route.request().postDataJSON());
        const output = { answer: 'A suggestion.', proposal: { draft } };
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] } });
    });
    await page.getByLabel('Close assistant settings').click();
    const composer = page.locator('#send_textarea');
    // The main composer only accepts typing with a connected chat provider.
    await page.evaluate(async () => (await import('/script.js')).setOnlineStatus('Connected'));
    await composer.fill('Already here.');
    await expect(composer).toHaveValue('Already here.');
    await modelChooses(page, 'story');
    await host.getByLabel('Ask Damon').fill('Draft my next reply in my persona’s voice.');
    await host.getByLabel('Send to assistant').click();
    const insert = host.getByText('Insert into chat box');
    await expect(insert).toBeVisible();
    await expect(composer).toHaveValue('Already here.');
    await insert.click();
    await expect(composer).toHaveValue('Already here.\n\n' + draft);
    expect(requests).toHaveLength(1);
    expect(await page.evaluate(() => SillyTavern.getContext().chat.length)).toBe(1);
});

test('Damon reviews the complete selected book read-only and previews new inactive entries', async ({ page }) => {
    const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
    const data = async () => JSON.parse(await readFile(file, 'utf8')).entries;
    const entries = await data();
    for (let uid = 2; uid < 10; uid++) {
        entries[uid] = { uid, comment: 'Note ' + uid, content: 'Old reference ' + uid, disable: true, stmemorybooks: true, STMB_start: uid };
    }
    await writeFile(file, JSON.stringify({ entries }));
    const inputs = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const input = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
        inputs.push(input);
        const change = { action: 'create', book: 'Orchard', title: 'Season', content: 'Autumn' };
        const proposal = input.stage === 'review' ? { uid: 0, content: 'Unrequested change' } : { changes: [change] };
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify({ answer: 'Done reading.', proposal }) } }] } });
    });
    const panel = await openDamon(page, false);
    await modelChooses(page, 'review');
    await panel.getByLabel('Ask Damon').fill('Review my entire selected Lorebook for duplicates and suggest what to tidy up.');
    await openDamonSettings(page, 'context');
    await page.getByLabel('Assistant Lorebook').selectOption('Orchard');
    await page.locator('[data-damon=close]').click();
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.getByText(/Reviewed all 10 entries/)).toBeVisible();
    await expect(panel.getByText('Review Lorebook edit')).toHaveCount(0);
    expect(inputs[0].contents.at(-1)).toMatchObject({ title: 'Note 9', content: 'Old reference 9' });
    expect(inputs[0].recent).toBeUndefined();
    await modelChooses(page, 'organize');
    await panel.getByLabel('Ask Damon').fill('Create a Lorebook entry called Season for autumn.');
    await panel.getByLabel('Send to assistant').click();
    const apply = panel.getByText('Apply 1 change', { exact: true });
    await expect(apply).toBeVisible();
    expect(await data()).toEqual(entries);
    await apply.click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    expect((await data())[10]).toMatchObject({ comment: 'Season', content: 'Autumn', disable: true });
});

test('Damon can propose widget and context changes with no story or photo data', async ({ page }) => {
    const host = await openDamon(page);
    const inputs = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        inputs.push(JSON.parse(route.request().postDataJSON().messages.at(-1).content));
        const proposal = inputs.length === 1 ? { widget: { side: 'right', glass: '#312152', wear: 30 } } : { contextTokens: 70000 };
        const content = JSON.stringify({ answer: 'Please review.', proposal });
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
    });
    const ask = async text => {
        await modelChooses(page, 'widget');
        await host.getByLabel('Ask Damon').fill(text);
        await host.getByLabel('Send to assistant').click();
    };
    await ask('Move your widget to the right, turn the glass purple and reduce wear to 30.');
    const apply = host.getByText('Apply to widget');
    await expect(apply).toBeVisible();
    expect(inputs[0].stage).toBe('widget');
    expect(Object.keys(inputs[0]).sort()).toEqual(['appearance', 'awareness', 'contextTokens', 'history', 'question', 'replyStyle', 'stage']);
    expect(inputs[0].appearance).not.toHaveProperty('quote');
    await expect(page.locator('#damon-settings [name=side]')).toHaveValue('left');
    await apply.click();
    await expect(page.locator('#damon-settings [name=side]')).toHaveValue('right');
    await expect(page.locator('#damon-settings [name=glass]')).toHaveValue('#312152');
    await expect(host.getByText('Changes applied')).toBeVisible();
    await ask('Set your context to 70,000 tokens.');
    const change = host.getByText('Apply context');
    await expect(change).toBeVisible();
    await expect(page.getByLabel('Assistant context in tokens')).toHaveValue('0');
    await change.click();
    await expect(host.getByText('Changes applied')).toHaveCount(2);
    await openDamonSettings(page);
    await expect(page.getByLabel('Assistant context in tokens')).toHaveValue('70000');
});

// Script exactly one decision from either provider. The original fixture
// handles the resulting evidence request, just as it handles a direct answer.
async function modelChooses(page, ...decisions) {
    const endpoint = /\/api\/(?:backends\/chat-completions\/generate|chatgpt-plan\/ask)$/;
    const intercept = async route => {
        const { input, messages } = route.request().postDataJSON();
        const data = JSON.parse(input ?? messages.at(-1).content);
        if (!data.availableTools) return route.fallback();
        const step = decisions.shift();
        if (!decisions.length) await page.unroute(endpoint, intercept);
        if (!step) return route.fallback();
        const output = typeof step === 'string' ? { tool: step } : step;
        expect(output.lookup ? data.availableReads : data.availableTools).toContain(output.lookup || output.tool);
        expect(data.configuration).toBeUndefined();
        expect(data.recent).toBeUndefined();
        expect(data.passages).toBeUndefined();
        expect(data.books).toBeUndefined();
        const text = JSON.stringify(output);
        const usage = { prompt_tokens: 90, completion_tokens: 10, total_tokens: 100 };
        await route.fulfill({ json: input ? { text, usage } : { choices: [{ message: { role: 'assistant', content: text } }], usage } });
    };
    await page.route(endpoint, intercept);
}

async function agentFixture(page, respond) {
    const inputs = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const input = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
        inputs.push(input);
        const output = { answer: 'Agent result ' + inputs.length, ...respond(input) };
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] } });
    });
    const panel = await openDamon(page);
    const ask = async question => {
        const n = inputs.length + 1;
        await panel.getByLabel('Ask Damon').fill(question);
        await panel.getByLabel('Send to assistant').click();
        await expect(panel.getByText('Agent result ' + n, { exact: true })).toBeVisible();
        return inputs.at(-1);
    };
    return { ask, panel, inputs };
}

for (const width of [1440, 390]) {
    test('Damon takes conversation cues from the model with no keyword or open-drawer routing at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 860 });
        await page.route('**/api/tokenizers/openai/count*', route => {
            if (route.request().postData()?.includes('PRESET_SENTINEL '.repeat(64))) return route.fulfill({ json: { token_count: 200000 } });
            return route.fallback();
        });
        const calls = [];
        const replies = [
            { answer: 'How are you?' }, { answer: 'Rest up.' }, { answer: 'Which setting?' },
            { lookup: 'preset parameters' }, { answer: 'Here is the current value.' },
            { answer: 'Understood.' }, { tool: 'preset' }, { answer: 'Only the sampler fits.' },
            { tool: 'preset', readOnly: true }, { answer: 'Here are the blocks.' },
            { tool: 'unsupported', proposal: { widget: { side: 'left' } } },
            { answer: 'Just chatting.' },
        ];
        await page.route('**/api/backends/chat-completions/generate', async route => {
            const payload = route.request().postDataJSON();
            calls.push(JSON.parse(payload.messages.at(-1).content));
            await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify(replies.shift()) } }] } });
        });
        const panel = await openDamon(page);
        await page.evaluate(async () => {
            const { oai_settings } = await import('/scripts/openai.js');
            oai_settings.prompts.push({ name: 'Private preset', content: 'PRESET_SENTINEL '.repeat(40000), identifier: 'large' });
            // A phone drawer puts a tap-to-dismiss layer over the chat.
            if (innerWidth > 1000) document.getElementById('left-nav-panel').classList.add('openDrawer');
        });
        const reads = [];
        page.on('request', request => {
            if (/\/(?:worldinfo\/get|recall\/(?:search|story-catalog|story-read|transcript))$/.test(request.url())) reads.push(request.url());
        });
        const ask = async (question, answer) => {
            await panel.getByLabel('Ask Damon').fill(question);
            await panel.getByLabel('Send to assistant').click();
            await expect(panel.locator('#damon-log')).toContainText(answer);
        };
        await ask('Hey Damon, all good?', 'How are you?');
        await ask('A little sick (no temperature), and the weather here is miserable.', 'Rest up.');
        await ask('We were discussing a model parameter.', 'Which setting?');
        await ask('The one controlling randomness. What is it now?', 'Here is the current value.');
        expect(calls).toHaveLength(5);
        expect(calls[1].history.at(-1).answer).toBe('How are you?');
        expect(calls[3].history.at(-1).answer).toBe('Which setting?');
        expect(calls[4].parameters.temp_openai).toEqual(expect.any(Number));
        expect(calls[4].availableReads).not.toContain('preset parameters');
        expect(calls[4].availableTools).toBeUndefined();
        await ask('This chapter of my life has a repetitive theme, like a broken tracker.', 'Understood.');
        expect(calls).toHaveLength(6);
        for (const data of calls) {
            expect(data.stage).toBe('tool-frontend');
            expect(data.configuration).toBeUndefined();
            expect(data.profiles).toBeUndefined();
            expect(data.recent).toBeUndefined();
            expect(JSON.stringify(data)).not.toMatch(/PRESET_SENTINEL|should we cook/);
        }
        expect(reads).toEqual([]);
        await ask('Check my entire preset now.', 'Only the sampler fits.');
        expect(calls[7].configuration).toBeUndefined();
        expect(calls[7].mode).toBe('ask');
        expect(calls[7].omitted).toContain('exceeded context');
        expect(calls[7].history).toHaveLength(5);
        await page.evaluate(async () => {
            const { oai_settings } = await import('/scripts/openai.js');
            oai_settings.prompts.at(-1).content = 'SMALL_BLOCK';
        });
        await ask('Could you inspect the blocks as well?', 'Here are the blocks.');
        expect(calls[8].configuration).toBeUndefined();
        expect(calls[9].stage).toBe('tool-preset');
        expect(calls[9].mode).toBe('ask');
        expect(JSON.stringify(calls[9].configuration)).toContain('SMALL_BLOCK');
        await ask('Another idea', 'Could you clarify');
        expect(calls).toHaveLength(11);
        await ask('Don’t retrieve anything, I was telling you about my day.', 'Just chatting.');
        expect(calls[11].availableReads).toBeUndefined();
        expect(calls[11].availableTools).toEqual([]);
        expect(calls[11].review).toBeUndefined();
        await expect(panel.getByText('Apply to widget')).toHaveCount(0);
        const stats = await statistics(page);
        await stats.getByLabel('Exchange').selectOption('6');
        await expect(stats).toContainText('2 requests');
    });

    test('Damon keeps quick replies local and retrieves evidence in stages at ' + width, async ({ page }) => {
        test.setTimeout(150_000);
        await page.setViewportSize({ width, height: 860 });
        const { panel, ask, inputs } = await agentFixture(page, input => {
            if (input.question.startsWith('Can you rewrite')) return { proposal: { widget: { side: 'right' } } };
            if (input.stage === 'widget') return { proposal: { widget: { side: 'right' } } };
            if (input.question === 'Why is that happening?') {
                if (!input.readResult) return { lookup: 'interface' };
                if (input.readResult === 'interface') return { lookup: 'recent scene' };
                if (input.readResult === 'recent scene') return { lookup: 'lorebook entries' };
                return { answer: 'Compared the sources.', lookup: 'recent scene' };
            }
            return {};
        });
        await expect(panel.locator('[data-access]')).toHaveCount(0);
        const drawer = await openDamonSettings(page);
        await expect(drawer.getByLabel('Total task budget')).toHaveValue('unlimited');
        await closeDamonSettings(page, width === 390 ? 'phone' : 'desktop');
        const log = panel.locator('#damon-log');
        const input = panel.getByLabel('Ask Damon');
        const slot = panel.locator('#damon-suggestion');
        await page.evaluate(async () => {
            const ctx = SillyTavern.getContext();
            ctx.chatMetadata.chloMemory = { flashbook: 'Orchard' };
            ctx.chat.push({ name: 'Author', is_user: true, mes: 'I flashed back to the day of the storm. She opened the locked kitchen door and found three small boxes. I ran for the telephone and called my father. He arrived with the key just as the first window broke. The blue tin was missing.' });
            await (await import('/script.js')).saveChatConditional();
            await ctx.eventSource.emit(ctx.eventTypes.GENERATION_ENDED);
        });
        await expect(slot).toContainText('three small boxes');
        await input.fill('My unfinished question');
        await slot.getByText('Later', { exact: true }).click();
        await expect(log.locator('.from-user')).toHaveText('Later');
        await expect(input).toHaveValue('My unfinished question');
        await expect(slot).toBeHidden();
        expect(inputs).toHaveLength(0);
        await page.reload();
        await openChat(page);
        await openDamon(page);
        await expect(log.locator('.from-user')).toHaveText('Later');
        await expect(log.locator('.damon-reminder')).toHaveCount(1);
        await expect(slot).toBeHidden();
        await openDamonSettings(page, 'context');
        await drawer.getByLabel('Assistant Lorebook').selectOption('Orchard');
        await closeDamonSettings(page, width === 390 ? 'phone' : 'desktop');
        const hello = await ask('How are you, Damon?');
        expect(inputs).toHaveLength(1);
        expect(hello.history[0].question).toBe('Later');
        expect(hello.availableReads).toContain('recent scene');
        expect(hello.recent).toBeUndefined();
        expect(JSON.stringify(hello)).not.toMatch(/three small boxes|should we cook/);
        const hold = await ask('Can you rewrite this lorebook? Don’t do anything yet, just asking.');
        expect(hold.mode).toBe('ask');
        expect(hold.books).toBeUndefined();
        await expect(log.getByText('Apply to widget')).toHaveCount(0);
        await modelChooses(page, 'last user reply');
        const reply = await ask('What do you think of my last reply?');
        expect(reply.recent).toHaveLength(1);
        expect(reply.recent[0].user).toBe(true);
        expect(reply.profiles).toBeUndefined();
        expect(reply.entries).toBeUndefined();
        expect(JSON.stringify(reply)).not.toContain('should we cook');
        await modelChooses(page, 'widget');
        await ask('Move your widget to the right.');
        await expect(log.getByText('Changes applied')).toBeVisible();
        await input.fill('Why is that happening?');
        await panel.getByLabel('Send to assistant').click();
        await expect(log).toContainText('Compared the sources.');
        const barBottom = await page.evaluate(() => document.querySelector('#chlo-mobile .cm-edge')?.getBoundingClientRect().bottom ?? 0);
        expect((await panel.boundingBox()).y).toBeGreaterThanOrEqual(barBottom - 1);
        const steps = inputs.slice(4);
        expect(steps.map(row => row.readResult)).toEqual([undefined, 'interface', 'recent scene', 'lorebook entries']);
        expect(steps[0].recent).toBeUndefined();
        expect(steps[1].awareness.frontend.drawers).toBeDefined();
        expect(steps[2].recent.at(-1).text).toContain('three small boxes');
        expect(steps[3].entries.some(row => row.title === 'Gift')).toBe(true);
        await expect(log).not.toContainText('requests ·');
        const stats = await statistics(page);
        await expect(stats).toContainText('4 requests');
        await stats.getByLabel('Exchange').selectOption('0');
        await expect(stats).toContainText('No model request');
        expect(await stats.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    });

    test('Damon shows an incoming typing bubble during a plan reply at ' + width, async ({ page }) => {
        test.setTimeout(125_000);
        await page.setViewportSize({ width, height: 860 });
        await page.route('**/api/chatgpt-plan/models', route => route.fulfill({ json: { models: [{ id: 'example', name: 'Example', context: 64000 }] } }));
        let release;
        const wait = new Promise(resolve => { release = resolve; });
        await page.route('**/api/chatgpt-plan/ask', async route => {
            await wait;
            await route.fulfill({ json: { text: JSON.stringify({ answer: 'Here is my reply.' }) } });
        });
        await page.evaluate(async () => {
            const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
            const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
            const session = recallSession();
            await syncAssistant(session, 'load');
            await syncAssistant(session, 'choose', { plan: { id: 'trial', model: 'example', name: 'Example' } });
            await syncAssistant(session, 'append', { reply: { question: 'Hello', answer: 'A long story. '.repeat(280) + 'How are you?', sources: [] } });
        });
        const panel = await openDamon(page);
        const log = panel.locator('#damon-log');
        const status = log.locator('#damon-progress');
        const gallery = panel.locator('[data-damon=gallery]');
        await gallery.click();
        await expect(panel.locator('#damon-gallery')).toBeHidden();
        await expect(status).toBeHidden();
        const pending = page.waitForRequest('**/api/chatgpt-plan/ask');
        await panel.getByLabel('Ask Damon').fill('A little tired. How about you?');
        await panel.getByLabel('Ask Damon').press('Enter');
        try {
            await expect(status).toContainText('Damon is typing…');
            await pending;
            await expect(panel.locator('.widget-head [role=status]')).toHaveCount(0);
            await expect(log.locator('.from-user + #damon-progress.from-assistant:last-child')).toBeInViewport({ ratio: 1 });
            await expect(status.locator('.mw-byline strong')).toContainText('Damon');
            expect(await status.evaluate(el => getComputedStyle(el, '::before').backgroundImage)).not.toBe('none');
            const dots = status.locator('.mw-byline strong + .damon-dots');
            await expect(dots).toBeVisible();
            await expect(dots).toHaveCSS('animation-name', 'damon-typing');
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await expect(dots).toHaveCSS('animation-name', 'none');
            await gallery.click();
            await page.setViewportSize({ width, height: 400 });
            await expect(status).toBeInViewport({ ratio: 1 });
            await log.evaluate(el => { el.scrollTop = 0; });
            await expect(status).not.toBeInViewport();
            await log.evaluate(el => { el.scrollTop = el.scrollHeight; });
            await expect(status).toBeInViewport({ ratio: 1 });
            await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toBeInViewport({ ratio: 1 });
        } finally {
            release();
        }
        await expect(log.locator('.from-user + .from-assistant .mw-answer').last()).toHaveText('Here is my reply.');
        await expect(status).toHaveCount(0);
        await expect(log.locator('.from-assistant')).toHaveCount(2);
        await expect(panel.getByLabel('Send to assistant')).toBeVisible();
    });

    test('Damon keeps reminders and outgoing messages in conversation order at ' + width, async ({ page }) => {
        test.setTimeout(125_000);
        await page.setViewportSize({ width, height: 860 });
        const panel = await openDamon(page);
        const log = panel.locator('#damon-log');
        const input = panel.getByLabel('Ask Damon');
        const submit = panel.getByLabel('Send to assistant');
        const messages = log.locator('.damon-message');
        const slot = panel.locator('#damon-suggestion');
        let release;
        const wait = new Promise(resolve => { release = resolve; });
        const calls = [];
        await page.route('**/api/backends/chat-completions/generate', async route => {
            calls.push(route.request().postDataJSON());
            await wait;
            const answer = 'Here is my reply.\n\n' + 'A longer explanation. '.repeat(80);
            await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: JSON.stringify({ answer }) } }] } });
        });
        await page.evaluate(async () => {
            const ctx = SillyTavern.getContext();
            ctx.chatMetadata.chloMemory = { flashbook: 'Orchard' };
            ctx.chat.push({ name: 'Author', is_user: true, mes: 'I flashed back to the day of the storm. She opened the locked kitchen door and found three small boxes. I ran for the telephone and called my father. He arrived with the key just as the first window broke.' });
            await (await import('/script.js')).saveChatConditional();
            await ctx.eventSource.emit(ctx.eventTypes.GENERATION_ENDED);
        });
        await expect(slot).toContainText('three small boxes');
        const question = 'Can you explain how your memory works?';
        await input.fill(question);
        await submit.click();
        try {
            await expect.poll(() => calls.length).toBe(1);
            await expect(log.locator('.from-user')).toHaveText(question);
            await expect(log.locator('.from-user')).toBeInViewport({ ratio: 1 });
            await expect(messages.last()).toHaveAttribute('id', 'damon-progress');
            await expect(messages.last()).toContainText('Damon is typing…');
            await expect(messages.last()).toBeInViewport();
            await expect(panel.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
            await expect(messages).toHaveCount(3);
            await expect(messages.first()).toContainText('three small boxes');
            await expect(slot).toBeHidden();
            await expect(log.locator('.mw-answer')).toHaveCount(0);
            await panel.getByLabel('Minimize assistant').click();
            await restoreDamon(page, panel);
            await expect(panel.locator('#damon-progress')).toBeInViewport({ ratio: 1 });
            await expect(log.locator('.from-user')).toBeInViewport({ ratio: 1 });
            await input.fill('My next draft');
        } finally {
            release();
        }
        await expect(messages).toHaveCount(3);
        await expect(messages.nth(1)).toHaveText(question);
        await expect(messages.last()).toContainText('Here is my reply.');
        await expect(messages.nth(1)).toBeInViewport({ ratio: 1 });
        await expect(log.getByText('Here is my reply.', { exact: true })).toBeInViewport();
        await expect(input).toHaveValue('My next draft');
        await expect(panel.getByText(/Possible scene from the past/)).toHaveCount(1);
        await log.getByText('Dismiss', { exact: true }).click();
        await expect(log.getByRole('button', { name: 'Check flashback' })).toHaveCount(0);
        await expect(messages.first()).toContainText('three small boxes');
        await expect(messages.nth(3)).toHaveText('Dismiss');
        await expect(input).toHaveValue('My next draft');
        await page.reload();
        await openChat(page);
        await openDamon(page);
        await expect(messages).toHaveCount(5);
        await expect(messages.first()).toContainText('Possible scene from the past');
        await expect(messages.first()).toContainText('three small boxes');
        await expect(messages.nth(1)).toHaveText(question);
        await expect(messages.nth(2)).toContainText('Here is my reply.');
        await expect(messages.nth(3)).toHaveText('Dismiss');
        await expect(messages.last()).toContainText('I’ll leave this one alone.');
        await expect(panel.getByRole('button', { name: 'Check flashback' })).toHaveCount(0);
        expect(calls).toHaveLength(1);
        const payload = JSON.parse(calls[0].messages.at(-1).content);
        expect(payload.awareness.reminders).toBeUndefined();
        expect(JSON.stringify(payload)).not.toContain('three small boxes');
        expect(payload.passages).toBeUndefined();
    });

    test('Damon clears the shared private conversation at ' + width, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: 860 });
        const { ask, panel } = await agentFixture(page, () => ({}));
        const location = panel.getByLabel('Current context');
        const clear = panel.getByRole('button', { name: 'Clear conversation', exact: true });
        const input = panel.getByLabel('Ask Damon');
        await expect(location).toHaveText('Chapter 03');
        await expect(clear).toBeHidden();
        await modelChooses(page, 'story');
        await ask('What are we cooking in this scene?');
        await expect(clear).toBeVisible();
        await input.fill('My unsent draft');
        page.once('dialog', dialog => dialog.dismiss());
        await clear.click();
        await expect(panel.getByText('What are we cooking in this scene?')).toBeVisible();
        let confirmation;
        page.once('dialog', dialog => {
            confirmation = dialog.message();
            return dialog.accept();
        });
        await clear.press('Enter');
        await expect(clear).toBeHidden();
        expect(confirmation).toContain('everywhere');
        await expect(input).toHaveValue('My unsent draft');
        await page.goto('about:blank');
        await stopServer();
        await startServer();
        await page.goto(url);
        await openChat(page);
        await openDamon(page);
        await expect(location).toHaveText('Chapter 03');
        await expect(input).toBeVisible();
        await expect(clear).toBeHidden();
        await expect(panel.locator('.mw-me')).toHaveCount(0);
        expect((await ask('Starting over')).history).toEqual([]);
        expect(await page.evaluate(() => SillyTavern.getContext().chat.map(row => row.mes))).toEqual(['A new morning. What should we cook?']);
    });
}

test('Damon drops stale history when a suspended chapter returns after another tab cleared it', async ({ page }) => {
    const { ask, panel } = await agentFixture(page, () => ({}));
    await ask('Old conversation');
    const input = panel.getByLabel('Ask Damon');
    await input.fill('My draft');
    await page.evaluate(async () => {
        const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
        const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
        const other = recallSession();
        await syncAssistant(other, 'load');
        await syncAssistant(other, 'clear');
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await expect(panel.locator('#damon-log')).toBeEmpty();
    await expect(panel.locator('.mw-me')).toHaveCount(0);
    await expect(input).toHaveValue('My draft');
    expect((await ask('After clearing')).history).toEqual([]);
});

test('Damon offers eligible Memory plan routes for review, then rechecks them before saving', async ({ page }) => {
    let available = true;
    const label = 'private@example.test';
    const routeId = 'chatgpt-plan:one:sample';
    await page.route('**/api/chatgpt-plan/accounts', route => route.fulfill({ json: { accounts: [
        { id: 'one', label, signedIn: true, enabled: true },
        { id: 'two', label: 'Second', signedIn: true, enabled: true },
    ] } }));
    await page.route('**/api/chatgpt-plan/models', route => route.request().postDataJSON().id === 'two'
        ? route.fulfill({ status: 401, json: {} })
        : route.fulfill({ json: { models: [{ id: available ? 'sample' : 'different', name: 'Sample model' }] } }));
    const { ask, panel } = await agentFixture(page, () => ({ proposal: { settings: { summaryRoute: routeId } } }));
    await modelChooses(page, 'routing');
    const input = await ask('Assign my ChatGPT Sample model to summaries.');
    expect(input.connections).toContainEqual([routeId, 'ChatGPT · Sample model · Account 1']);
    expect(JSON.stringify(input)).not.toContain(label);
    const assignment = () => page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory?.summaryRoute);
    expect(await assignment()).toBeUndefined();
    const apply = panel.getByText('Apply settings', { exact: true });
    available = false;
    await apply.click();
    await expect(page.getByText(/That setting or value is unavailable/)).toBeVisible();
    expect(await assignment()).toBeUndefined();
    available = true;
    await apply.click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    expect(await assignment()).toBe(routeId);
});

test('Damon tools respect discussion requests, target a selection, and discard edits to stale drafts', async ({ page }) => {
    const { ask, panel } = await agentFixture(page, input => ({ proposal: { variants: input.question.includes('two versions') ? ['golden', 'pink'] : ['golden'] } }));
    const composer = page.locator('#send_textarea');
    await composer.fill('A green apple');
    const attach = async () => {
        await composer.evaluate(el => el.setSelectionRange(2, el.value.lastIndexOf(' ')));
        await composer.dispatchEvent('contextmenu', { clientX: 250, clientY: 300 });
        await page.locator('#damon-target').click();
    };
    await attach();
    const first = await ask('Translate the selection. Don\'t change anything yet, just asking.');
    expect(first.selection).toBe('green');
    expect(first.recent).toBeUndefined();
    expect(first.profiles).toBeUndefined();
    expect(first.workspace).toBeUndefined();
    expect(first.mode).toBe('ask');
    await expect(panel.getByText('Replace selection')).toHaveCount(0);
    await attach();
    await ask('Rewrite it.');
    await expect(composer).toHaveValue('A green apple');
    await panel.getByText('Replace selection').click();
    await expect(composer).toHaveValue('A golden apple');
    await expect(panel.getByText('Changes applied')).toBeVisible();
    await attach();
    await ask('Show me two versions.');
    await expect(composer).toHaveValue('A golden apple');
    await panel.getByLabel('Ask Damon').fill('Let’s go with the second option.');
    await panel.getByLabel('Send to assistant').click();
    await expect(composer).toHaveValue('A pink apple');
    await expect(panel.locator('.mw-answer').last()).toContainText('Updated the draft');
    await attach();
    await ask('Rewrite it again.');
    await composer.fill('Keep this!');
    await panel.getByText('Replace selection').click();
    await expect(page.getByText(/The composer changed/)).toBeVisible();
    await expect(composer).toHaveValue('Keep this!');
    expect(await page.evaluate(() => SillyTavern.getContext().chat.length)).toBe(1);
});

test('Damon tools review book changes, retain the roleplay model and run a named routine', async ({ page }) => {
    const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
    await page.evaluate(async () => {
        const { chat_metadata, saveChatConditional } = await import('/script.js');
        chat_metadata.chloMemoryBooks = { book: 'Orchard' };
        chat_metadata.chloMemory = { threads: [{ id: 'legacy', text: 'Old plan', done: false }] };
        await saveChatConditional();
    });
    const { ask, panel } = await agentFixture(page, input => {
        if (input.stage === 'tool-books') return { proposal: { books: { changes: [
            { book: 'Orchard', uid: 0, patch: { key: ['tin'], constant: false, content: 'Tin.' } },
            { book: 'Orchard', uid: 1, divider: 'Instruments' },
        ] } } };
        if (input.stage === 'tool-routing') return { proposal: { settings: { summaryRoute: 'memory', flashRoute: 'memory' } } };
        if (input.stage === 'tool-routine') return { proposal: { routine: { name: 'Evening', steps: ['Check everything.', 'Prepare next chapter.'] } } };
        return { proposal: { settings: { interval: 35 } } };
    });
    await modelChooses(page, 'books');
    const first = await ask('Edit keywords and add dividers to the Orchard lorebook.');
    expect(first.books[0].entries).toHaveLength(2);
    expect(JSON.parse(await readFile(file, 'utf8')).entries[0].key).toEqual(['blue tin']);
    await panel.getByText('Apply 2 changes').click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.chloEntryDividers[0].title).toBe('Instruments');
    expect(saved.entries[0].key).toEqual(['tin']);
    const model = () => page.evaluate(async () => (await import('/scripts/openai.js')).getChatCompletionModel());
    const before = await model();
    await modelChooses(page, 'routing');
    await ask('Assign Memory QA to summaries and flashbacks.');
    await panel.locator('.mw-box .mw-primary').last().click();
    await expect(panel.getByText('Changes applied')).toHaveCount(2);
    expect(await model()).toBe(before);
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory.summaryRoute)).toBe('memory');
    await modelChooses(page, 'routine');
    await ask('Create a routine named Evening.');
    await panel.getByText('Apply changes', { exact: true }).click();
    await expect(panel.getByText('Changes applied')).toHaveCount(3);
    await panel.getByLabel('Ask Damon').fill('Evening');
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.getByLabel('Ask Damon')).toHaveValue('Check everything.');
    await modelChooses(page, 'diagnostic');
    expect(await ask('Check everything.')).not.toHaveProperty('storylines');
    await panel.getByText('Next · Prepare next chapter.').click();
    await expect(panel.getByLabel('Ask Damon')).toHaveValue('Prepare next chapter.');
    await modelChooses(page, 'prepare');
    expect(await ask('Prepare next chapter.')).not.toHaveProperty('storylines');
    await expect(panel.getByText('Review next chapter')).toBeVisible();
    await modelChooses(page, 'settings');
    await ask('Set reminders to every 35 messages.');
    await expect(panel.getByText('Changes applied')).toHaveCount(4);
});

test('Damon tools check real prompt capture, explicit sharing, citations and appearance', async ({ page }) => {
    await reply(page, 'Check the old clock.');
    const { ask, panel } = await agentFixture(page, input => {
        if (input.stage === 'originals') return { citations: [{ file: input.current, index: 0 }, { file: input.current, index: 100 }] };
        if (input.stage === 'tool-appearance') return { proposal: { appearance: { position: 'right', glow: false, nameSize: 115, loreWidth: 700, accent: '#a3807e' } } };
        return {};
    });
    await modelChooses(page, 'prompt');
    const first = await ask('Inspect the last prompt.');
    expect(first.prompts[0].messages).toBeUndefined();
    await openDamonSettings(page);
    await page.locator('[data-section=tools]').click();
    await page.getByLabel(/Share latest prompt/).check();
    await page.locator('[data-damon=close]').click();
    const second = await ask('Inspect the actual prompt.');
    expect(second.prompts[0].messages.some(m => m.text.includes('Check the old clock.'))).toBeTruthy();
    expect(second.configuration.presets.length).toBeGreaterThan(0);
    await modelChooses(page, 'prompt');
    const third = await ask('Inspect the last prompt.');
    expect(third.prompts[0].messages).toBeUndefined();
    await modelChooses(page, 'chapters');
    await ask('Read this chapter.');
    await expect(panel.locator('.damon-cites button')).toHaveCount(1);
    await panel.locator('.damon-cites button').click();
    await expect(page.locator('#mw-details')).toContainText('A new morning');
    await page.getByRole('button', { name: 'Close details', exact: true }).click();
    await modelChooses(page, 'appearance');
    await ask('Move the chat right, increase character names and change my accent color.');
    await panel.getByText('Apply changes', { exact: true }).click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    await expect(page.locator('body')).toHaveAttribute('data-chat-position', 'right');
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--chlo-lore-width'))).toBe('700px');
});

test('Damon tools test a flashback in isolation and review a tracker correction and preset edit', async ({ page }) => {
    await reply(page, 'Bake something with apples.');
    await page.evaluate(async () => {
        const { chat_metadata, saveChatConditional } = await import('/script.js');
        const tracker = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        const { trackerFormat } = await import('/scripts/chlolirium/story-tracker/model.js');
        tracker.changeTrackerOptions({ enabled: false });
        tracker.addTimeline(tracker.trackerSession(), { name: 'Orchard', format: trackerFormat, events: [],
            clock: { date: '2026-02-01' }, cast: { present: ['Reader', 'Typo'], known: ['Reader', 'Typo'] } });
        chat_metadata.chloMemory = { flashbook: 'Orchard', flashbacks: true };
        await saveChatConditional();
    });
    const { ask, panel, inputs } = await agentFixture(page, input => {
        if (input.candidates) return { ids: [input.candidates.find(row => row.title === 'Baking').id] };
        if (input.stage === 'tool-flashback') return { proposal: { flashback: { title: 'Baking', content: 'They baked apple pie.', when: 'Baking with apples', relevant: [0] } } };
        if (input.stage === 'tool-tracker') return { proposal: { tracker: { cast: { present: ['Reader'], known: ['Reader'] } } } };
        if (input.stage === 'tool-preset') {
            const block = input.configuration.presets.find(row => row.name === input.configuration.active).blocks.find(row => !row.marker && row.content);
            return { proposal: { preset: { blocks: [{ identifier: block.identifier, content: 'Use brief sentences.' }] } } };
        }
        return {};
    });
    await modelChooses(page, 'flashback');
    const flash = await ask('Create a flashback about baking.');
    expect(flash.windows[0].turns.at(-1).text).toContain('apples');
    await panel.getByText('Test selection before saving').click();
    await panel.getByText(/Run on 1 scene/).click();
    await expect(panel.getByText(/Hit 1 · Unnecessary 0/)).toBeVisible();
    const file = path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json');
    expect(await readFile(file, 'utf8')).not.toContain('Baking');
    const next = inputs.length + 1;
    page.once('dialog', d => d.accept());
    await panel.getByText('Refine cues', { exact: true }).click();
    await expect(panel.getByText('Agent result ' + next, { exact: true })).toBeVisible();
    const refined = inputs.at(-1);
    expect(refined.windows).toEqual(flash.windows);
    expect(refined.previousFlashback.title).toBe('Baking');
    const apply = panel.getByText('Apply changes', { exact: true });
    await apply.click();
    await expect(panel.getByText('Changes applied')).toHaveCount(1);
    expect(await readFile(file, 'utf8')).toContain('Baking');
    await modelChooses(page, 'tracker');
    const original = await ask('Correct my tracker.');
    expect(original.tracker.cast.present).toContain('Typo');
    await apply.click();
    await expect(panel.getByText('Changes applied')).toHaveCount(2);
    expect(await page.evaluate(async () => {
        const tracker = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        return tracker.projectStory(tracker.trackerStory()).cast.present;
    })).toEqual(['Reader']);
    await modelChooses(page, 'preset');
    await ask('Edit my preset to encourage shorter sentences.');
    await apply.click();
    await expect(panel.getByText('Changes applied')).toHaveCount(3);
    expect(await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.prompts.some(row => row.content === 'Use brief sentences.'))).toBe(true);
    expect(await page.evaluate(() => SillyTavern.getContext().chat.length)).toBe(3);
});

test('Damon tools omit excluded fixes and finish routine reads in order on phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const steps = ['Inspect the last prompt.', 'Check everything.'];
    const { ask, panel } = await agentFixture(page, input => {
        if (input.stage === 'tool-routine') return { proposal: { routine: { name: 'Daily check', steps } } };
        if (input.stage === 'tool-diagnostic') return { issues: [
            { title: 'Cadence', settings: { interval: 46 } },
            { title: 'Budget', settings: { budget: 713 } },
            { title: 'Warning', settings: { tokenWarningThreshold: 23456 } },
        ] };
        return {};
    });
    await modelChooses(page, 'routine');
    await ask('Teach a routine named Daily check.');
    await panel.getByText('Apply changes', { exact: true }).click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    await modelChooses(page, 'prompt', 'diagnostic');
    await panel.getByLabel('Ask Damon').fill('Daily check');
    await panel.getByLabel('Send to assistant').click();
    await panel.getByRole('button', { name: 'Run remaining', exact: true }).click();
    await expect(panel.getByText('Agent result 3')).toBeVisible();
    await modelChooses(page, 'diagnostic');
    await panel.getByLabel('Ask Damon').fill('Fix everything except the third issue.');
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.getByText(/Review settings for findings 1, 2/)).toBeVisible();
    await expect(panel.getByText(/23456/)).toHaveCount(0);
    await panel.getByText('Apply settings').click();
    await expect(panel.getByText('Changes applied')).toHaveCount(2);
    const saved = await page.evaluate(() => SillyTavern.getContext().chatMetadata);
    expect(saved.chloMemoryBooks.interval).toBe(46);
    expect(saved.chloMemory.budget).toBe(713);
    expect(saved.chloMemoryBooks.tokenWarningThreshold).not.toBe(23456);
    const bounds = await panel.boundingBox();
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
});

test('Damon guides to injection depth and only reads the right-clicked Lorebook entry', async ({ page }) => {
    await page.evaluate(async () => {
        const { chat_metadata, saveChatConditional } = await import('/script.js');
        chat_metadata.chloMemoryBooks = { book: 'Orchard' };
        await saveChatConditional();
    });
    const { ask, panel } = await agentFixture(page, () => ({}));
    await modelChooses(page, 'appearance');
    await panel.getByLabel('Ask Damon').fill('Show me where to change injection depth.');
    await panel.getByLabel('Send to assistant').click();
    await panel.getByText('Show me where', { exact: true }).click();
    const depth = page.locator('#chlo-lore-entries .chlo-lore-entry-row:has([aria-expanded=true]) input[name=depth]');
    await expect(depth).toBeVisible();
    await expect.poll(() => depth.evaluate(el => el.getAnimations().length)).toBeGreaterThan(0);
    const row = page.locator('#chlo-lore-entries .chlo-lore-entry-row[uid="1"]');
    await row.dispatchEvent('contextmenu', { clientX: 120, clientY: 210 });
    await page.locator('#damon-target').click();
    const input = await ask('Why is this here?');
    expect(input.target).toMatchObject({ book: 'Orchard', uid: '1' });
    expect(input.books[0].entries.map(e => e.uid)).toEqual(['1']);
    await modelChooses(page, 'previous books');
    const follow = await ask('Tell me more.');
    expect(follow.books[0].entries.map(e => e.uid)).toEqual(['1']);
    expect(follow.recent).toBeUndefined();
});

for (const width of [1440, 390]) {
    test('Damon chooses sources before retrieval in an open chapter at ' + width, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: 860 });
        await page.evaluate(async () => {
            const { characters, this_chid } = await import('/script.js');
            characters[this_chid].description = 'Private gardener biography';
        });
        const { ask, panel } = await agentFixture(page, () => ({}));
        await openDamonSettings(page);
        await page.locator('#damon-settings [data-section=context]').click();
        await page.getByLabel('Assistant Lorebook').selectOption('Orchard');
        await closeDamonSettings(page, width === 390 ? 'phone' : 'desktop');
        await modelChooses(page, 'story');
        const story = await ask('Does the Archivist know about the blue tin?');
        expect(story.recent[0].text).toContain('should we cook');
        expect(story.entries.map(e => e.title)).toEqual(['Gift']);
        expect(JSON.stringify(story)).toContain('Private gardener biography');
        const reads = [];
        page.on('request', request => {
            if (/\/(?:worldinfo\/get|recall\/(?:search|story-catalog|story-read|transcript))$/.test(request.url())) reads.push(request.url());
        });
        const hello = await ask('Good morning, Damon! :D');
        expect(hello.history).toEqual([{ question: story.question, answer: 'Agent result 1' }]);
        expect(Object.keys(hello).sort()).toEqual(['availableReads', 'availableTools', 'awareness', 'extensionPrompts', 'history', 'mode', 'question', 'stage']);
        expect(hello.awareness.historyOmissions).toEqual({});
        expect(hello.awareness.screen.story).toBe('Chapter 03');
        await expect(panel.getByLabel('Current context')).toHaveText('Chapter 03');
        await panel.getByLabel('Current context').click();
        await expect(panel.locator('#damon-view-info')).toContainText('Last reply · Conversation');
        await panel.getByLabel('Current context').click();
        await modelChooses(page, 'appearance');
        const color = await ask('Could you change my accent color?');
        expect(color.appearance).toBeDefined();
        expect(color.mode).toBe('ask');
        expect(color.settings).toBeUndefined();
        expect(reads).toEqual([]);
        await modelChooses(page, 'books');
        const review = await ask('Check the Orchard lorebook for duplicates.');
        expect(review.books[0].entries).toHaveLength(2);
        await modelChooses(page, 'settings');
        const settings = await ask('What are my summary settings?');
        expect(settings.settings.creation).toBe('remind');
        expect(settings.settings.flashPrompt).toBeUndefined();
        await modelChooses(page, 'help');
        const generic = await ask('How does a lorebook work?');
        for (const data of [hello, color, review, settings, generic]) {
            expect(JSON.stringify(data)).not.toMatch(/should we cook|Private gardener/);
            if (data !== review) expect(JSON.stringify({ ...data, history: [] })).not.toMatch(/blue tin|piano|Agent result 4/);
        }
        await modelChooses(page, 'story');
        const next = await ask('What are we cooking in this scene?');
        expect(next.recent[0].text).toContain('should we cook');
        expect(next.entries).toEqual([]);
        reads.length = 0;
        const prompt = 'Help me refine the long-term memory of our story. Read both entries in the lorebook "Orchard".\n[CHAPTER 002] - Gift\n[CHAPTER 003] - A piano\nFor each chapter, identify repetitions and preserve promises.';
        await modelChooses(page, 'books');
        const audit = await ask(prompt);
        expect(audit.stage).toBe('tool-books');
        expect(audit.question).toBe(prompt);
        expect(audit.books[0].entries).toHaveLength(2);
        expect(audit.passages).toBeUndefined();
        expect(audit.recent).toBeUndefined();
        expect(JSON.stringify(audit)).not.toMatch(/should we cook|Private gardener/);
        expect(reads.filter(url => url.includes('/recall/'))).toEqual([]);
        await modelChooses(page, { tool: 'books', scope: 'chapters' });
        const comparison = await ask('Compare the Orchard lorebook entry [CHAPTER 002] - Gift against Chapter 3.');
        expect(comparison.reading.map(row => row.file)).toEqual(['Chapter 03.jsonl']);
        expect(comparison.passages[0].text).toContain('should we cook');
    });
}

test('Damon combines the open saved entry with explicitly requested story messages', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 980 });
    const { ask, panel } = await agentFixture(page, () => ({}));
    // Keep the widget visible beside the two-column Lorebook editor.
    const head = await panel.locator('.widget-head').boundingBox();
    const start = { x: head.x + head.width / 2, y: head.y + head.height / 2 };
    await dragButton(page, 'desktop', start, { x: 1690, y: start.y });
    await page.evaluate(async () => (await import('/scripts/world-info.js')).openWorldInfoEditor('Orchard'));
    await page.locator('#chlo-lore-entries .chlo-lore-entry-row[uid="1"] .chlo-lore-entry-button').evaluate(el => el.click());
    await expect(page.locator('#chlo-lore-editor')).toBeVisible();
    await expect(panel.getByLabel('Current context')).toHaveText('Lorebooks');
    await modelChooses(page, { tool: 'open entry', scope: 'chapters' });
    const data = await ask('Does this entry contradict anything in the last one chapter?');
    expect(data.stage).toBe('tool-books');
    expect(data.books[0].entries.map(row => row.uid)).toEqual(['1']);
    expect(data.passages[0].text).toContain('What should we cook?');
    await panel.getByLabel('Current context').click();
    await expect(panel.locator('#damon-view-info')).toContainText('Orchard');
    await expect(panel.locator('#damon-view-info')).toContainText('Chapter 03');
});

test('Frontend Damon reads a named story from Home with evidence and keeps the open chapter separate', async ({ page }) => {
    const { ask, panel } = await agentFixture(page, input => ({
        citations: input.passages?.map(({ file, index }) => ({ file, index })),
        proposal: { interval: 3 },
    }));
    await modelChooses(page, 'saved chat');
    const first = await ask('Read the Alternate Timeline chat. What happened?');
    expect(first.stage).toBe('originals');
    expect(first.passages.map(p => p.text)).toEqual(['The lingonberry cookies were part of a formal ceremony.']);
    expect(first.mode).toBe('ask');
    await panel.getByRole('button', { name: 'Alternate Timeline · #0', exact: true }).click();
    await expect(page.locator('#mw-side')).toContainText('formal ceremony');
    await expect(page.locator('#mw-title')).toHaveText('Original messages');
    await expect(panel.getByText('Apply changes')).toHaveCount(0);
    await panel.getByLabel('Ask Damon').fill('Question in progress');
    await openChat(page);
    await expect(panel.getByLabel('Ask Damon')).toHaveValue('Question in progress');
    await expect(panel.getByText('Read the Alternate Timeline chat. What happened?')).toBeVisible();
    await modelChooses(page, 'story');
    const local = await ask('What are we cooking in this scene?');
    expect(local.workspace.story).toBe('Chapter 03');
    expect(JSON.stringify(local)).not.toContain('ceremony');
    await modelChooses(page, 'saved chat');
    const remote = await ask('Read Another Character chat. What happened?');
    expect(remote.passages[0].text).toContain('secret shop');
    expect(remote.history.map(row => row.question)).toContain(local.question);
    expect(JSON.stringify({ ...remote, history: [] })).not.toMatch(/ceremony|should we cook|unused alternate/);
    await modelChooses(page, { tool: 'saved chat', scope: 'saved settings' });
    const settings = await ask('Read the summary settings in Another Character chat.');
    expect(settings.savedSettings[0].file).toBe('Another Character.jsonl');
    expect(settings.history.at(-1).question).toEqual(remote.question);
    expect(JSON.stringify({ ...settings, history: [] })).not.toMatch(/secret shop|ceremony|cook/);
    expect(await page.evaluate(() => SillyTavern.getContext().chat[0].mes)).toBe('A new morning. What should we cook?');
});

test('Frontend Damon asks for a title before opening ambiguous stories', async ({ page }) => {
    const { ask, panel } = await agentFixture(page, () => ({}));
    let calls = 0;
    page.on('request', request => {
        if (/\/(?:story-read|chat-completions\/generate)$/.test(request.url())) calls++;
    });
    await modelChooses(page, 'saved chat');
    await panel.getByLabel('Ask Damon').fill('Read all archivist chapters.');
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.locator('#damon-log')).toContainText('Which story do you mean?');
    expect(calls).toBe(0);
    await modelChooses(page, 'saved chat');
    const chosen = await ask('Alternate Timeline');
    expect(chosen.passages).toHaveLength(1);
    expect(chosen.passages[0].file).toBe('Alternate Timeline.jsonl');
    expect(chosen.question).toContain('Read all archivist chapters.');
});

for (const width of [1440, 390]) {
    test('Frontend Damon keeps one private conversation across Home and chat at ' + width, async ({ page }) => {
        test.setTimeout(140_000);
        await page.setViewportSize({ width, height: 860 });
        const { ask, panel, inputs } = await agentFixture(page, () => ({}));
        const first = 'How does your memory work? Our test word is marigold.';
        await ask(first);
        await ask('How do you choose which messages you can see?');
        await ask('What can you actually see here?');
        await openChat(page);
        await expect(panel.getByLabel('Current context')).toHaveText('Chapter 03');
        await ask('I am in a good mood today.');
        await ask('I am feeling better now.');
        await modelChooses(page, 'help');
        const count = await ask('How many of our messages can you see?');
        expect(count.history.map(row => row.question)).toEqual(inputs.slice(0, 5).map(row => row.question));
        expect(count.awareness).toMatchObject({ retainedExchanges: 5, exchangesIncluded: 5, view: 'Character chat' });
        expect(count.guide.Conversation).toContain('Home');
        expect(count.awareness.viewChanges).toEqual([{ from: 1, view: 'Home' }, { from: 4, view: 'Character chat' }]);
        expect(count.previousRequest.scope.exchangesIncluded).toBe(4);
        expect(JSON.stringify(count)).not.toMatch(/should we cook|Orchard/);
        await page.evaluate(async () => (await import('/script.js')).closeCurrentChat());
        await expect(panel.getByLabel('Current context')).toHaveText('Home');
        const home = await ask('Why did you miss my earlier message above the divider on the home page?');
        expect(home.history.map(row => row.question)).toEqual(inputs.slice(0, 6).map(row => row.question));
        expect(home.awareness).toMatchObject({ retainedExchanges: 6, exchangesIncluded: 6, view: 'Home' });
        await openChat(page);
        await modelChooses(page, 'story');
        await ask('What are we cooking in this scene?');
        const audit = await ask('Which of our private messages can you see right now?');
        expect(audit.awareness.exchangesIncluded).toBe(8);
        expect(audit.awareness.historyOmissions).toEqual({});
        expect(audit.history[7].question).toContain('cooking');
        expect(JSON.stringify(audit)).not.toMatch(/should we cook|Orchard/);
        const log = panel.locator('#damon-log');
        await expect(log).not.toContainText('Conversation selection');
        const stats = await statistics(page);
        await stats.getByText('Conversation selection', { exact: true }).click();
        await expect(stats.getByText('Included · #1, #2, #3, #4, #5, #6, #7, #8', { exact: true })).toBeVisible();
    });
}

test('Frontend Damon carries general discussion to the current chat and reads settings without story messages', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 980 });
    const { ask, panel } = await agentFixture(page, () => ({}));
    await modelChooses(page, 'help');
    await ask('Help me get started.');
    await openChat(page);
    await expect(panel.getByLabel('Current context')).toHaveText('Chapter 03');
    await modelChooses(page, 'settings');
    const config = await ask('What are my summary settings?');
    expect(config.history).toEqual([{ question: 'Help me get started.', answer: 'Agent result 1' }]);
    expect(config.recent).toEqual([]);
    expect(config.passages).toEqual([]);
    expect(config.settings.creation).toBe('remind');
    await modelChooses(page, 'story');
    await ask('What are we cooking in this scene?');
    await openChat(page, 'Alternate Timeline');
    await expect(panel.getByLabel('Current context')).toHaveText('Alternate Timeline');
    await modelChooses(page, 'story');
    const next = await ask('What did we celebrate in this scene?');
    expect(next.recent[0].text).toContain('formal ceremony');
    expect(next.history.at(-1).question).toContain('cooking');
    expect(JSON.stringify(next)).not.toContain('should we cook');
    await expect(panel.getByText('What are we cooking in this scene?')).toBeVisible();
});

test('Frontend Damon works without a chat, shares the log and scopes rules and book writes', async ({ page }) => {
    const { ask, panel } = await agentFixture(page, input => {
        if (input.stage === 'tool-rules') return { proposal: { rules: 'Concise and in English.' } };
        if (input.stage === 'tool-books') return { proposal: { books: { changes: [{ book: 'Orchard', uid: 0, patch: { comment: 'Changed gift' } }] } } };
        return {};
    });
    const location = panel.getByLabel('Current context');
    await expect(location).toHaveText('Home');
    await expect(panel.locator('[data-scope]')).toHaveCount(0);
    await panel.locator('[data-mw=assistant-model]').click();
    const drawer = page.locator('#damon-settings');
    await drawer.getByLabel('Assistant connection').selectOption('memory');
    await drawer.getByText('Use for all Damon conversations').click();
    await expect(panel.locator('[data-mw=assistant-model]')).toContainText('Memory QA');
    await modelChooses(page, 'help');
    const question = await ask('Help me get started.');
    expect(question).toMatchObject({ scope: 'Frontend', stage: 'tool-frontend', history: [] });
    expect(question.recent).toBeUndefined();
    await modelChooses(page, 'rules');
    await ask('Update your private rules to keep answers short.');
    await panel.getByRole('button', { name: 'Save rules' }).click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    await modelChooses(page, 'books');
    const book = await ask('Edit the Gift entry in Orchard.');
    expect(book.privateRules).toBe('Concise and in English.');
    expect(book.books[0].entries).toHaveLength(2);
    await panel.getByRole('button', { name: 'Apply 1 change' }).click();
    await expect(panel.getByText('Changes applied')).toHaveCount(2);
    expect(await readFile(path.join(dataRoot, 'default-user', 'worlds', 'Orchard.json'), 'utf8')).toContain('Changed gift');
    await openChat(page);
    await expect(location).toHaveText('Chapter 03');
    await expect(panel.locator('[data-mw=assistant-model]')).toContainText('Memory QA');
    await modelChooses(page, 'story');
    const chapter = await ask('What are we cooking in this scene?');
    expect(chapter.history.map(row => row.question)).toEqual([question.question, 'Update your private rules to keep answers short.', book.question]);
    expect(chapter.privateRules).toBeUndefined();
    expect(chapter.recent.length).toBeGreaterThan(0);
    await expect(panel.getByText('Help me get started.')).toBeVisible();
    await expect(panel.getByText('What are we cooking in this scene?')).toBeVisible();
    await location.click();
    await expect(panel.locator('#damon-view-info')).toContainText('Chapter 03');
});

test('Frontend Damon edits native extension prompts after review and refuses a stale change', async ({ page }) => {
    const { ask, panel } = await agentFixture(page, input => {
        const extension = input.extension === 'guided' ? { promptClothes: 'Describe the outfit.' }
            : { scene: 'Write a concise recap.', maxTokens: 1100 };
        return { proposal: { extension } };
    });
    const snapshot = id => page.evaluate(async id => {
        const { extensionSnapshot } = await import('/scripts/chlolirium/memory/extension-tools.js');
        return extensionSnapshot(id);
    }, id);
    const apply = panel.getByText('Apply changes', { exact: true });
    await modelChooses(page, { tool: 'extension', extension: 'memory', prompts: ['scene'] });
    const memory = await ask('Change the Story Memory summary prompt and response limit. Leave the tracker alone.');
    const original = await snapshot('memory');
    expect(memory.extensionSettings).toEqual({ scene: original.scene, maxTokens: original.maxTokens });
    await apply.click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    expect(await snapshot('memory')).toEqual({ scene: 'Write a concise recap.', maxTokens: 1100, arc: original.arc });
    await modelChooses(page, { tool: 'extension', extension: 'guided', prompts: ['promptClothes'] });
    const guided = await ask('Edit the clothes prompt for Guided Generations.');
    expect(guided.extensionSettings.promptClothes).toEqual((await snapshot('guided')).promptClothes);
    expect(guided.extensionSettings.promptState).toBeUndefined();
    await page.evaluate(async () => {
        const { getGuidedSettings } = await import('/scripts/chlolirium/guided-generations/settings-state.js');
        Object.assign(getGuidedSettings(), { promptClothes: 'New author edit.', usePromptClothesSettingOverride: false });
    });
    await apply.click();
    await expect(page.getByText(/Extension settings changed/)).toBeVisible();
    expect((await snapshot('guided')).promptClothes).toBe('New author edit.');
    await modelChooses(page, { tool: 'extension', extension: 'guided', prompts: ['promptClothes'] });
    await ask('Edit the clothes prompt for Guided Generations again.');
    await apply.click();
    await expect(panel.getByText('Changes applied')).toHaveCount(2);
    expect((await snapshot('guided')).promptClothes).toBe('Describe the outfit.');
    await modelChooses(page, 'appearance');
    await panel.getByLabel('Ask Damon').fill('Show me where to change scan depth.');
    await panel.getByLabel('Send to assistant').click();
    await panel.getByText('Show me where', { exact: true }).click();
    await expect(page.locator('#world_info_depth')).toBeVisible();
});

test('Frontend Damon manages an idle agent locally on a phone without any model calls', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const panel = await openDamon(page);
    const drawer = page.locator('#damon-settings');
    await openDamonSettings(page, 'agents');
    const manager = drawer.locator('#damon-agents');
    await manager.getByText('New agent or one-time task').click();
    await manager.getByLabel('Agent name').fill('Clock');
    await manager.getByLabel('Instructions').fill('Read the timeline.');
    expect(await drawer.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await manager.getByText('Review new agent').click();
    const create = panel.getByRole('button', { name: 'Create agent' });
    await expect(create).toBeVisible();
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    page.once('dialog', d => d.accept());
    await create.click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    await openDamonSettings(page, 'agents');
    await manager.getByText('Clock', { exact: true }).click();
    await manager.getByText('Edit agent').click();
    await manager.locator('details[open] [aria-label=Instructions]').fill('Check dates only.');
    await manager.getByText('Review changes').click();
    page.once('dialog', d => d.accept());
    await panel.getByRole('button', { name: 'Save agent changes' }).click();
    await expect(panel.getByText('Changes applied')).toHaveCount(2);
    await openDamonSettings(page, 'agents');
    await manager.getByText('Clock', { exact: true }).click();
    await expect(manager.getByText('Check dates only.', { exact: true })).toBeVisible();
    await manager.getByText('Review deletion').click();
    page.once('dialog', d => d.accept());
    await panel.getByRole('button', { name: 'Delete agent' }).click();
    await expect(panel.getByText('Changes applied')).toHaveCount(3);
    await openDamonSettings(page, 'agents');
    await expect(manager.getByText('Clock', { exact: true })).toHaveCount(0);
    expect(requests).toEqual([]);
});

test('Damon approvals gate saved and one-time agents and refuse recursive results', async ({ page }) => {
    const calls = [];
    const create = { action: 'create', name: 'Mira', instructions: 'Check the given sentence.', source: 'task', connection: 'memory' };
    const { ask, panel } = await agentFixture(page, input => {
        calls.push(input);
        if (input.question === 'First safe step') return {};
        if (input.question === 'Make an agent called Echo') return { proposal: { specialist: { ...create, name: 'Echo' } } };
        if (input.stage === 'tool-specialist' && input.question.startsWith('Delegate')) {
            return { proposal: { specialist: { ...create, action: 'once', name: 'Temp', task: 'Review just this sentence.' } } };
        }
        return { proposal: { specialist: create } };
    });
    const approve = panel.getByRole('button', { name: 'Create agent' });
    await ask('Can you create an agent named Mira? Just asking.');
    await expect(approve).toHaveCount(0);
    await modelChooses(page, 'specialist');
    expect((await ask('Make an agent called Mira')).agents).toEqual([]);
    page.once('dialog', d => d.dismiss());
    await approve.click();
    await panel.getByRole('button', { name: 'Dismiss' }).click();
    await expect(panel.getByText('Dismissed')).toBeVisible();
    await modelChooses(page, 'specialist');
    expect((await ask('Create agent Mira')).agents).toEqual([]);
    expect(calls).toHaveLength(3);
    page.once('dialog', d => d.accept());
    await approve.click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    expect(calls).toHaveLength(3);
    await modelChooses(page, 'specialist');
    const once = await ask('Delegate once to an agent.');
    expect(once.agents.map(r => r.name)).toEqual(['Mira']);
    expect(calls).toHaveLength(4);
    page.once('dialog', d => d.accept());
    await panel.getByRole('button', { name: 'Run once' }).click();
    await expect(panel.getByText('Agent result 6')).toBeVisible();
    expect(calls.slice(4).map(x => x.stage)).toEqual(['tool-worker', 'tool-combine']);
    expect(calls[5].history.at(-1).question).toBe('Delegate once to an agent.');
    expect(calls[5].awareness.screen.view).toBe('Character chat');
    expect(calls[4]).toEqual({ stage: 'tool-worker', mode: 'ask', instructions: create.instructions, question: 'Review just this sentence.' });
    await expect(approve).toHaveCount(0);
    await openDamonSettings(page);
    const drawer = page.locator('#damon-settings');
    await drawer.locator('[data-section=agents]').click();
    await expect(drawer.getByText('Temp', { exact: true })).toHaveCount(0);
    await drawer.getByText('Mira', { exact: true }).click();
    await drawer.getByLabel('Task', { exact: true }).last().fill('Test another sentence.');
    await drawer.getByText('Review task', { exact: true }).click();
    expect(calls).toHaveLength(6);
    page.once('dialog', d => d.accept());
    await panel.getByRole('button', { name: 'Run saved agent' }).click();
    await expect(panel.getByText('Agent result 8')).toBeVisible();
    expect(calls).toHaveLength(8);
    await page.evaluate(async () => {
        const { editRoutine } = await import('/scripts/chlolirium/memory/agent.js');
        editRoutine(null, { name: 'Consent check', steps: ['First safe step', 'Make an agent called Echo', 'Final step'] });
    });
    await modelChooses(page, null, 'specialist');
    await panel.getByLabel('Ask Damon').fill('Consent check');
    await panel.getByLabel('Send to assistant').click();
    await panel.getByRole('button', { name: 'Run remaining' }).click();
    await expect(approve).toBeVisible();
    await panel.getByRole('button', { name: 'Dismiss' }).click();
    await expect(panel.getByText('Dismissed')).toHaveCount(2);
    expect(calls).toHaveLength(10);
    expect(calls.at(-1).agents.map(a => a.name)).toEqual(['Mira']);
    await expect(panel.getByRole('button', { name: 'Next · Final step' })).toBeVisible();
});

test('Damon reviews persistent tracker instructions and account defaults separately on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(async () => {
        const tracker = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        const { trackerFormat } = await import('/scripts/chlolirium/story-tracker/model.js');
        tracker.changeTrackerOptions({ enabled: false });
        tracker.addTimeline(tracker.trackerSession(), { name: 'Orchard', format: trackerFormat, events: [],
            clock: { date: '2026-02-01' }, cast: { present: ['Reader'], known: ['Reader'] } });
    });
    const rules = 'Add new arrivals. Keep departed people in known only.';
    const { ask, panel } = await agentFixture(page, input => {
        if (input.stage === 'tool-extension') return { proposal: { extension: { castPrompt: 'Use only evidenced changes.' } } };
        return { proposal: { tracker: { cast: { present: ['Reader', 'Mae'], known: ['Reader', 'Mae'] } }, trackerRules: rules } };
    });
    const state = () => page.evaluate(async () => {
        const tracker = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        const story = tracker.trackerStory();
        return [story.reviewRules ?? '', tracker.projectStory(story).cast.present, tracker.trackerOptions().agentPrompts.cast ?? ''];
    });
    await modelChooses(page, 'tracker');
    const first = await ask('Fix this tracker cast and make it permanent.');
    expect(first.trackerRules).toBe('');
    expect(await state()).toEqual(['', ['Reader'], '']);
    await panel.getByText('Apply changes', { exact: true }).click();
    await expect(panel.getByText('Changes applied')).toBeVisible();
    expect(await state()).toEqual([rules, ['Reader', 'Mae'], '']);
    await modelChooses(page, { tool: 'extension', extension: 'tracker', prompts: ['castPrompt'] });
    const second = await ask('Edit my cast prompt in Story Tracker settings.');
    expect(second.extensionSettings.castPrompt).toContain('castEvidence');
    expect(second.extensionSettings.stories).toBeUndefined();
    await panel.getByText('Apply changes', { exact: true }).click();
    await expect(panel.getByText('Changes applied')).toHaveCount(2);
    await expect(panel.getByLabel('Current context')).toBeEnabled();
    expect(await state()).toEqual([rules, ['Reader', 'Mae'], 'Use only evidenced changes.']);
    await modelChooses(page, 'tracker diagnostics');
    const status = await ask('Why isn\'t my tracker updating?');
    expect(status.trackerStatus).toMatchObject({ linked: true, latestMessage: 0 });
    expect(status.extensionSettings.enabled).toBe(false);
    expect(status.mode).toBe('ask');
    expect(status.history.map(row => row.answer)).toEqual(['Agent result 1', 'Agent result 2']);
    expect(status.tracker).toBeUndefined();
    expect(status.passages).toBeUndefined();
    expect(status.current).toBeUndefined();
    expect(JSON.stringify(status)).not.toMatch(/castPrompt|Mae|should we cook/);
    let instruction;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        instruction = route.request().postDataJSON().messages[0].content;
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: '{"present":null,"castEvidence":null}' } }] } });
    });
    await page.evaluate(async () => {
        const tracker = await import('/scripts/chlolirium/story-tracker/chronicle.js');
        const { chat } = await import('/script.js');
        chat.push({ name: 'Reader', is_user: true, mes: 'I sat down.' }, { name: 'Mae', mes: 'Mae opened the door.' });
        tracker.changeTrackerOptions({ enabled: true, includePreset: false, features: { timeline: false, cast: true, thoughts: false, bonds: false } });
        tracker.updateStoryNow();
    });
    await expect.poll(() => instruction).toContain(rules);
    expect(instruction).toContain('Use only evidenced changes.');
});

for (const width of [1440, 390]) {
    test('Damon personal memory survives Clear and restart, stays private and can be forgotten at ' + width, async ({ page }) => {
        test.setTimeout(145_000);
        await page.setViewportSize({ width, height: 860 });
        const { ask, panel } = await agentFixture(page, () => ({}));
        const drawer = page.locator('#damon-settings');
        const personal = drawer.locator('#damon-personal');
        const close = drawer.getByLabel('Close assistant settings');
        const shortcut = panel.locator('#damon-memory');
        const request = 'Remember that I prefer light edits to my prose.';
        await panel.getByLabel('Ask Damon').fill(request);
        await panel.getByLabel('Send to assistant').click();
        await expect(shortcut).toHaveAttribute('data-pending', '');
        const before = await ask('Any advice?');
        expect(before.history).toEqual([{ question: request, answer: 'Review this suggestion in Memory before I use it.' }]);
        expect(before.personalMemory).toBeUndefined();
        await shortcut.click();
        await expect(drawer.locator('[data-section=personal]')).toHaveAttribute('aria-pressed', 'true');
        await expectDrawerCard(personal.locator('details').first());
        await personal.getByRole('button', { name: 'Approve', exact: true }).click();
        await expect(shortcut).not.toHaveAttribute('data-pending');
        await personal.getByRole('button', { name: 'Pin', exact: true }).click();
        await expect(personal.getByText('Unpin', { exact: true })).toBeVisible();
        const search = personal.getByLabel('Search memories');
        await search.fill('colour');
        await expect(personal.getByText('No matching memories.')).toBeVisible();
        await search.fill('prose');
        await personal.getByText('Edit', { exact: true }).click();
        const text = 'Preserve my wording in translations.';
        await personal.locator('article').getByLabel('Preference', { exact: true }).fill(text);
        await personal.locator('article').getByText('Save memory').click();
        await expect(personal.getByText('No matching memories.')).toBeVisible();
        await search.fill('');
        await expect(personal.getByText(text, { exact: true })).toBeVisible();
        await close.click();
        page.once('dialog', dialog => dialog.accept());
        await panel.locator('#damon-clear').click();
        await expect(panel.locator('#damon-clear')).toBeHidden();
        await page.goto('about:blank');
        await stopServer();
        await startServer();
        await page.goto(url);
        await openChat(page);
        await openDamon(page);
        const after = await ask('Starting fresh');
        expect(after.history).toEqual([]);
        expect(after.personalMemory).toEqual([{ text, category: 'writing' }]);
        await expect(panel.getByLabel('Current context')).toBeEnabled();
        await expect(panel.getByLabel('Ask Damon')).toBeVisible();
        expect((await ask('Review my prose.')).personalMemory).toEqual(after.personalMemory);
        await shortcut.click();
        await personal.getByRole('checkbox', { name: 'Select ' + text }).check();
        page.once('dialog', dialog => dialog.accept());
        await personal.getByText('Forget selected', { exact: false }).click();
        await expect(personal.getByText(/No memories here/)).toBeVisible();
        await close.click();
        expect((await ask('What do you recall?')).personalMemory).toBeUndefined();
    });
}

test('Damon memory settings control learning and leave roleplay prompts alone', async ({ page }) => {
    test.setTimeout(120_000);
    const { ask, panel } = await agentFixture(page, () => ({}));
    const drawer = page.locator('#damon-settings');
    const personal = drawer.locator('#damon-personal');
    const shortcut = panel.locator('#damon-memory');
    const close = drawer.getByLabel('Close assistant settings');
    await shortcut.click();
    await expect(personal.getByLabel('Learning mode')).toHaveValue('review');
    await personal.getByLabel('Learning mode').selectOption('auto');
    await personal.getByLabel('Maximum memory context in tokens').fill('320');
    await personal.getByText('Save memory settings').click();
    await expect(personal.getByText('Personal memory · Automatic')).toBeVisible();
    await close.click();
    const text = 'I prefer unobtrusive annotations.';
    await ask(text);
    expect((await ask('How should I annotate this?')).personalMemory).toEqual([{ text, category: 'personal' }]);
    await ask('Please keep my sentence rhythm.');
    await ask('Keep my sentence rhythm.');
    await shortcut.click();
    await expect(personal.getByText('Learned corrections · 1')).toBeVisible();
    await expect(personal.getByLabel('Maximum memory context in tokens')).toHaveValue('320');
    await personal.getByLabel('Enable personal memory').uncheck();
    await personal.getByText('Save memory settings').click();
    await expect(personal.getByText('Personal memory · Off')).toBeVisible();
    await close.click();
    expect((await ask('Are you there?')).personalMemory).toBeUndefined();
    await shortcut.click();
    await personal.getByLabel('Enable personal memory').check();
    await personal.getByLabel('Learning mode').selectOption('explicit');
    await personal.getByText('Save memory settings').click();
    await expect(personal.getByText('Personal memory · Explicit only')).toBeVisible();
    await close.click();
    await ask('I prefer soft colours.');
    expect((await ask('Anything else?')).personalMemory).toHaveLength(2);
    let roleplay;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        roleplay = route.request().postDataJSON();
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'A new day.' } }] } });
    });
    await reply(page, 'We could make coffee.');
    expect(roleplay.model).toBe('qa/roleplay');
    expect(JSON.stringify(roleplay)).not.toContain('unobtrusive annotations');
    await shortcut.click();
    page.once('dialog', dialog => dialog.accept());
    await personal.getByText('Clear personal memory').click();
    await expect(personal.getByText(/No memories here/)).toBeVisible();
    await close.click();
    await expect(panel.getByText(text, { exact: true })).toBeVisible();
});

for (const width of [1440, 390]) {
    test('Damon cross-checks nine linked chapters with a named Lorebook and opens a verified scene at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await checkReview(page);
    });
}

async function checkReview(page) {
    test.setTimeout(150_000);
    const archive = path.join(dataRoot, 'default-user', 'chats', 'archivist');
    const files = Array.from({ length: 9 }, (_, i) => 'Chapter 0' + (i + 1) + '.jsonl');
    const scope = { file: files[8], avatar: 'archivist.png', automatic: 'words', links: [] };
    for (const [i, file] of files.entries()) {
        const chat_metadata = { integrity: 'orchard-' + i };
        if (file === scope.file) chat_metadata.chloRecall = scope;
        const text = 'Scene ' + (i + 1) + '. ' + 'Apple picking. '.repeat(4500);
        const rows = [{ user_name: 'Reader', character_name: 'Archivist', chat_metadata },
            { name: 'Archivist', mes: text }, ...[1, 2, 3].map(n => ({ name: 'Reader', is_user: true, mes: 'Extra message ' + n }))];
        await writeFile(path.join(archive, file), rows.map(row => JSON.stringify(row)).join('\n'));
        if (file !== scope.file) scope.links.push({ file, identity: (await readRecallChat(archive, file)).ids[0] });
    }
    await openChat(page, 'Chapter 09');
    await page.evaluate(async () => {
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.openai_max_context = 96000;
    });
    const steps = [];
    const panel = await openDamon(page);
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const input = JSON.parse(route.request().postDataJSON().messages.at(-1).content);
        steps.push(input);
        if (steps.length === 10) return route.abort();
        const ref = { file: input.passages?.[0].file ?? files[1], index: 0 };
        const answer = input.stage === 'section' ? 'Finding from ' + ref.file : 'Checked the orchard';
        const citations = input.passages?.map(({ file, index }) => ({ file, index })) ?? input.evidence ?? [];
        const content = JSON.stringify({ answer, citations });
        return route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
    });
    await modelChooses(page, { tool: 'books', scope: 'chapters' });
    await panel.getByLabel('Ask Damon').fill('Read all nine chapters and compare the flashbacks against the Orchard lorebook. Give recommendations only.');
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.getByText('9 of 9 parts saved')).toBeVisible({ timeout: 30000 });
    await page.reload();
    await openChat(page, 'Chapter 09');
    await page.evaluate(async () => {
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.openai_max_context = 96000;
    });
    await openDamon(page);
    await panel.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(panel.locator('.mw-answer')).toHaveText('Checked the orchard', { timeout: 30000 });
    expect(steps).toHaveLength(11);
    expect(steps.slice(0, -2).map(step => step.passages[0].file)).toEqual(files);
    await expect(panel.locator('#damon-resume')).toHaveCount(0);
    expect(steps.at(-1)).toMatchObject({ stage: 'tool-books', notes: files.map(file => 'Finding from ' + file), books: [{ book: 'Orchard' }] });
    await page.reload();
    await openChat(page, 'Chapter 09');
    await openDamon(page);
    const reads = [];
    page.on('request', request => {
        if (/\/(?:worldinfo\/get|recall\/(?:search|story-catalog|story-read|transcript))$/.test(request.url())) reads.push(request.url());
    });
    const send = async question => {
        await panel.getByLabel('Ask Damon').fill(question);
        await panel.getByLabel('Send to assistant').click();
    };
    await send('Before we proceed, could you confirm whether you reviewed all nine chapters in their entirety during your previous analysis? Your clickable source references stop at Chapter 5, although your written analysis references Chapters 6–9 as well. Please clarify whether this is simply a citation display limitation. Do not repeat the analysis or reread the chapters.');
    await expect(panel.locator('.mw-answer').last()).toContainText('9 full chapters');
    await expect(panel.locator('.mw-answer').last()).toContainText('Chapter 09');
    expect(steps).toHaveLength(11);
    // A completed review remains available to a newly selected connection.
    await chooseDamonConnection(page, panel, 'memory');
    await panel.getByText('Review details', { exact: true }).click();
    await panel.getByText('Reading history · 11').click();
    await expect(panel.locator('.damon-research')).toContainText('Chapter 09 · #0');
    await panel.getByText('Orchard · 2').click();
    await expect(panel.locator('.damon-research')).toContainText('#0 · Gift');
    await panel.getByText('Saved findings · 9').click();
    await expect(panel.getByText('Finding from Chapter 09.jsonl', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Ask about this review' }).click();
    await expect(panel.locator('#damon-context')).toContainText('Saved review only');
    await send('Which findings matter most in Chapters 6–8?');
    await expect(panel.locator('.mw-answer')).toHaveCount(3);
    expect(steps).toHaveLength(12);
    expect(steps.at(-1)).toMatchObject({ stage: 'followup', mode: 'ask', awareness: { since: { connectionChanged: true } }, review: { answer: 'Checked the orchard',
        notes: files.map(file => ({ answer: 'Finding from ' + file })) } });
    expect(JSON.stringify(steps.at(-1))).not.toMatch(/Apple picking|left behind/);
    await modelChooses(page, 'saved review');
    await send('Explain your findings from Chapter 7. Do not reread the chapters.');
    await expect(panel.locator('.mw-answer')).toHaveCount(4);
    expect(steps).toHaveLength(13);
    expect(steps.at(-1).stage).toBe('followup');
    expect(steps.at(-1).history.map(row => row.question)).toContain('Which findings matter most in Chapters 6–8?');
    expect(steps.at(-1).history[0].question).toContain('Read all nine chapters');
    expect(reads).toEqual([]);
    await panel.getByText('Citations · 36', { exact: true }).click();
    await expect(panel.locator('.damon-cites button')).toHaveCount(36);
    await panel.getByRole('button', { name: 'Chapter 09 · #0', exact: true }).click();
    await expect(page.locator('#mw-details')).toContainText('Scene 9.');
}

for (const width of [1440, 390]) {
    test('Damon separates self questions, reminder evidence and bounded verification at ' + width, async ({ page }) => {
        test.setTimeout(155_000);
        await page.setViewportSize({ width, height: 860 });
        const archive = path.join(dataRoot, 'default-user', 'chats', 'archivist');
        const scope = { file: 'Chapter 09.jsonl', avatar: 'archivist.png', automatic: 'words', links: [] };
        for (let n = 1; n <= 9; n++) {
            const file = 'Chapter 0' + n + '.jsonl';
            const chat_metadata = { integrity: 'recollection-' + n };
            if (n === 9) chat_metadata.chloRecall = scope;
            const rows = [{ user_name: 'Reader', character_name: 'Archivist', chat_metadata },
                { name: 'Archivist', mes: 'Private chapter ' + n + '. The blue tin belonged to an old friend.' }];
            await writeFile(path.join(archive, file), rows.map(row => JSON.stringify(row)).join('\n'));
            if (n < 9) scope.links.push({ file, identity: (await readRecallChat(archive, file)).ids[0] });
        }
        await openChat(page, 'Chapter 09');
        await page.evaluate(async () => {
            const { characters, this_chid, chat_metadata } = await import('/script.js');
            const { power_user } = await import('/scripts/power-user.js');
            power_user.persona_description = 'Private persona biography';
            characters[this_chid].description = 'Private character biography';
            chat_metadata.chloMemory = { flashbook: 'Orchard' };
        });
        const { panel, ask, inputs } = await agentFixture(page, input => {
            if (input.memoryKind) return { lookup: 'linked excerpts', answer: input.availableLookup ? 'Saved finding' : 'Verified.' };
            return { findings: [] };
        });
        const reads = [];
        page.on('request', request => {
            if (/\/(?:worldinfo\/get|recall\/(?:search|story-catalog|story-read|transcript))$/.test(request.url())) reads.push(request.url());
        });
        await modelChooses(page, 'help');
        const info = await ask('Damon, is there anything about the chat or the front end that you don’t understand? Is there something you’re missing, failing to grasp, unable to remember, or perhaps something whose inner workings you don’t quite understand?');
        expect(info.stage).toBe('tool-frontend');
        expect(info.awareness).toMatchObject({ linkedChapters: 8, excerpts: 0, recentMessages: 0, profiles: 0 });
        expect(info.guide.Conversation).toContain('continues until cleared');
        expect(JSON.stringify(info)).not.toMatch(/Private (?:persona|character|chapter)|Orchard/);
        expect(reads).toEqual([]);
        const log = panel.locator('#damon-log');
        const stats = await statistics(page);
        await stats.getByText('Estimated input by source').click();
        await expect(stats).toContainText('Technical guidance');
        await closeDamonSettings(page, width === 390 ? 'phone' : 'desktop');
        const send = async text => {
            await panel.getByLabel('Ask Damon').fill(text);
            await panel.getByLabel('Send to assistant').click();
        };
        await send('How many tokens did you use?');
        await expect(log).toContainText('tokens across 2 calls');
        expect(inputs).toHaveLength(1);
        const turn = async text => page.evaluate(async text => {
            const ctx = SillyTavern.getContext();
            ctx.chat.push({ name: 'Author', is_user: true, mes: text });
            await ctx.eventSource.emit(ctx.eventTypes.GENERATION_ENDED);
        }, text);
        const slot = panel.locator('#damon-suggestion');
        await turn('Ordinary present action. '.repeat(24) + 'Remember when you wouldn’t eat? Remember me chasing you around the kitchen with a rice ball?');
        await expect(slot).toBeHidden();
        await turn('I flashed back to the day of the storm. She opened the locked kitchen door and found three small boxes. I ran for the telephone and called my father. He arrived with the key just as the first window broke.');
        await expect(slot).toContainText('three small boxes');
        await send('what scene?');
        await expect(log.locator('.mw-answer').last()).toContainText('three small boxes');
        await expect(slot).toBeHidden();
        await expect(log.locator('.damon-reminder')).toHaveCount(1);
        expect(inputs).toHaveLength(1);
        page.once('dialog', dialog => dialog.accept());
        await log.getByText('Check flashback').click();
        await expect(log).toContainText('Excerpt from #');
        await expect(log.locator('.from-user').last()).toHaveText('Check flashback');
        await expect(log.getByRole('button', { name: 'Check flashback' })).toHaveCount(0);
        await expect(log.locator('.damon-reminder')).toHaveCount(1);
        expect(inputs.at(-1).passages).toHaveLength(1);
        expect(inputs.at(-1).history.at(-1).question).toBe('what scene?');
        expect(inputs.at(-1).history.at(-1).reminders[0].preview).toContain('three small boxes');
        expect(JSON.stringify(inputs.at(-1))).not.toMatch(/rice ball|Private chapter/);
        await modelChooses(page, 'recall');
        await send('Do you remember what happened with the blue tin?');
        await expect(log).toContainText('Verified.');
        expect(inputs).toHaveLength(4);
        expect(inputs[2].entries.map(row => row.title)).toEqual(['Gift']);
        expect(inputs[2].passages).toEqual([]);
        expect(inputs[3].passages.length).toBeGreaterThan(0);
        expect(inputs[3].passages.length).toBeLessThanOrEqual(3);
        expect(inputs[3].availableLookup).toBeUndefined();
        expect(inputs[3].profiles).toEqual([]);
        await checkReceipt(page, '2 requests');
        await page.evaluate(async () => {
            (await import('/scripts/chlolirium/memory/companion.js')).setCompanion({ verifyRecall: false });
        });
        await modelChooses(page, 'recall');
        await send('Do you remember the blue tin?');
        await expect.poll(() => inputs.length).toBe(5);
        expect(inputs[4].availableLookup).toBeUndefined();
        await expect(log.getByText('Verified.', { exact: true })).toHaveCount(2);
        await turn('Years ago we opened the door of an empty bakery and found a tray of warm cakes on a bench. He took the sign off the window. We left before the owner arrived.');
        await expect(slot).toContainText('bakery');
        await page.evaluate(async () => {
            const ctx = SillyTavern.getContext();
            ctx.chat.at(-1).mes = 'A different swipe.';
            await ctx.eventSource.emit(ctx.eventTypes.MESSAGE_SWIPED, ctx.chat.length - 1);
        });
        await expect(slot).toBeHidden();
        await send('What scene?');
        await expect(log).toContainText('don’t have an active scene reminder');
        expect(inputs).toHaveLength(5);

        // A direct review, with no free-text follow-up first, saves its own prompt.
        await turn('Years ago we opened the door of an empty bakery and found a tray of warm cakes on a bench. He took the sign off the window. We left before the owner arrived.');
        await expect(slot).toContainText('bakery');
        page.once('dialog', dialog => dialog.accept());
        await slot.getByText('Check flashback').click();
        await expect(log.locator('.damon-reminder')).toHaveCount(2);
        await expect(log.locator('.damon-reminder').last()).toContainText('bakery');
        await expect(log.getByRole('button', { name: 'Check flashback' })).toHaveCount(0);
        await expect(slot).toBeHidden();
        expect(inputs).toHaveLength(6);
    });
}

test('Damon answers technical questions over the plan without exposing the active roleplay', async ({ page }) => {
    const calls = [];
    await page.route('**/api/chatgpt-plan/models', route => route.fulfill({ json: { models: [{ id: 'example', name: 'Example', context: 64000 }] } }));
    await page.route('**/api/chatgpt-plan/ask', async route => {
        calls.push(JSON.parse(route.request().postDataJSON().input));
        await route.fulfill({ json: { text: JSON.stringify({ answer: 'Guide response' }),
            usage: { prompt_tokens: 1211, completion_tokens: 44, total_tokens: 1255 } } });
    });
    await page.evaluate(async () => {
        const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
        const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
        const session = recallSession();
        await syncAssistant(session, 'load');
        await syncAssistant(session, 'choose', { plan: { id: 'trial', model: 'example', name: 'Example' } });
    });
    const panel = await openDamon(page);
    await modelChooses(page, 'help');
    await panel.getByLabel('Ask Damon').fill('How does your memory work in this chat?');
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.locator('.mw-answer')).toHaveText('Guide response');
    expect(calls).toHaveLength(1);
    expect(calls[0].awareness).toMatchObject({ recentMessages: 0, profiles: 0, excerpts: 0 });
    expect(calls[0].guide).toHaveProperty('Conversation');
    expect(JSON.stringify(calls[0])).not.toContain('should we cook');
    await expect(panel).not.toContainText('1 request ·');
    const stats = await statistics(page);
    await expect(stats.getByText(/2 requests · 1.355 tokens/)).toBeVisible();
    await expect(stats.getByText(/Input · 1.301 .*Output · 54/)).toBeVisible();
    await closeDamonSettings(page);
    await page.evaluate(async () => {
        const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
        const home = { frontend: true, metadata: {} };
        await syncAssistant(home, 'load');
        if (home.assistant.plan?.model !== 'example') throw new Error('Damon lost the shared plan when leaving the chapter.');
        await syncAssistant(home, 'choose', { plan: { id: 'trial', model: 'second', name: 'Another reader', effort: 'high' } });
        await (await import('/script.js')).closeCurrentChat();
    });
    await expect(panel.getByLabel('Current context')).toHaveText('Home');
    await panel.getByLabel('Ask Damon').fill('Can you see my earlier message?');
    await panel.getByLabel('Send to assistant').click();
    await expect(panel.locator('.mw-answer')).toHaveCount(2);
    expect(calls[1].history).toEqual([{ question: 'How does your memory work in this chat?', answer: 'Guide response' }]);
    expect(calls[1].awareness.viewChanges).toEqual([{ from: 1, view: 'Character chat' }]);
    expect(calls[1].awareness.since).toMatchObject({ viewChanged: true, connectionChanged: false,
        changed: { model: ['example', 'second'], reasoning: ['default', 'high'] }, entered: [1] });
    expect(JSON.stringify(calls[1])).not.toMatch(/should we cook|Orchard/);
    expect(requests).toHaveLength(0);
});

async function chooseDamonConnection(page, panel, route) {
    await panel.locator('[data-mw=assistant-model]').click();
    const settings = page.locator('#damon-settings');
    await settings.getByLabel('Assistant connection').selectOption(route);
    await settings.getByText('Use for all Damon conversations').click();
    await expect(settings).toBeHidden();
}

for (const width of [1440, 390]) {
    test('Frontend Damon carries the conversation from Astra to Claude and back at ' + width, async ({ page }) => {
        test.setTimeout(155_000);
        await page.setViewportSize({ width, height: 860 });
        await page.evaluate(() => {
            SillyTavern.getContext().extensionSettings.connectionManager.profiles.push({
                id: 'claude-profile', name: 'Claude', model: 'anthropic/claude', mode: 'cc', api: 'openrouter',
            });
        });
        await page.route('**/api/chatgpt-plan/accounts', route => route.fulfill({ json: {
            accounts: [{ id: 'plan-id', signedIn: true, enabled: true, label: 'Reader' }],
        } }));
        await page.route('**/api/chatgpt-plan/models', route => route.fulfill({ json: {
            models: [{ id: 'gpt-6.3-astra', name: 'Astra', context: 64000 }],
        } }));
        const calls = [];
        await page.route('**/api/chatgpt-plan/ask', route => {
            const { input, model } = route.request().postDataJSON();
            calls.push({ model, data: JSON.parse(input) });
            return route.fulfill({ json: { text: JSON.stringify({ answer: 'Astra reply ' + calls.length }) } });
        });
        await page.route('**/api/backends/chat-completions/generate', route => {
            const { messages, model } = route.request().postDataJSON();
            calls.push({ model, data: JSON.parse(messages.at(-1).content) });
            const content = JSON.stringify({ answer: 'Claude reply' });
            return route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
        });
        const panel = await openDamon(page);
        const ask = async (question, answer) => {
            await panel.getByLabel('Ask Damon').fill(question);
            await panel.getByLabel('Send to assistant').click();
            await expect(panel.locator('.mw-answer').last()).toHaveText(answer);
            return { question, answer };
        };
        const astra = 'chatgpt-plan:plan-id:gpt-6.3-astra';
        await chooseDamonConnection(page, panel, astra);
        const first = await ask('Let’s call our project Lantern.', 'Astra reply 1');
        await openChat(page);
        await expect(panel.getByLabel('Current context')).toHaveText('Chapter 03');
        await chooseDamonConnection(page, panel, 'claude-profile');
        const second = await ask('What did we call our project?', 'Claude reply');
        expect(calls[1].data.history).toEqual([first]);
        expect(calls[1].data.awareness).toMatchObject({ historyOmissions: {}, historyPositions: [1],
            since: { connectionChanged: true, viewChanged: true, entered: [1], left: [] } });
        await chooseDamonConnection(page, panel, astra);
        const third = await ask('Can you see our earlier messages?', 'Astra reply 3');
        expect(calls.map(call => call.model)).toEqual(['gpt-6.3-astra', 'anthropic/claude', 'gpt-6.3-astra']);
        expect(calls[2].data.history).toEqual([first, second]);
        expect(calls[2].data.awareness).toMatchObject({ historyOmissions: {}, historyPositions: [1, 2],
            since: { connectionChanged: true, viewChanged: false, entered: [2], left: [] } });
        await page.reload();
        await waitForHome(page);
        await openDamon(page);
        await expect(panel.getByLabel('Current context')).toHaveText('Home');
        const local = await ask('Where are we?', 'Home · review');
        expect(calls).toHaveLength(3);
        await ask('What did I just ask you?', 'Astra reply 4');
        expect(calls[3].data.history).toEqual([first, second, third, local]);
        expect(calls[3].data.awareness).toMatchObject({ historyOmissions: {}, historyPositions: [1, 2, 3, 4],
            since: { connectionChanged: false, viewChanged: true, entered: [3, 4], left: [] } });
        expect(JSON.stringify(calls)).not.toMatch(/plan-id|claude-profile|should we cook/);
    });
}

for (const width of [1440, 390]) {
    test('Frontend Damon compares repeated questions and reads the scene only on demand at ' + width, async ({ page }) => {
        test.setTimeout(155_000);
        await page.setViewportSize({ width, height: 860 });
        const { ask, inputs, panel } = await agentFixture(page, input => {
            if (input.question === 'What are we cooking?' && !input.readResult) return { lookup: 'recent scene' };
            if (input.readResult) return { answer: 'I checked the scene.', lookup: 'recent scene', proposal: { draft: 'Unexpected' } };
            return {};
        });
        const first = await ask('How are you feeling?');
        expect(first.awareness.screen.view).toBe('Home');
        expect(first.awareness.since.baseline).toBeTruthy();
        const drawer = await openDamonSettings(page);
        await drawer.getByLabel('Context per request').selectOption('custom');
        await drawer.getByLabel('Assistant context in tokens').fill('32000');
        await drawer.getByText('Save context').click();
        await expect(drawer.getByText('Context saved')).toBeVisible();
        await drawer.getByLabel('Close assistant settings').click();
        await expect(drawer).toBeHidden();
        await openChat(page);
        await expect(panel.getByLabel('Current context')).toHaveText('Chapter 03');
        const repeated = await ask(first.question);
        expect(repeated.awareness.screen).toMatchObject({ view: 'Character chat', story: 'Chapter 03' });
        expect(repeated.awareness.since).toMatchObject({ viewChanged: true, connectionChanged: false,
            changed: { view: ['Home', 'Character chat'], context: ['auto', 32000] }, entered: [1], left: [] });
        expect(repeated.history).toEqual([{ question: first.question, answer: 'Agent result 1' }]);
        const reads = [];
        page.on('request', request => {
            if (/\/(?:worldinfo\/get|recall\/(?:search|story-catalog|story-read|transcript))$/.test(request.url())) reads.push(request.url());
        });
        const weather = await ask('What’s the weather like up there?');
        expect(weather.awareness.since).toMatchObject({ viewChanged: false, entered: [2], left: [] });
        expect(weather.awareness.recentMessages).toBe(0);
        expect(JSON.stringify(weather)).not.toContain('should we cook');
        expect(reads).toEqual([]);
        expect(inputs).toHaveLength(3);
        await panel.getByLabel('Ask Damon').fill('What are we cooking?');
        await panel.getByLabel('Send to assistant').click();
        await expect(panel.getByText('I checked the scene.')).toBeVisible();
        expect(inputs).toHaveLength(5);
        expect(inputs[3].availableReads).toContain('recent scene');
        expect(inputs[3].recent).toBeUndefined();
        expect(inputs[4].mode).toBe('ask');
        expect(inputs[4].availableReads).not.toContain('recent scene');
        expect(inputs[4].awareness.recentMessages).toBe(1);
        expect(inputs[4].recent[0].text).toContain('should we cook');
        await expect(panel.getByText('Unexpected')).toHaveCount(0);
        const audit = await ask('Can you see all the messages?');
        expect(audit.history.map(row => row.question)).toEqual([first.question, first.question, weather.question, 'What are we cooking?']);
        expect(audit.awareness.since.entered).toEqual([4]);
        expect(JSON.stringify(audit)).not.toContain('should we cook');
        expect(reads).toEqual([]);
        const log = panel.locator('#damon-log');
        await expect(log).not.toContainText('Since the previous request');
        const stats = await statistics(page);
        await stats.getByLabel('Exchange').selectOption('1');
        await stats.getByText('Since the previous request', { exact: true }).click();
        await expect(stats.getByText('Context · auto → 32000')).toBeVisible();
    });
}

test('Frontend Damon can display and send more than thirty exchanges and trim only the sent copy', async ({ page }) => {
    test.setTimeout(165_000);
    await page.evaluate(async () => {
        const { syncAssistant } = await import('/scripts/chlolirium/memory/assistant-state.js');
        const { oai_settings, getChatCompletionModel } = await import('/scripts/openai.js');
        const session = { frontend: true, metadata: {} };
        await syncAssistant(session, 'load');
        await syncAssistant(session, 'context', { contextTokens: 32000 });
        for (let i = 1; i <= 42; i++) {
            await syncAssistant(session, 'append', { reply: {
                question: 'Saved #' + i, answer: 'Short answer. '.repeat(24), sources: [],
                receipt: { provider: oai_settings.chat_completion_source, route: '', requested: getChatCompletionModel(), topic: i % 2 ? 'story' : 'general' },
            } });
        }
    });
    await page.reload();
    await waitForHome(page);
    const { ask, panel } = await agentFixture(page, () => ({}));
    const input = await ask('What can you see?');
    expect(input.history).toHaveLength(42);
    expect(input.awareness.historyPositions).toEqual(['1-42']);
    await panel.getByRole('button', { name: 'Show earlier exchanges' }).click();
    await expect(panel.getByText('Saved #1', { exact: true })).toBeVisible();
    const settings = await openDamonSettings(page);
    await settings.getByLabel('Assistant context in tokens').fill('4096');
    await settings.getByText('Save context').click();
    await expect(settings.getByText('Context saved')).toBeVisible();
    await settings.getByLabel('Close assistant settings').click();
    await expect(settings).toBeHidden();
    const trimmed = await ask('How are you?');
    expect(trimmed.awareness.retainedExchanges).toBe(43);
    expect(trimmed.history.length).toBeLessThan(42);
    expect(trimmed.awareness.since.left).toEqual(trimmed.awareness.historyOmissions.budget);
    expect(trimmed.awareness.exchangesIncluded).toEqual(trimmed.history.length);
    expect(trimmed.history.at(-1).question).toBe(input.question);
    await expect(panel.getByText('Saved #1', { exact: true })).toBeVisible();
});

for (const width of [1440, 390]) {
    test('Frontend Damon discovers controls, extensions and chats from conversation at ' + width, async ({ page }) => {
        test.setTimeout(155_000);
        await page.setViewportSize({ width, height: 860 });
        const { ask, inputs, panel } = await agentFixture(page, input => {
            if (input.question === 'Check the one about the ceremony.' && !input.readResult) return { lookup: 'read chat', title: 'Alternate Timeline' };
            if (input.question === 'Find the alternate version and check it for me.') {
                if (!input.readResult) return { lookup: 'saved chat titles' };
                if (input.readResult === 'saved chat titles') return { lookup: 'read chat', title: 'Alternate Timeline' };
            }
            return {};
        });
        await page.evaluate(() => {
            const panel = document.createElement('section');
            panel.setAttribute('role', 'dialog');
            panel.setAttribute('aria-label', 'Expansion preferences');
            panel.style.cssText = 'position:fixed;top:50px;left:5px;width:50px;pointer-events:none';
            panel.innerHTML = '<input aria-label="Status lights" type="checkbox" checked><input aria-label="Password" type="password" value="TESTSECRET"><textarea>MYDRAFT</textarea>';
            document.body.append(panel);
        });
        await modelChooses(page, { lookup: 'interface' });
        const ui = await ask('Which controls are on my screen?');
        expect(ui.awareness.screen.openPanels).toContain('Expansion preferences');
        const drawer = ui.awareness.frontend.drawers.find(row => row.name === 'Expansion preferences');
        expect(drawer.controls).toContainEqual({ title: 'Status lights', state: true });
        expect(JSON.stringify(ui)).not.toMatch(/TESTSECRET|MYDRAFT/);
        await page.locator('[aria-label="Expansion preferences"]').evaluate(node => node.remove());
        await modelChooses(page, { lookup: 'interface' });
        const ext = await ask('Which expansions do I have?');
        expect(ext.awareness.frontend.extensions.editable).toContain('Guided Generations');
        expect(ext.awareness.since.changed.openPanels[0]).toContain('Expansion preferences');
        await modelChooses(page, { lookup: 'saved chat titles' });
        const list = await ask('List my saved chats.');
        expect(list.savedChats.characters.flatMap(row => row.titles)).toContain('Alternate Timeline');
        expect(JSON.stringify(list)).not.toContain('formal ceremony');
        await panel.getByLabel('Ask Damon').fill('Check the one about the ceremony.');
        await panel.getByLabel('Send to assistant').click();
        await expect(panel.getByText('Agent result 5', { exact: true })).toBeVisible();
        expect(inputs[4].history).toHaveLength(3);
        expect(inputs[4].passages.map(row => row.text)).toEqual(['The lingonberry cookies were part of a formal ceremony.']);
        await openChat(page);
        await modelChooses(page, { lookup: 'read chat' });
        const live = await ask('Read this entire chat.');
        expect(live.passages[0].text).toContain('should we cook');
        expect(live.history).toHaveLength(4);
        await modelChooses(page, 'books');
        const expanded = await ask('Expand the Orchard lorebook entry with more detail.');
        expect(expanded.stage).toBe('tool-books');
        expect(expanded.books[0].book).toBe('Orchard');
        expect(expanded.history).toHaveLength(5);
        await modelChooses(page, { tool: 'books', scope: 'saved' });
        const mixed = await ask('Read the Alternate Timeline chat and expand the Orchard lorebook entry.');
        expect(mixed.books[0].book).toBe('Orchard');
        expect(mixed.passages[0].text).toContain('formal ceremony');
        expect(mixed.recent).toBeUndefined();
        expect(mixed.profiles).toBeUndefined();
        const before = inputs.length;
        await panel.getByLabel('Ask Damon').fill('Find the alternate version and check it for me.');
        await panel.getByLabel('Send to assistant').click();
        await expect(panel.getByText('Agent result ' + (before + 3), { exact: true })).toBeVisible();
        const [start, catalog, read] = inputs.slice(before);
        expect(catalog.availableReads).toContain('read chat');
        expect(catalog.availableReads).not.toContain('saved chat titles');
        expect(catalog.savedChats.characters.flatMap(row => row.titles)).toContain('Alternate Timeline');
        expect(read.passages[0].text).toContain('formal ceremony');
        expect(read.savedChats).toBeUndefined();
        expect(read.availableReads).toBeUndefined();
        expect(read.history).toEqual(start.history);
        await modelChooses(page, 'help');
        await ask('Where can I find Extensions?');
        await panel.getByRole('button', { name: 'Open Extensions', exact: true }).click();
        await expect(page.locator('#rm_extensions_block')).toBeVisible();
    });
}

test('Frontend Damon can read saved group chats without changing the open view', async ({ page }) => {
    const { ask } = await agentFixture(page, () => ({}));
    await page.evaluate(async () => {
        const { groups } = await import('/scripts/group-chats.js');
        groups.push({ id: 'group-one', name: 'Study Club', chats: ['Club Diary'], chat_id: 'Club Diary', members: [] });
    });
    await page.route('**/api/chats/group/get', route => route.fulfill({ json: [
        { chat_metadata: { private: 'group metadata' } },
        { name: 'Author', is_user: true, mes: 'The first group message.' },
        { name: 'Guest', mes: 'The last group message.' },
    ] }));
    await modelChooses(page, 'saved chat');
    const saved = await ask('Read the Study Club group chat.');
    expect(saved.awareness.screen.view).toBe('Home');
    expect(saved.passages.map(row => row.text)).toEqual(['The first group message.', 'The last group message.']);
    expect(JSON.stringify(saved)).not.toContain('group metadata');
});
