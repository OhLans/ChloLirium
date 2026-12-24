import { dismissTool, openTool } from './frontent-test-utils.js';
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const line = 'The keeper said that he would wait.';
const replacement = 'I said that I would wait.';
const firstText = 'Past the closed window. ' + line + ' The sky was still gray.';
const originalAlternate = 'This is another reply, not the one being edited.';
const toJsonl = rows => rows.map(row => JSON.stringify(row)).join('\n');

let dataRoot, server, url, requests, chapter, original, rejectedBatch;

test.beforeEach(async ({ page }) => {
    test.setTimeout(75_000);
    page.setDefaultTimeout(9000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-chat-editor-'));
    const user = path.join(dataRoot, 'default-user');
    for (const dir of ['characters', 'chats/keeper', 'OpenAI Settings']) await mkdir(path.join(user, dir), { recursive: true });
    await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', 'keeper.png'));
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.main_api = 'openai';
    settings.oai_settings.openai_max_tokens = 18_000;
    settings.oai_settings.temp_openai = 0.9;
    settings.extension_settings.connectionManager = {
        selectedProfile: '',
        profiles: [
            { id: 'editor-qa', name: 'Editing model', mode: 'cc', api: 'openrouter', model: 'qa/editor', preset: 'Editing parameters' },
            { id: 'editor-no-preset', name: 'Editing model without a preset', mode: 'cc', api: 'openrouter', model: 'qa/editor' },
        ],
    };
    await writeFile(path.join(user, 'settings.json'), JSON.stringify(settings));
    await writeFile(path.join(user, 'OpenAI Settings', 'Editing parameters.json'), JSON.stringify({
        openai_max_tokens: 12_000, temperature: 0.25, openrouter_model: 'wrong-model', chat_completion_source: 'wrong-provider',
        prompts: [{ identifier: 'main', role: 'system', content: 'This roleplay prompt should never go to the editor.' }],
    }));
    chapter = path.join(user, 'chats/keeper/Chapter 7.jsonl');
    const turns = [
        { chat_metadata: { integrity: 'chapter-seven' }, user_name: 'Author', character_name: 'Keeper' },
        { name: 'Author', is_user: true, mes: 'You once said: ' + line },
        { name: 'Keeper', is_user: false, mes: firstText, swipe_id: 1, swipes: [originalAlternate, firstText],
            extra: { reasoning: 'Unsent reasoning' }, swipe_info: [{ extra: {} }, { extra: { reasoning: 'Unsent reasoning' } }] },
        { name: 'System', is_system: true, mes: 'Hidden helper text.' },
        ...Array.from({ length: 10 }, (_, n) => n % 2 === 0
            ? { name: 'Author', is_user: true, mes: 'I heard that before. ' + line }
            : { name: 'Keeper', is_user: false, mes: 'Day ' + n + '. ' + line }),
    ];
    original = toJsonl(turns);
    await writeFile(chapter, original);
    await writeFile(path.join(path.dirname(chapter), 'Second story.jsonl'), toJsonl([
        { chat_metadata: { integrity: 'different-story' } }, { name: 'Keeper', mes: 'A new story.' },
    ]));

    const config = path.join(dataRoot, 'config.yaml');
    await copyFile(path.join(root, 'default/config.yaml'), config);
    const socket = createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    url = 'http://127.0.0.1:' + socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    server = spawn(process.execPath, ['server.js', '--configPath', config, '--dataRoot', dataRoot, '--port', new URL(url).port, '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: root });
    let log = '';
    for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => { log = (log + chunk).slice(-6000); });
    for (let i = 0; ; i++) {
        if (i === 400 || server.exitCode !== null) throw new Error(log);
        try { if ((await fetch(url + '/csrf-token')).ok) break; } catch { /* Starting. */ }
        await delay(100);
    }

    requests = [];
    rejectedBatch = false;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const payload = route.request().postDataJSON();
        const input = JSON.parse(payload.messages.find(message => message.role === 'user').content);
        requests.push({ ...input, model: payload.model, provider: payload.chat_completion_source, messages: payload.messages,
            limit: payload.max_tokens, temperature: payload.temperature });
        if (input.instruction === 'Review this reply without changes'
            || (input.instruction === 'Review both batches' && input.editable[0].message === 1)) {
            await route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { content: '{"edits":[],"uncertain":[]}' } }] } });
            return;
        }
        if (input.instruction === 'Review a dense chat' && input.editable.length > 2) {
            // The provider may return valid looking JSON that is still incomplete.
            const edits = [{ id: input.editable[0].id, before: line, after: 'Unfinished replacement.' }];
            await route.fulfill({ json: { choices: [{ message: { content: JSON.stringify({ edits }) }, finish_reason: 'length' }] } });
            return;
        }
        if (input.instruction === 'Review a dense chat' && input.editable.some(entry => entry.message === 6)) {
            await route.fulfill({ json: { choices: [{ message: { content: '{"edits": [' }, finish_reason: 'stop' }] } });
            return;
        }
        if (input.instruction === 'Review this story' && input.editable[0]?.message > 7 && !rejectedBatch) {
            rejectedBatch = true;
            await route.fulfill({ status: 503, json: { error: { message: 'The editing connection is temporarily unavailable.' } } });
            return;
        }
        const edits = input.editable.map(entry => ({ id: entry.id, before: line, after: replacement }));
        if (input.instruction === 'Review my selection') {
            edits.push({ id: input.editable[0].id, before: 'The sky was still gray.', after: 'Outside the highlight.' });
        }
        const answer = JSON.stringify({ edits, uncertain: [] });
        const fence = '```';
        const content = input.instruction === 'Review my selection' ? 'Here are the changes.\n' + fence + 'json\n' + answer + '\n' + fence : answer;
        await route.fulfill({ json: { choices: [{ message: { content }, finish_reason: 'stop' }] } });
    });
    await page.goto(url);
    await openChapter(page, 'Chapter 7');
});

test.afterEach(async () => {
    if (server?.exitCode === null && server.signalCode === null) {
        const done = once(server, 'exit');
        server.kill('SIGTERM');
        await done;
    }
    if (dataRoot) await rm(dataRoot, { recursive: true, force: true });
});

async function openChapter(page, name) {
    await page.evaluate(async name => {
        const { eventSource, event_types } = await import('/scripts/events.js');
        if (!eventSource.autoFireLastArgs.has(event_types.APP_READY)) await new Promise(resolve => eventSource.once(event_types.APP_READY, resolve));
        const ctx = SillyTavern.getContext();
        await ctx.getCharacters();
        const index = ctx.characters.findIndex(card => card.avatar === 'keeper.png');
        if (ctx.characterId !== index) await ctx.selectCharacterById(index, { switchMenu: false });
        await ctx.openCharacterChat(name);
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/chat';
    }, name);
    await expect(page.locator('.splash-screen')).toBeHidden();
}

async function checkSelectedChat(page, phone, title) {
    if (phone) {
        await dismissTool(page);
        await page.locator('.cm-brand').click();
    }
    await expect(page.getByRole('combobox', { name: 'Switch chat' })).toHaveValue(title);
    if (phone) await dismissTool(page);
}

async function editor(page) {
    await openTool(page, 'extensions');
    await page.locator('#rm_extensions_block').getByRole('button', { name: 'Edit with instructions', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Edit with instructions', exact: true });
    await expect(drawer).toBeVisible();
    return drawer;
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const phone = viewport.width === 390;
    test.describe(`${phone ? 'phone' : 'desktop'}`, () => {
        test.use({ viewport, hasTouch: phone, isMobile: phone });

        test('edits a highlighted passage and saves only the approved replacement in the open chat', async ({ page }) => {
            await page.locator('#chat .mes[mesid="1"] .mes_text p').evaluate((p, text) => {
                const node = [...p.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent.includes(text));
                const from = node.textContent.indexOf(text);
                const range = document.createRange();
                range.setStart(node, from);
                range.setEnd(node, from + text.length);
                const selection = document.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
            }, line);
            const panel = await editor(page);
            const box = await panel.boundingBox();
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
            expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
            await expect(panel.getByRole('combobox', { name: 'Text to edit' })).toHaveValue('passage');
            await expect(panel.getByText(/\d+ characters highlighted\./)).toBeVisible();
            await panel.getByLabel('What should change?').fill('Review my selection');
            if (!phone) await panel.getByRole('combobox', { name: 'Editing connection' }).selectOption('editor-qa');
            await panel.getByRole('button', { name: 'Suggest edits' }).click();
            await expect(panel.getByText(/1 suggested change\. 1 could not be matched/)).toBeVisible();
            expect(requests[0]).toMatchObject({
                model: phone ? 'qa/chat' : 'qa/editor',
                provider: 'openrouter',
                limit: phone ? 18_000 : 12_000,
                temperature: phone ? 0.9 : 0.25,
                editable: [{ message: 1, text: line, precedingText: 'Past the closed window. ', followingText: ' The sky was still gray.' }],
            });
            expect(requests[0].messages).toHaveLength(2);
            expect(requests).toHaveLength(1);
            expect(JSON.stringify(requests[0].messages)).not.toContain('This roleplay prompt should never go to the editor.');
            expect(JSON.stringify(requests[0].editable)).not.toContain('Unsent reasoning');
            expect(await readFile(chapter, 'utf8')).toBe(original);
            const existingChats = (await readdir(path.dirname(chapter))).sort();
            await expect(panel.getByRole('button', { name: 'Save changes', exact: true })).toBeDisabled();
            await panel.getByRole('checkbox', { name: /#1/ }).check();
            await panel.getByRole('button', { name: 'Save changes', exact: true }).click();
            await expect(panel).toBeHidden();
            await expect(page.locator('#chat .mes[mesid="1"] .mes_text')).toContainText(replacement);
            await checkSelectedChat(page, phone, 'Chapter 7');
            const edited = (await readFile(chapter, 'utf8')).split('\n').map(line => JSON.parse(line));
            expect(edited[2]).toMatchObject({ mes: firstText.replace(line, replacement), swipes: [originalAlternate, firstText.replace(line, replacement)] });
            expect((await readdir(path.dirname(chapter))).sort()).toEqual(existingChats);
            if (!phone) {
                const backups = path.join(dataRoot, 'default-user', 'backups');
                const priorVersion = (await readdir(backups)).find(file => file.includes('-before-edit-'));
                expect(priorVersion).toBeTruthy();
                expect(await readFile(path.join(backups, priorVersion), 'utf8')).toBe(original);
                const stale = await page.evaluate(async chat => {
                    const { getRequestHeaders } = await import('/script.js');
                    const response = await fetch('/api/chats/save', {
                        method: 'POST', headers: getRequestHeaders(),
                        body: JSON.stringify({ avatar_url: 'keeper.png', file_name: 'Chapter 7', chat }),
                    });
                    return { status: response.status, error: (await response.json()).error };
                }, original.split('\n').map(line => JSON.parse(line)));
                expect(stale).toEqual({ status: 400, error: 'integrity' });
                const saved = page.waitForResponse(response => response.url().endsWith('/api/chats/save') && response.request().method() === 'POST');
                await page.evaluate(async () => {
                    const { saveChatConditional } = await import('/script.js');
                    await saveChatConditional();
                });
                expect((await saved).ok()).toBe(true);
            }
            await openChapter(page, 'Chapter 7');
            await expect(page.locator('#chat .mes[mesid="1"] .mes_text')).toContainText(replacement);
        });
    });
}

test('whole-chat review batches only character replies, resumes after a failed batch, and refuses stale approved text', async ({ page }) => {
    const message = page.locator('#chat .mes[mesid="1"]');
    await message.locator('.extraMesButtonsHint').click();
    await message.getByRole('button', { name: 'Edit with instructions' }).click();
    const panel = page.getByRole('dialog', { name: 'Edit with instructions' });
    await expect(panel.getByLabel('Message numbers')).toHaveValue('1');
    await panel.getByLabel('Message numbers').fill('0, 4–6');
    await panel.getByRole('combobox', { name: 'Editing connection' }).selectOption('editor-no-preset');
    await panel.getByLabel('What should change?').fill('Review these messages');
    await panel.getByRole('button', { name: 'Suggest edits' }).click();
    await expect(panel.getByText('4 suggested changes.')).toBeVisible();
    expect(requests[0].editable.map(item => item.message)).toEqual([0, 4, 5, 6]);
    expect(requests[0]).toMatchObject({ model: 'qa/editor', limit: 18_000, temperature: 0.9 });
    await panel.getByRole('button', { name: 'Start a new review' }).click();
    requests = [];
    await panel.getByRole('combobox', { name: 'Text to edit' }).selectOption('chat');
    await expect(panel.getByRole('combobox', { name: 'Whose messages?' })).toHaveValue('character');
    await panel.getByLabel('What should change?').fill('Review this story');
    await panel.getByRole('button', { name: 'Suggest edits' }).click();
    await expect(panel.getByText(/request failed|temporarily unavailable/i)).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests.map(request => request.editable.map(item => item.message).join(',')).sort()).toEqual(['1,4,6,8', '10,12']);
    const failed = requests.find(request => request.editable[0].message === 10);
    await panel.getByRole('button', { name: 'Continue review' }).click();
    await expect(panel.getByText('6 suggested changes.')).toBeVisible();
    expect(requests.slice(2).map(request => request.editable)).toEqual([failed.editable]);
    await panel.getByRole('button', { name: 'Select all' }).click();
    await expect(panel.getByText('6 of 6 changes selected')).toBeVisible();
    await panel.getByRole('checkbox', { name: /#4/ }).uncheck();
    await expect(panel.getByText('5 of 6 changes selected')).toBeVisible();

    const changed = original.replace('Day 9. ' + line, 'The next morning. ' + line);
    await writeFile(chapter, changed);
    await panel.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(panel.getByText(/saved chat changed/)).toBeVisible();
    expect(await readFile(chapter, 'utf8')).toBe(changed);
    await openChapter(page, 'Second story');
    await expect(panel).toBeHidden();
});

test('a cutoff or unreadable answer splits only its batch, and skipping keeps completed suggestions', async ({ page }) => {
    const panel = await editor(page);
    await panel.getByRole('combobox', { name: 'Text to edit' }).selectOption('chat');
    await panel.getByLabel('What should change?').fill('Review a dense chat');
    await panel.getByRole('button', { name: 'Suggest edits' }).click();
    await expect(panel.getByRole('status')).toContainText('didn’t give usable changes for message #6');
    await expect(panel.getByRole('checkbox', { name: /^#1\b/ })).toBeVisible();
    await expect(panel.getByRole('checkbox', { name: /^#10\b/ })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Continue review' })).toBeHidden();
    await panel.getByRole('button', { name: 'Skip this batch' }).click();
    await expect(panel.getByRole('status')).toContainText('5 suggested changes.');
    expect(requests.map(request => request.editable.map(entry => entry.message).join(',')).sort())
        .toEqual(['1,4', '1,4,6,8', '10,12', '6', '6', '6,8', '8']);
    expect(requests.every(request => request.limit === 18_000)).toBe(true);
    const retried = requests.filter(request => request.editable.length === 1 && request.editable[0].message === 6).at(-1);
    expect(retried.messages[0].content).toContain('Your previous answer could not be read.');
    await panel.getByText('Needs your judgment', { exact: true }).click();
    await expect(panel.getByText(/#6 .*Review skipped/)).toBeVisible();
    await expect(panel.getByText('Unfinished replacement.', { exact: true })).toHaveCount(0);
    expect(await readFile(chapter, 'utf8')).toBe(original);
});

test('keeps two batches moving, then resumes only unfinished batches in order after a request fails', async ({ page }) => {
    const name = 'Long review';
    const count = 17;
    await writeFile(path.join(path.dirname(chapter), name + '.jsonl'), toJsonl([
        { chat_metadata: { integrity: 'long-review' }, user_name: 'Author', character_name: 'Keeper' },
        ...Array.from({ length: count }, (_, n) => ({ name: 'Keeper', is_user: false, mes: 'Day ' + n + '. ' + line })),
    ]));
    await openChapter(page, name);

    const pending = new Map();
    const starts = [];
    let peak = 0;
    await page.route('**/api/backends/chat-completions/generate', route => {
        const { messages } = route.request().postDataJSON();
        const { editable } = JSON.parse(messages.find(message => message.role === 'user').content);
        const first = editable[0].message;
        starts.push(first);
        pending.set(first, { route, editable });
        peak = Math.max(peak, pending.size);
    });
    const inFlight = () => [...pending.keys()].sort((a, b) => a - b);
    async function finish(first, fail = false) {
        const { route, editable } = pending.get(first);
        pending.delete(first);
        if (fail) {
            await route.fulfill({ status: 503, json: { error: { message: 'The service is temporarily unavailable.' } } });
        } else {
            const edits = editable.map(({ id }) => ({ id, before: line, after: replacement }));
            await route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ edits }) } }] } });
        }
    }

    const panel = await editor(page);
    await panel.getByRole('combobox', { name: 'Text to edit' }).selectOption('chat');
    await panel.getByRole('combobox', { name: 'Editing connection' }).selectOption('editor-qa');
    await panel.getByLabel('What should change?').fill('Review the long story');
    await panel.getByRole('button', { name: 'Suggest edits' }).click();
    await expect.poll(inFlight).toEqual([0, 4]);
    await expect(panel.getByRole('status')).toContainText('Reviewing 2 batches');
    // Let the later batch finish first; its slot should refill without waiting for #0.
    await finish(4);
    await expect.poll(inFlight).toEqual([0, 8]);
    await finish(8, true);
    await expect(panel.getByRole('status')).toContainText('Waiting for the active batch to finish before pausing.');
    expect(inFlight()).toEqual([0]);
    await finish(0);
    await expect(panel.getByRole('status')).toContainText('8 suggested changes.');
    const suggestions = panel.getByRole('list', { name: 'Suggested changes' }).locator('label');
    await expect(suggestions.first()).toHaveText('#0 · Keeper');
    await expect(suggestions.last()).toHaveText('#7 · Keeper');
    await panel.getByRole('checkbox', { name: /^#0\b/ }).check();

    await panel.getByRole('button', { name: 'Continue review' }).click();
    for (const first of [8, 12, 16]) {
        await expect.poll(inFlight).toEqual([first]);
        await expect(panel.getByRole('status')).toContainText('Reviewing 1 batch');
        await finish(first);
    }
    await expect(panel.getByRole('status')).toContainText('17 suggested changes.');
    await expect(panel.getByText('1 of 17 changes selected')).toBeVisible();
    expect(await suggestions.allTextContents()).toEqual(Array.from({ length: count }, (_, n) => '#' + n + ' · Keeper'));
    expect(starts.slice(0, 2).sort((a, b) => a - b)).toEqual([0, 4]);
    expect(starts.slice(2)).toEqual([8, 8, 12, 16]);
    expect(peak).toBe(2);
});

test('an empty batch leaves later batches in review and the editor remembers the scope when reopened', async ({ page }) => {
    const panel = await editor(page);
    await panel.getByRole('combobox', { name: 'Text to edit' }).selectOption('chat');
    await panel.getByLabel('What should change?').fill('Review both batches');
    await panel.getByRole('button', { name: 'Suggest edits' }).click();
    await expect(panel.getByRole('status')).toContainText('2 suggested changes.');
    expect(requests.map(request => request.editable[0].message).sort((a, b) => a - b)).toEqual([1, 10]);
    const completed = await panel.getByRole('status').textContent();
    const closeExtensions = page.locator('#chlo-extensions-inspector').getByRole('button', { name: 'Close extensions' });
    const close = panel.getByRole('button', { name: 'Close editing agent' });
    await closeExtensions.click();
    await editor(page);
    await expect(panel.getByRole('combobox', { name: 'Text to edit' })).toHaveValue('chat');
    expect(completed).toContain('Reviewed 6 messages in 2 batches.');
    await closeExtensions.click();

    const message = page.locator('#chat .mes[mesid="1"]');
    await message.locator('.extraMesButtonsHint').click();
    await message.getByRole('button', { name: 'Edit with instructions' }).click();
    await expect(page.locator('#chlo-chat-editor:modal')).toBeVisible();
    await expect(panel.getByRole('combobox', { name: 'Text to edit' })).toHaveValue('messages');
    await expect(panel.getByLabel('Message numbers')).toHaveValue('1');
    await panel.getByLabel('What should change?').fill('Review this reply without changes');
    await panel.getByRole('button', { name: 'Suggest edits' }).click();
    await expect(panel.getByRole('status')).toContainText('No changes suggested. Reviewed message #1 in 1 batch.');
    expect(requests.slice(2).map(request => request.editable.map(entry => entry.message))).toEqual([[1]]);
    await close.click();
    await editor(page);
    await expect(panel.getByRole('combobox', { name: 'Text to edit' })).toHaveValue('chat');
});

test('Entire chat includes story replies hidden from normal generation and saves them without unhiding', async ({ page }) => {
    await page.evaluate(async () => {
        const { hideChatMessageRange } = await import('/scripts/chats.js');
        await hideChatMessageRange(0, 11, false);
    });
    const hidden = (await readFile(chapter, 'utf8')).split('\n').map(line => JSON.parse(line));
    expect(hidden[2].is_system).toBe(true);
    expect(hidden[13].is_system).not.toBe(true);

    const panel = await editor(page);
    await panel.getByRole('combobox', { name: 'Text to edit' }).selectOption('chat');
    await expect(panel.getByRole('combobox', { name: 'Whose messages?' })).toHaveValue('character');
    await expect(panel.getByText('6 character replies selected (5 hidden from normal replies).')).toBeVisible();
    const speaker = panel.getByRole('combobox', { name: 'Whose messages?' });
    await speaker.selectOption('all');
    await expect(panel.getByText('12 messages selected (11 hidden from normal replies).')).toBeVisible();
    await speaker.selectOption('character');
    await panel.getByLabel('What should change?').fill('Review the older replies too');
    await panel.getByRole('button', { name: 'Suggest edits' }).click();
    await expect(panel.getByRole('status')).toContainText('6 suggested changes. Reviewed 6 messages in 2 batches.');
    expect(requests.flatMap(request => request.editable.map(entry => entry.message)).sort((a, b) => a - b))
        .toEqual([1, 4, 6, 8, 10, 12]);
    expect(JSON.stringify(requests)).not.toContain('Hidden helper text.');

    await panel.getByRole('checkbox', { name: /^#1\b/ }).check();
    await panel.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(panel).toBeHidden();
    const edited = (await readFile(chapter, 'utf8')).split('\n').map(line => JSON.parse(line));
    expect(edited[2]).toMatchObject({ is_system: true, mes: firstText.replace(line, replacement),
        swipes: [originalAlternate, firstText.replace(line, replacement)] });
    expect(edited.slice(3)).toEqual(hidden.slice(3));
});
