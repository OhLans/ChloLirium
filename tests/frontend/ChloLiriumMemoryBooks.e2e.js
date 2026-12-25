import { dismissTool, openTool } from './frontent-test-utils.js';
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { sourceDigest, storyMessages } from '../../public/shared/story-memory.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const stock = JSON.parse(await readFile(path.join(root, 'default/content/story-memory-prompts.json'), 'utf8'));
const dialogue = [
    'I bought the lantern from the shopkeeper by the bridge and left it in the window so that you could see it after dark.',
    'I saw the light while walking home and knocked twice. I thought you might still be at the market but decided to wait for you.',
    'The shopkeeper handed me the map before closing the shutters and asked me to return it when the river was safe to cross again.',
    'I promised to bring it back on the first clear morning. We drank tea in the kitchen while we watched the rain soften.',
];
const sceneTimes = [10, 11, 12, 13].map(day => '2026-03-' + day + 'T12:00:00.000Z');
let dataRoot, server, url, requests, bookFile;

test.beforeEach(async ({ page }) => {
    test.setTimeout(75_000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-story-memory-'));
    const user = path.join(dataRoot, 'default-user');
    for (const dir of ['characters', 'chats/qa-card', 'worlds', 'user/files']) await mkdir(path.join(user, dir), { recursive: true });
    await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', 'qa-card.png'));
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.extension_settings.STMemoryBooks = { profiles: [{ preset: 'mine' }], defaultProfile: 0 };
    settings.extension_settings.chloMemoryBooks = { scenePrompt: 'Obsolete scene prompt', arcPrompt: 'Obsolete consolidation prompt', persistentLimit: 0 };
    settings.extension_settings.connectionManager = {
        selectedProfile: '',
        profiles: [{ id: 'memory-writer', name: 'Memory writer', model: 'qa/writer', mode: 'cc', api: 'openrouter' },
            { id: 'memory-reviewer', name: 'Memory reviewer', model: 'qa/reviewer', mode: 'cc', api: 'openrouter' }],
    };
    await writeFile(path.join(user, 'settings.json'), JSON.stringify(settings));
    const meta = { world_info: 'Story QA', STMemoryBooks: { manualLorebook: 'Story QA', sceneStart: 0, sceneEnd: 1 }, chloMemoryBooks: { enabled: true } };
    const fixture = [{ user_name: 'Reader', character_name: 'Archivist', chat_metadata: meta },
        ...dialogue.map((mes, id) => ({ mes, send_date: sceneTimes[id], is_user: id % 2 === 0, name: id % 2 === 0 ? 'Reader' : 'Archivist' }))];
    await writeFile(path.join(user, 'chats/qa-card/Fixture.jsonl'), fixture.map(x => JSON.stringify(x)).join('\n'));
    await writeFile(path.join(user, 'user/files/stmb-summary-prompts.json'), JSON.stringify({ overrides: { mine: { displayName: 'My prompt', prompt: 'My custom scene prompt.' } } }));
    await writeFile(path.join(user, 'user/files/stmb-arc-prompts.json'), JSON.stringify({ defaultPresetKey: 'mine', overrides: { mine: { displayName: 'My arc prompt', prompt: 'My custom {{stmbchildtier}} to {{stmbtier}} prompt.' } } }));
    bookFile = path.join(user, 'worlds/Story QA.json');
    await writeFile(bookFile, JSON.stringify({
        entries: {
            0: { uid: 0, key: [], content: 'Keep the household rules.', comment: 'Household', constant: true, order: 200, position: 0 },
            1: { uid: 1, key: ['well'], content: 'Water from the well.', comment: 'The well', stmemorybooks: true, STMB_chatId: 'Earlier', STMB_start: 4, STMB_end: 6, constant: true, position: 0 },
            2: { uid: 2, key: [], content: '', comment: 'Empty source', stmemorybooks: true, STMB_chatId: 'Earlier', STMB_start: 7, STMB_end: 8, disable: false },
        },
    }));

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
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const request = route.request().postDataJSON();
        const instruction = request.messages[0].content;
        const input = JSON.parse(request.messages[1].content);
        requests.push({ ...request, instruction, ...input });
        const usable = input.source.filter(e => e.id && e.memory?.trim());
        const unusable = input.source.filter(e => e.id && !e.memory?.trim());
        const content = instruction.startsWith('Review the draft')
            ? 'The draft keeps the promise unresolved.'
            : input.source[0]?.id
                ? JSON.stringify({ summaries: [{ title: 'The crossing', summary: 'The promise is still open.', keywords: ['river'], member_ids: usable.map(e => e.id) }], unassigned_items: unusable.map(e => ({ id: e.id, reason: 'The source is empty.' })) })
                : JSON.stringify({ title: input.authorNote ? 'The lantern promise' : 'Window light', content: input.authorNote || 'They left a lantern lit in the window.', keywords: ['lantern'] });
        await route.fulfill({ json: { model: request.model, choices: [{ message: { content } }], usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 } } });
    });
    await page.goto(url);
    await openFixture(page);
});

test.afterEach(async () => {
    if (server?.exitCode === null && server.signalCode === null) {
        const done = once(server, 'exit');
        server.kill('SIGTERM');
        await done;
    }
    if (dataRoot) await rm(dataRoot, { recursive: true, force: true });
});

async function openFixture(page) {
    await page.evaluate(async () => {
        const { eventSource, event_types } = await import('/scripts/events.js');
        if (!eventSource.autoFireLastArgs.has(event_types.APP_READY)) await new Promise(resolve => eventSource.once(event_types.APP_READY, resolve));
        const ctx = SillyTavern.getContext();
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(card => card.avatar === 'qa-card.png'), { switchMenu: false });
        await ctx.openCharacterChat('Fixture');
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/roleplay';
    });
    await expect(page.locator('.splash-screen')).toBeHidden();
}

async function openWorkspace(page) {
    await openTool(page, 'memory');
    return page.locator('#chlo-workspace');
}

async function openMemory(page, workspace) {
    workspace ??= await openWorkspace(page);
    await workspace.getByRole('button', { name: 'Library', exact: true }).click();
    await workspace.getByRole('button', { name: 'Story Memory', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Story Memory' });
    await expect(panel).toBeVisible();
    return panel;
}

const entries = async () => Object.values(JSON.parse(await readFile(bookFile, 'utf8')).entries);

const tab = (panel, name) => panel.getByRole('tab', { name, exact: true }).click();

async function closeSavedMemory(panel, keyboard = false) {
    const saved = await readFile(bookFile, 'utf8');
    const open = panel.getByRole('button', { name: 'Open The well', exact: true });
    const close = panel.getByRole('button', { name: 'Close memory', exact: true });
    const title = panel.getByRole('textbox', { name: 'Title', exact: true });
    await expect(close).toBeHidden();
    await tab(panel, 'Browse');
    await open.click();
    await expect(title).toHaveValue('The well');
    await title.fill('Unsaved edit');
    await panel.getByText('Usage receipts', { exact: true }).scrollIntoViewIfNeeded();
    await expect(close).toBeInViewport({ ratio: 1 });
    if (keyboard) await close.press('Enter');
    else await close.click();
    await expect(panel).toBeVisible();
    await expect(title).toBeHidden();
    await expect(open).toBeFocused();
    await tab(panel, 'Summarize');
    expect(await readFile(bookFile, 'utf8')).toBe(saved);
}

test('saving other settings preserves old routes until the user explicitly selects the chat model', async ({ page }) => {
    await page.evaluate(async () => {
        (await import('/scripts/extensions.js')).extension_settings.chloMemoryBooks.writer = 'memory-writer';
        SillyTavern.getContext().chatMetadata.chloMemory = { flashProfile: 'memory-reviewer' };
    });
    const workspace = await openWorkspace(page);
    const open = workspace.getByRole('button', { name: 'Memory settings', exact: true });
    const save = workspace.getByRole('button', { name: 'Save settings', exact: true });
    const model = workspace.getByLabel('Memory model', { exact: true });
    await open.click();
    await expect(model.locator('option:checked')).toHaveText('Keep existing connections');
    await save.click();
    await expect(workspace.locator('#mw-side')).toBeHidden();
    const settings = await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory);
    expect(settings.profile).toBeUndefined();
    expect(settings.flashProfile).toBe('memory-reviewer');
    await open.click();
    await expect(model.locator('option:checked')).toHaveText('Keep existing connections');
    await model.selectOption('');
    await save.click();
    await expect(workspace.locator('#mw-side')).toBeHidden();
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory.profile)).toBe('');
    const panel = await openMemory(page, workspace);
    await panel.getByText('Summary settings', { exact: true }).click();
    await expect(panel.locator('[data-role=model]')).toContainText('Current chat connection');
    await expect(panel.locator('[data-role=cadence]')).toContainText('Every 25 messages');
    await expect(panel.getByLabel('Summary creation')).toHaveValue('remind');
    await expect(panel.getByLabel('Token warning threshold')).toHaveValue('25000');
    await expect(panel.locator('#sm-new').getByLabel('Response token limit', { exact: true })).toHaveValue('4096');
    await expect(panel.locator('[data-role=milestones]')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Window light');
    expect(requests[0].model).toBe('qa/roleplay');
});

test('create, discuss and consolidate memories with the supplied prompts and one shared model', async ({ page }) => {
    await page.evaluate(async () => {
        (await import('/scripts/extensions.js')).extension_settings.chloMemoryBooks.reviewer = 'memory-reviewer';
    });
    const workspace = await openWorkspace(page);
    await workspace.getByText('Memory settings', { exact: true }).click();
    await workspace.getByLabel('Memory model', { exact: true }).selectOption('memory-writer');
    await workspace.getByText('Save settings', { exact: true }).click();
    await expect(workspace.locator('#mw-side')).toBeHidden();
    const panel = await openMemory(page, workspace);
    await expect(panel.locator('#sm-new > details > summary')).toHaveText(['Summary settings', 'Summary prompt', 'Message range', 'Summary context']);
    await expect(panel.locator('footer [data-action=capture]')).toBeInViewport();
    await closeSavedMemory(panel, true);
    await expect(panel.getByText('Selected: messages 0–1')).toBeVisible();
    await panel.getByText('Summary settings', { exact: true }).click();
    await panel.getByText('Summary prompt', { exact: true }).click();
    await expect(panel.getByRole('combobox', { name: 'Summary prompt', exact: true }).locator('option')).toHaveText([stock.scene.name]);
    await expect(panel.getByRole('combobox', { name: 'Consolidation prompt' })).toBeHidden();
    await tab(panel, 'Consolidate');
    await panel.getByText('Consolidation prompt', { exact: true }).click();
    await expect(panel.getByRole('combobox', { name: 'Consolidation prompt', exact: true }).locator('option')).toHaveText([stock.arc.name]);
    await panel.getByRole('button', { name: 'View or edit consolidation prompt' }).click();
    await expect(panel.getByRole('textbox', { name: 'Prompt text', exact: true })).toHaveValue(stock.arc.text);
    await expect(panel.getByRole('textbox', { name: 'Prompt text', exact: true })).not.toBeEditable();
    await panel.getByRole('button', { name: 'Close editor' }).click();
    await tab(panel, 'Summarize');
    await panel.getByText('Summary prompt', { exact: true }).click();
    await expect(panel.locator('[data-role=model]')).toContainText('Memory writer · qa/writer');
    await expect(panel.getByLabel('Persistent memory limit')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Save settings' }).click();
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Window light');
    expect(requests[0].model).toBe('qa/writer');
    expect(requests[0].instruction).toContain(stock.scene.text);
    expect(requests[0].previousSummaries).toEqual([{ title: 'The well', memory: 'Water from the well.' }]);
    expect(requests[0].source.map(turn => turn.index)).toEqual([0, 1]);
    expect(await entries()).toHaveLength(3);
    await panel.getByText('Discuss summary', { exact: true }).click();
    await panel.getByLabel('What should the memory capture?').fill('He promised to keep the lantern lit.');
    await panel.getByRole('button', { name: 'Revise draft' }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('The lantern promise');
    expect(requests[1]).toMatchObject({ model: 'qa/writer', authorNote: 'He promised to keep the lantern lit.' });
    await panel.getByLabel('Save as').selectOption('constant');
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await expect(panel.getByText('Memory saved.', { exact: true })).toBeVisible();
    const sceneEntry = (await entries()).at(-1);
    expect(sceneEntry).toMatchObject({ comment: '001 - The lantern promise', key: [], constant: true, vectorized: false, disable: false, STMB_start: 0, STMB_end: 1,
        chloMemory: { keywords: ['lantern'], corrections: ['He promised to keep the lantern lit.'] } });
    expect(sceneEntry.chloMemory).not.toHaveProperty('sourceEndAt');
    const { ordinary, capped } = await page.evaluate(async () => {
        const { getWorldInfoPrompt, getWorldInfoSettings, updateWorldInfoSettings } = await import('/scripts/world-info.js');
        const settings = getWorldInfoSettings();
        const lore = async () => (await getWorldInfoPrompt(['The path is quiet.'], 4096, true)).worldInfoString;
        updateWorldInfoSettings({ world_info_budget: 25, world_info_budget_cap: 0 });
        const ordinary = await lore();
        updateWorldInfoSettings({ world_info_budget_cap: 1 });
        const capped = await lore();
        updateWorldInfoSettings(settings);
        return { ordinary, capped };
    });
    expect(ordinary).toContain('Keep the household rules.');
    expect(ordinary).toContain('Water from the well.');
    expect(ordinary).toContain(sceneEntry.content);
    expect(capped).not.toContain(sceneEntry.content);
    await tab(panel, 'Consolidate');
    await panel.getByLabel('Select The well').check();
    await panel.getByLabel('Select Empty source').check();
    await panel.getByLabel('Select 001 - The lantern promise').check();
    await panel.getByRole('button', { name: 'Create arc' }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('The crossing');
    expect(requests[2]).toMatchObject({ model: 'qa/writer', instruction: stock.arc.text.replaceAll('{{stmbchildtier}}', 'summary').replaceAll('{{stmbtier}}', 'arc') });
    expect(requests[2].source.map(entry => entry.id)).toEqual(['1', '2', '3']);
    await expect(panel.getByText('Empty source: The source is empty.', { exact: true })).toBeVisible();
    await panel.getByLabel('Save as').selectOption('vectorized');
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await expect(panel.getByText('Memory saved.', { exact: true })).toBeVisible();
    const saved = await entries();
    expect(saved[1].disable).toBe(true);
    expect(saved[2].disable).toBe(false);
    expect(saved[3].disable).toBe(true);
    expect(saved[4]).toMatchObject({ comment: '[ARC 001] - The crossing', stmbSummaryTier: 1, stmbSourceEntryUids: ['1', '3'], key: [], disable: false, vectorized: true });
    await panel.getByText('Usage receipts', { exact: true }).click();
    await expect(panel.getByText('Reported memory usage in this chat: 300 tokens')).toBeVisible();
    expect(await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.openrouter_model)).toBe('qa/roleplay');
    const conflict = await page.evaluate(async () => {
        const { readWorldInfoRevision, commitWorldInfoRevision } = await import('/scripts/world-info.js');
        const { data, revision } = await readWorldInfoRevision('Story QA');
        const current = structuredClone(data);
        current.entries[0].content = 'A newer edit made elsewhere.';
        await commitWorldInfoRevision('Story QA', current, revision);
        try { await commitWorldInfoRevision('Story QA', data, revision); } catch (error) { return error.message; }
    });
    expect(conflict).toContain('changed before the memory could be saved');
    expect((await entries())[0].content).toBe('A newer edit made elsewhere.');
});

test('scene drafts send MemoryBooks references, previous scene summaries and the marked messages separately', async ({ page }) => {
    const book = JSON.parse(await readFile(bookFile, 'utf8'));
    book.entries[1].STMB_chatId = 'Older';
    const legacy = (uid, comment, chatId, end, extra = {}) => ({
        uid, comment, content: comment + '.', stmemorybooks: true, STMB_chatId: chatId, STMB_start: end, STMB_end: end, ...extra,
    });
    Object.assign(book.entries, {
        3: legacy(3, 'First archived scene', 'Earlier', 0, { chloMemory: { sourceEndAt: Date.parse('2026-03-18T12:00:00Z') } }),
        4: legacy(4, 'Second archived scene', 'Earlier', 1, { chloMemory: { sourceEndAt: Date.parse('2026-03-09T00:00:00Z') } }),
        5: legacy(5, 'The previous scene', 'Fixture', 1, { disable: true }),
        6: legacy(6, 'The selected scene', 'Fixture', 2),
        7: legacy(7, 'A later scene', 'Fixture', 3),
        8: legacy(8, '[CHAPTER 001] - The first crossing', 'Earlier', 0, { stmbSummary: true, stmbSummaryTier: 2, vectorized: true }),
        9: legacy(9, '[ARC 004] - The flooded road', 'Earlier', 1, { stmbSummary: true, stmbSummaryTier: 1, vectorized: true }),
        10: legacy(10, 'A later unselected chapter', 'Later', 0, { stmbSummary: true, stmbSummaryTier: 2, constant: true }),
        11: { uid: 11, comment: 'Hidden passage', content: 'Another reader only.', characterFilter: [{ type: 'persona', name: 'other.png', state: 'required' }] },
    });
    await writeFile(bookFile, JSON.stringify(book));
    const config = path.join(dataRoot, 'default-user/user/files/stmb-context-settings.json');
    const original = JSON.stringify({ settings: { canon: { key: 'canon', name: 'Story canon', entries: [
        { lorebookName: 'Story QA', uid: '4' },
        { lorebookName: 'Story QA', uid: '8' },
        { lorebookName: 'Story QA', uid: '9' },
        { lorebookName: 'Story QA', uid: '11' },
        { lorebookName: 'Story QA', uid: '200' },
    ] } } });
    await writeFile(config, original);
    await page.evaluate(() => {
        const metadata = SillyTavern.getContext().chatMetadata;
        const { STMemoryBooks } = metadata;
        STMemoryBooks.sceneStart = 2;
        STMemoryBooks.sceneEnd = 2;
        STMemoryBooks.contextSettingKey = 'canon';
        metadata.chloMemoryBooks = { summaryContext: { limit: 3, from: '2099-12-31' } };
    });
    const panel = await openMemory(page);
    await expect(panel.getByText('Selected: messages 2–2')).toBeVisible();
    await panel.getByText('Summary context', { exact: true }).click();
    await expect(panel.getByRole('combobox', { name: 'Previous summaries' })).toHaveValue('3');
    await expect(panel.getByRole('checkbox', { name: 'Include relevant memories automatically' })).not.toBeChecked();
    await expect(panel.getByLabel('Starting on')).toHaveCount(0);
    await panel.getByText('Additional references', { exact: true }).click();
    await expect(panel.getByRole('checkbox', { name: 'Hidden passage · Filtered in this chat' })).toBeChecked();
    await panel.getByText('Additional references', { exact: true }).click();
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Window light');
    expect(requests[0].source.map(turn => turn.index)).toEqual([2]);
    expect(requests[0].previousSummaries).toEqual([
        { title: 'First archived scene', memory: 'First archived scene.' },
        { title: 'Second archived scene', memory: 'Second archived scene.' },
        { title: 'The previous scene', memory: 'The previous scene.' },
    ]);
    expect(requests[0].additionalContext).toEqual(['8', '9'].map(uid => ({
        lorebookName: 'Story QA', uid, title: book.entries[uid].comment, memory: book.entries[uid].content,
    })));
    expect(requests[0].instruction).toContain(stock.scene.text);
    expect(requests[0].instruction).toContain('background continuity only');
    await panel.getByText('Summary context used', { exact: true }).click();
    const references = panel.getByRole('list', { name: 'Previous summaries' }).getByRole('listitem');
    await expect(references).toHaveText(['First archived scene', 'Second archived scene', 'The previous scene']);
    const lore = panel.getByRole('list', { name: 'Additional references' });
    await expect(lore.getByRole('listitem')).toHaveText([book.entries[8].comment, book.entries[9].comment]);
    await expect(panel.getByText('Could not use 1 selected Lorebook entry.')).toBeVisible();
    await expect(panel.getByText('Lorebook filters skipped 1 selected reference for this chat.')).toBeVisible();
    expect(await readFile(config, 'utf8')).toBe(original);
    expect(await entries()).toEqual(Object.values(book.entries));

    await panel.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await tab(panel, 'Consolidate');
    await panel.getByLabel('Select The well').check();
    await panel.getByLabel('Select Second archived scene').check();
    await panel.getByRole('button', { name: 'Create arc', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('The crossing');
    expect(requests[1].source.map(entry => entry.id)).toEqual(['1', '4']);
    expect(requests[1].previousSummaries).toBeUndefined();
    expect(requests[1].additionalContext).toBeUndefined();
});

test('five full summaries survive a zero chat budget, duplicate references and linked recall for both draft paths', async ({ page }) => {
    const earlier = [{ name: 'Archivist', mes: 'A distant light marked the route.' }];
    const file = 'Origin.jsonl';
    await writeFile(path.join(dataRoot, 'default-user/chats/qa-card', file),
        [{ chat_metadata: { integrity: 'origin' } }, ...earlier].map(row => JSON.stringify(row)).join('\n'));
    const memories = Array.from({ length: 5 }, (_, i) => ({
        title: 'Scene ' + (i + 1), memory: 'A long scene. '.repeat(400) + 'Full ending ' + i,
    }));
    const book = JSON.parse(await readFile(bookFile, 'utf8'));
    const prior = { uid: 3, comment: 'Beacon', content: 'The beacon was a warning.', STMB_start: 0, STMB_end: 0,
        chloMemory: { owner: 'character:qa-card.png', chatId: 'Origin', sourceDigest: sourceDigest(storyMessages(earlier)) } };
    book.entries[3] = prior;
    book.entries[4] = { ...prior, uid: 4, comment: 'Rejected swipe', content: 'This version changed.',
        chloMemory: { ...prior.chloMemory, sourceDigest: 'stale' } };
    memories.forEach(({ title, memory }, i) => {
        book.entries[i + 5] = { uid: i + 5, comment: title, content: memory, stmemorybooks: true, STMB_chatId: 'Earlier chapter', STMB_start: i, STMB_end: i };
    });
    await writeFile(bookFile, JSON.stringify(book));
    const searches = [];
    await page.route('**/api/recall/search', async route => {
        searches.push(route.request().postDataJSON());
        await route.fulfill({ json: { results: [{ file, index: 0, text: 'Raw passage', reason: 'Semantic match' }] } });
    });
    await page.evaluate(async file => {
        const { recallSession, recallRequest } = await import('/scripts/chlolirium/recall/generation.js');
        const session = recallSession();
        const { chats } = await recallRequest(session, 'chats', {});
        const { identity } = chats.find(row => row.file === file);
        session.metadata.chloRecall = { avatar: session.avatar, file: session.file, automatic: 'meaning', qdrant: true, links: [{ file, identity }] };
        session.metadata.chloMemory = { budget: 0 };
    }, file);
    const panel = await openMemory(page);
    await panel.getByText('Summary context', { exact: true }).click();
    await panel.getByRole('combobox', { name: 'Previous summaries' }).selectOption('5');
    await panel.getByLabel('Include relevant memories automatically').check();
    await panel.getByText('Additional references', { exact: true }).click();
    await panel.getByRole('checkbox', { name: 'Scene 5', exact: true }).check();
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Window light');
    await panel.getByText('Summary context used', { exact: true }).click();
    await expect(panel.getByRole('list', { name: 'Relevant memories' }).getByRole('listitem')).toHaveText(['Beacon']);
    await panel.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await page.evaluate(async () => (await import('/scripts/chlolirium/memory-books/index.js')).finishChapter());
    expect(searches).toHaveLength(2);
    expect(searches[0]).toMatchObject({ automatic: true, query: dialogue.slice(0, 2).join('\n') });
    expect(requests).toHaveLength(2);
    for (const request of requests) {
        expect(request.previousSummaries).toEqual(memories);
        expect(request.additionalContext).toBeUndefined();
        expect(request.relevantMemories).toEqual([{ title: prior.comment, memory: prior.content }]);
        expect(request.messages[1].content).not.toContain('Raw passage');
    }
    const automatic = (await entries()).find(row => row.chloMemory?.milestone);
    expect(automatic.chloMemory.previousTitles).toEqual(memories.map(row => row.title));
    expect(automatic.chloMemory.relevantTitles).toEqual(['Beacon']);
});

test('relevant memories alone respect the marked scene, swipes and manual picks', async ({ page }) => {
    const book = JSON.parse(await readFile(bookFile, 'utf8'));
    const turns = dialogue.map((mes, index) => ({ mes, is_user: index % 2 === 0, name: index % 2 === 0 ? 'Reader' : 'Archivist' }));
    for (const [index, title] of ['Promised route', 'The key', 'Current', 'Future'].entries()) {
        book.entries[3 + index] = {
            uid: 3 + index, comment: title, content: title + '.', STMB_start: index, STMB_end: index,
            chloMemory: { owner: 'character:qa-card.png', chatId: 'Fixture', keywords: ['river'], sourceDigest: sourceDigest(storyMessages(turns, index, index)) },
        };
    }
    await writeFile(bookFile, JSON.stringify(book));
    await page.evaluate(() => {
        const meta = SillyTavern.getContext().chatMetadata;
        meta.chloMemoryBooks = { start: 2, end: 2, summaryContext: { limit: 0 }, referenceEntries: [{ lorebookName: 'Story QA', uid: '4' }] };
    });
    const panel = await openMemory(page);
    await panel.getByText('Summary context', { exact: true }).click();
    await panel.getByLabel('Include relevant memories automatically').check();
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Window light');
    expect(requests[0].previousSummaries).toBeUndefined();
    expect(requests[0].additionalContext.map(row => row.title)).toEqual(['The key']);
    expect(requests[0].relevantMemories).toEqual([{ title: 'Promised route', memory: 'Promised route.' }]);
    await panel.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await page.evaluate(() => { SillyTavern.getContext().chat[0].mes = 'Different version.'; });
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Window light');
    expect(requests).toHaveLength(2);
    expect(requests[1].relevantMemories).toBeUndefined();
});

test('imported memory numbers determine the list and the inputs for arcs and chapters', async ({ page }) => {
    const legacy = (uid, displayIndex, comment) => ({ uid, displayIndex, comment, content: comment + '.', stmemorybooks: true, STMB_chatId: 'Imported', STMB_start: uid, STMB_end: uid });
    await writeFile(bookFile, JSON.stringify({ entries: {
        0: { uid: 0, comment: '999 - Ordinary lore', content: 'Keep the household rules.' },
        2: legacy(2, 12, '003 - The bridge'),
        4: legacy(4, 10, '001 - The lantern'),
        6: legacy(6, 11, '002 - The market'),
        9: { uid: 9, displayIndex: 13, comment: '[ARC 002] - The road', content: 'They followed the road.', stmemorybooks: true, stmbSummary: true, stmbSummaryTier: 1 },
    } }));
    await page.evaluate(async () => {
        const { openWorldInfoEditor, worldInfoCache } = await import('/scripts/world-info.js');
        worldInfoCache.delete('Story QA');
        await openWorldInfoEditor('Story QA');
    });
    const lorebook = page.locator('#WorldInfo');
    const loreRows = lorebook.locator('#world_popup_entries_list .chlo-lore-row-title');
    await lorebook.getByLabel('Sort and manage').click();
    await lorebook.getByLabel('Sort entries').selectOption('13');
    await lorebook.getByLabel('Sort and manage').click();
    const originalTitles = ['999 - Ordinary lore', '001 - The lantern', '002 - The market', '003 - The bridge', '[ARC 002] - The road'];
    await expect(loreRows).toHaveText(originalTitles);
    await lorebook.getByRole('button', { name: /999 - Ordinary lore/ }).click();
    const loreEditor = lorebook.getByRole('region', { name: 'Edit entry' });
    const loreContent = loreEditor.getByRole('textbox', { name: /Content/ });
    await loreContent.fill('Keep the lights on at dusk.');
    const panel = await openMemory(page);
    await tab(panel, 'Browse');
    const rows = panel.locator('[data-role="entries"] button[data-entry]');
    await expect(rows).toHaveCount(4);
    expect(await rows.evaluateAll(items => items.map(item => item.getAttribute('aria-label')))).toEqual([
        'Open 001 - The lantern', 'Open 002 - The market', 'Open 003 - The bridge', 'Open [ARC 002] - The road',
    ]);

    await tab(panel, 'Summarize');
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    const title = panel.getByRole('textbox', { name: 'Title', exact: true });
    await expect(title).toHaveValue('Window light');
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await tab(panel, 'Browse');
    await panel.getByRole('button', { name: 'Open 004 - Window light', exact: true }).click();
    await title.fill('Lantern return');
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Open 004 - Lantern return', exact: true })).toBeVisible();

    await tab(panel, 'Consolidate');
    await panel.getByLabel('Select 003 - The bridge', { exact: true }).check();
    await panel.getByLabel('Select 001 - The lantern', { exact: true }).check();
    await panel.getByRole('button', { name: 'Create arc', exact: true }).click();
    await expect(title).toHaveValue('The crossing');
    expect(requests[1].source.map(entry => entry.title)).toEqual(['001 - The lantern', '003 - The bridge']);
    await title.fill('Crossing arc');
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await tab(panel, 'Browse');
    await expect(panel.getByRole('button', { name: 'Open [ARC 003] - Crossing arc', exact: true })).toBeVisible();

    await tab(panel, 'Consolidate');
    await panel.getByRole('combobox', { name: 'Consolidation level' }).selectOption('2');
    await panel.getByLabel('Select [ARC 003] - Crossing arc', { exact: true }).check();
    await panel.getByLabel('Select [ARC 002] - The road', { exact: true }).check();
    await panel.getByRole('button', { name: 'Create chapter', exact: true }).click();
    await expect(title).toHaveValue('The crossing');
    expect(requests[2].source.map(entry => entry.title)).toEqual(['[ARC 002] - The road', '[ARC 003] - Crossing arc']);
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await tab(panel, 'Browse');
    await expect(panel.getByRole('button', { name: 'Open [CHAPTER 001] - The crossing', exact: true })).toBeVisible();
    const saved = await entries();
    expect(saved.find(entry => entry.comment === '[ARC 003] - Crossing arc')).toMatchObject({ stmbSourceEntryUids: ['4', '2'] });
    expect(saved.find(entry => entry.comment === '[CHAPTER 001] - The crossing')).toMatchObject({ stmbSourceEntryUids: ['9', '3'] });
    await page.locator('#chlo-workspace [data-mw=close]').click();
    const expectedTitles = [...originalTitles, '004 - Lantern return', '[ARC 003] - Crossing arc', '[CHAPTER 001] - The crossing'];
    await expect(loreRows).toHaveText(expectedTitles);
    // Reopen the Lorebooks drawer without reselecting or reloading the book.
    if (!await loreRows.first().isVisible()) await page.locator('#rn-left-rail [data-rn-key="worldinfo"]').click();
    await expect(loreContent).toHaveValue('Keep the lights on at dusk.');
    await loreEditor.getByRole('button', { name: 'Save entry', exact: true }).click();
    await expect(loreEditor).toBeHidden();
    await expect(loreRows).toHaveText(expectedTitles);
    expect((await entries()).find(entry => entry.uid === 0)?.content).toBe('Keep the lights on at dusk.');
});

test('choose a custom title format, then return to numbered titles without losing chronology', async ({ page }) => {
    const panel = await openMemory(page);
    const settings = panel.getByText('Summary settings', { exact: true });
    const format = panel.getByRole('combobox', { name: 'Memory title format', exact: true });
    const custom = panel.getByLabel('Custom title format', { exact: true });
    const save = panel.getByRole('button', { name: 'Save settings', exact: true });
    await settings.click();
    await expect(format.locator('option')).toHaveText(['[000] - {{title}}', 'Custom title format…']);
    await expect(custom).toBeHidden();
    await format.selectOption('custom');
    await expect(custom).toHaveValue('[000] - {{title}}');
    await custom.fill('Notebook: {{title}}');
    await save.click();
    const file = path.join(dataRoot, 'default-user/settings.json');
    await expect.poll(async () => JSON.parse(await readFile(file, 'utf8')).extension_settings.chloMemoryBooks)
        .toMatchObject({ titleFormat: 'custom', customTitleFormat: 'Notebook: {{title}}' });

    await page.reload();
    await openFixture(page);
    await openMemory(page);
    await settings.click();
    await expect(format).toHaveValue('custom');
    await expect(custom).toHaveValue('Notebook: {{title}}');
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await tab(panel, 'Browse');
    await expect(panel.getByRole('button', { name: 'Open Notebook: Window light', exact: true })).toBeVisible();

    await tab(panel, 'Summarize');
    await format.selectOption('numbered');
    await expect(custom).toBeHidden();
    await save.click();
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await tab(panel, 'Consolidate');
    await panel.getByLabel('Select 002 - Window light', { exact: true }).check();
    await panel.getByLabel('Select Notebook: Window light', { exact: true }).check();
    await panel.getByRole('button', { name: 'Create arc', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('The crossing');
    expect(requests[2].source.map(entry => entry.title)).toEqual(['Notebook: Window light', '002 - Window light']);
    expect((await entries()).filter(entry => entry.chloMemory?.sequence).map(entry => entry.comment))
        .toEqual(['Notebook: Window light', '002 - Window light']);

    await panel.getByRole('button', { name: 'Discard draft', exact: true }).click();
    await tab(panel, 'Summarize');
    await format.selectOption('custom');
    await expect(custom).toHaveValue('Notebook: {{title}}');
});

test('automatic drafts use the title format and stay inactive after reload on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(async () => {
        (await import('/scripts/extensions.js')).extension_settings.chloMemoryBooks.writer = 'memory-writer';
    });
    const panel = await openMemory(page);
    await closeSavedMemory(panel);
    await panel.getByText('Summary context', { exact: true }).click();
    await expect(panel.getByRole('combobox', { name: 'Reference Lorebook' })).toBeHidden();
    await panel.getByRole('combobox', { name: 'Previous summaries' }).selectOption('1');
    await panel.getByText('Additional references', { exact: true }).click();
    await panel.getByRole('checkbox', { name: 'Household', exact: true }).check();
    await expect(panel.getByText('1 selected for this chat.', { exact: true })).toBeVisible();
    await panel.getByText('Summary settings', { exact: true }).click();
    await expect(panel.getByLabel('Persistent memory limit')).toHaveCount(0);
    await panel.getByRole('combobox', { name: 'Memory title format', exact: true }).selectOption('custom');
    await panel.getByLabel('Custom title format', { exact: true }).fill('{{title}} · Scene [00]');
    await panel.getByText('Summary prompt', { exact: true }).click();
    await panel.getByRole('button', { name: 'New summary prompt', exact: true }).click();
    await panel.getByRole('textbox', { name: 'Prompt name', exact: true }).fill('Short scene notes');
    await panel.getByRole('textbox', { name: 'Prompt text', exact: true }).fill('Write it as concise notes.');
    await panel.getByRole('button', { name: 'Save prompt', exact: true }).click();
    await expect(panel.getByText('Prompt saved.', { exact: true })).toBeVisible();
    await expect(panel.getByRole('combobox', { name: 'Summary prompt', exact: true }).locator('option:checked')).toHaveText('Short scene notes');
    await panel.getByText('Summary prompt', { exact: true }).click();
    await panel.getByLabel('Messages per summary').fill('2');
    await panel.getByLabel('Summary creation').selectOption('auto');
    await panel.getByLabel('Token warning threshold').fill('30211');
    await panel.getByRole('button', { name: 'Save settings' }).click();
    await expect.poll(async () => (await entries()).filter(row => row.chloMemory?.milestone).length).toBe(2);
    expect(requests[0].instruction).not.toContain('within 350 tokens');
    expect(requests).toHaveLength(2);
    expect(requests.map(request => request.model)).toEqual(['qa/writer', 'qa/writer']);
    expect(requests[0].instruction).toContain('Write it as concise notes.');
    expect(requests[0].previousSummaries).toEqual([{ title: 'The well', memory: 'Water from the well.' }]);
    expect(requests.map(request => request.additionalContext)).toEqual(Array(2).fill([
        { lorebookName: 'Story QA', uid: '0', title: 'Household', memory: 'Keep the household rules.' },
    ]));
    expect(requests[1].instruction).toContain('Write it as concise notes.');
    expect(requests[1].previousSummaries).toEqual([
        { title: 'Window light · Scene 01', memory: 'They left a lantern lit in the window.' },
    ]);
    const saved = (await entries()).filter(entry => entry.chloMemory?.milestone);
    expect(saved).toHaveLength(2);
    expect(saved.map(entry => entry.comment)).toEqual(['Window light · Scene 01', 'Window light · Scene 02']);
    expect(saved.every(entry => entry.disable && !entry.constant && !entry.vectorized && !entry.key.length)).toBe(true);
    expect(saved[0].STMB_start).toBe(0);
    expect(saved[1].STMB_start).toBe(saved[0].STMB_end + 1);
    expect(requests[1].source[0].index).toBe(saved[1].STMB_start);
    expect(await panel.evaluate(node => {
        const box = node.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
    })).toBe(true);
    const transcript = path.join(dataRoot, 'default-user/chats/qa-card/Fixture.jsonl');
    const settings = path.join(dataRoot, 'default-user/settings.json');
    await expect.poll(async () => JSON.parse((await readFile(transcript, 'utf8')).split('\n')[0]).chat_metadata.chloMemoryBooks?.tokenWarningThreshold).toBe(30211);
    await expect.poll(async () => JSON.parse(await readFile(settings, 'utf8')).extension_settings.chloMemoryBooks)
        .toMatchObject({ titleFormat: 'custom', maxTokens: 4096 });
    const rescan = page.waitForResponse(response => response.url().endsWith('/api/worldinfo/get')
        && response.request().postDataJSON()?.withRevision === true);
    await page.reload();
    await openFixture(page);
    expect(await (await rescan).json()).toMatchObject({ data: { entries: { [saved[1].uid]: { disable: true } } } });
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemoryBooks)).toMatchObject({ auto: true, interval: 2, tokenWarningThreshold: 30211 });
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemoryBooks.summaryContext))
        .toEqual({ limit: 1 });
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemoryBooks.referenceEntries))
        .toEqual([{ lorebookName: 'Story QA', uid: '0' }]);
    expect(saved[0].chloMemory.referenceTitles).toEqual(['Household']);
    expect(saved[0].chloMemory.previousTitles).toEqual(['The well']);
    const savedPrompts = await page.evaluate(async () => (await import('/scripts/extensions.js')).extension_settings.chloMemoryBooks);
    expect(savedPrompts.customPrompts).toEqual([{ id: savedPrompts.promptSelection?.scene, kind: 'scene', name: 'Short scene notes', text: 'Write it as concise notes.' }]);
    expect((await entries()).filter(entry => entry.chloMemory?.milestone)).toHaveLength(2);
    expect(requests).toHaveLength(2);
});

test('group chats can choose their Memory model from Story Memory', async ({ page }) => {
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const { openGroupById } = await import('/scripts/group-chats.js');
        const response = await fetch('/api/groups/create', {
            method: 'POST', headers: ctx.getRequestHeaders(),
            body: JSON.stringify({ name: 'Group QA', members: ['qa-card.png'], disabled_members: [], activation_strategy: 4 }),
        });
        const { id } = await response.json();
        await ctx.getCharacters();
        await openGroupById(id);
    });
    expect(await page.evaluate(async () => {
        const { lorebookEligibility } = await import('/scripts/world-info.js');
        const { groups, selected_group } = await import('/scripts/group-chats.js');
        const matches = () => {
            const eligible = lorebookEligibility();
            return ['required', 'excluded'].map(state => eligible({ characterFilter: [{ type: 'character', name: 'qa-card', state }] }));
        };
        const group = groups.find(g => g.id === selected_group);
        const { characters } = SillyTavern.getContext();
        const before = matches();
        characters.push({ avatar: 'other-card.png' });
        group.members.push('other-card.png');
        group.disabled_members.push('qa-card.png');
        const muted = matches();
        group.disabled_members.pop();
        group.members.pop();
        characters.pop();
        return { before, muted };
    })).toEqual({ before: [true, false], muted: [false, true] });
    const panel = await openMemory(page);
    await panel.getByText('Summary settings', { exact: true }).click();
    await panel.getByLabel('Memory model', { exact: true }).selectOption('memory-reviewer');
    await panel.getByRole('button', { name: 'Save settings', exact: true }).click();
    await expect(panel.getByText('Memory settings saved.')).toBeVisible();
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chloMemory.profile)).toBe('memory-reviewer');
});

test('all six consolidation levels keep their sources, prompts, reminders and history separate from chat chapters', async ({ page }) => {
    test.setTimeout(135000);
    const levels = ['Summary', 'Arc', 'Chapter', 'Book', 'Legend', 'Series', 'Epic'];
    const book = JSON.parse(await readFile(bookFile, 'utf8'));
    book.entries[1].chloMemory = { tier: 0 };
    book.entries[3] = { ...book.entries[1], uid: 3, comment: 'The river', content: 'They followed the river upstream. '.repeat(30) };
    for (let tier = 1; tier < 6; tier++) {
        const uid = tier + 3;
        book.entries[uid] = { uid, comment: '[' + levels[tier].toUpperCase() + ' 001] - Earlier', content: 'They packed the maps.',
            stmemorybooks: true, stmbSummary: true, stmbSummaryTier: tier, chloMemory: { tier } };
    }
    await writeFile(bookFile, JSON.stringify(book));
    const panel = await openMemory(page);
    await tab(panel, 'Consolidate');
    const config = panel.getByText('Consolidation settings', { exact: true });
    await config.click();
    await panel.getByText('Advanced levels', { exact: true }).click();
    for (const size of await panel.locator('[id^=sm-count-]').all()) await size.fill('2');
    await panel.getByRole('spinbutton', { name: 'Response token limit' }).fill('1700');
    await panel.getByRole('checkbox', { name: 'Notify when ready for chapter' }).uncheck();
    await panel.getByRole('button', { name: 'Save settings', exact: true }).click();
    const notice = page.locator('#chlo-consolidation-notice');
    await expect(notice).toContainText('Arc ready to create');
    await config.click();
    await notice.getByRole('button', { name: 'Review' }).click();
    await expect(panel.locator('[data-role=choices] input:checked')).toHaveCount(2);
    expect(requests).toHaveLength(0);
    const prompts = panel.getByText('Consolidation prompt', { exact: true });
    await prompts.click();
    await panel.getByRole('combobox', { name: 'Apply to', exact: true }).selectOption('3');
    await panel.getByRole('button', { name: 'New consolidation prompt' }).click();
    await panel.getByRole('textbox', { name: 'Prompt name' }).fill('Book notes');
    await panel.getByRole('textbox', { name: 'Prompt text' }).fill('Bind {{stmbchildtier}} entries into a {{stmbtier}}.');
    await panel.getByRole('button', { name: 'Save prompt' }).click();
    await expect(panel.getByText('Prompt saved.', { exact: true })).toBeVisible();
    await prompts.click();

    let previous;
    for (let tier = 1; tier <= 6; tier++) {
        if (tier > 1) {
            await panel.getByLabel('Consolidation level').selectOption(String(tier));
            await panel.getByRole('button', { name: 'Select next 2' }).click();
        }
        const level = levels[tier].toLowerCase();
        await panel.getByRole('button', { name: 'Create ' + level, exact: true }).click();
        await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('The crossing');
        const request = requests[tier - 1];
        expect(request.source.map(item => item.tier)).toEqual([tier - 1, tier - 1]);
        expect(request.max_tokens).toBe(1700);
        expect(request.instruction).toBe(tier === 3 ? 'Bind chapter entries into a book.'
            : stock.arc.text.replaceAll('{{stmbtier}}', level).replaceAll('{{stmbchildtier}}', levels[tier - 1].toLowerCase()));
        if (tier === 1) {
            await expect(panel.locator('[data-role=savings]')).toContainText('tokens saved');
            await expect(panel.getByText('An inactive summary leaves the originals unchanged.')).toBeVisible();
        }
        await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
        await expect(panel.getByText('Memory saved.', { exact: true })).toBeVisible();
        const saved = (await entries()).at(-1);
        expect(saved.stmbSummaryTier).toBe(tier);
        expect(saved.stmbSourceEntryUids).toEqual(request.source.map(item => item.id));
        if (previous) expect(saved.stmbSourceEntryUids).toContain(String(previous.uid));
        previous = saved;
        await expect(panel.getByRole('button', { name: 'Select next 2' })).toBeDisabled();
        if (tier === 1) await expect(notice).toBeHidden();
        if (tier === 2) await notice.getByRole('button', { name: 'Later' }).click();
    }
    await tab(panel, 'Browse');
    await panel.getByLabel('Filter by level').selectOption('6');
    await panel.getByLabel('Search summaries').fill('promise');
    await expect(panel.locator('[data-role=entries] button')).toHaveCount(1);
    await panel.getByRole('button', { name: 'Open [EPIC 001] - The crossing' }).click();
    await panel.getByText('Consolidation history', { exact: true }).click();
    const history = panel.locator('[data-role=tree]');
    for (let tier = 5; tier >= 1; tier--) {
        await history.getByText('[' + levels[tier].toUpperCase() + ' 002] - The crossing', { exact: true }).click();
    }
    await expect(history.getByText('The well', { exact: true })).toBeVisible();
    expect((await entries())[1].constant).toBe(true);
    expect(await page.evaluate(async () => (await import('/script.js')).getCurrentChatId())).toBe('Fixture');

    await page.reload();
    await openFixture(page);
    await openMemory(page);
    await tab(panel, 'Consolidate');
    await config.click();
    await expect(panel.getByRole('spinbutton', { name: 'Summaries per arc' })).toHaveValue('2');
    await expect(panel.getByRole('spinbutton', { name: 'Response token limit' })).toHaveValue('1700');
    await expect(panel.getByRole('checkbox', { name: 'Notify when ready for chapter' })).not.toBeChecked();
    await prompts.click();
    await panel.getByRole('combobox', { name: 'Apply to', exact: true }).selectOption('3');
    await expect(panel.locator('[name=promptScope] >> option:checked')).toHaveText('Book only');
    await expect(panel.locator('[data-prompt-kind=arc] >> option:checked')).toHaveText('Book notes');
});

test('a phone reminder opens the next group without generating and rejects competing saves', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const book = JSON.parse(await readFile(bookFile, 'utf8'));
    book.entries[1].chloMemory = { tier: 0 };
    for (const uid of [3, 4, 5]) {
        book.entries[uid] = { ...book.entries[1], uid, STMB_start: uid * 5, STMB_end: uid * 5 + 2, comment: 'Journey ' + uid };
    }
    await writeFile(bookFile, JSON.stringify(book));
    await page.reload();
    await openFixture(page);
    const notice = page.locator('#chlo-consolidation-notice');
    await expect(notice).toContainText('4 summaries available');
    await notice.getByRole('button', { name: 'Review' }).click();
    const panel = page.getByRole('dialog', { name: 'Story Memory' });
    await expect(panel.getByRole('tab', { name: 'Consolidate' })).toHaveAttribute('aria-selected', 'true');
    await expect(panel.locator('[data-role=choices] input:checked')).toHaveCount(3);
    expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(requests).toHaveLength(0);
    await panel.getByRole('button', { name: 'Create arc', exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('The crossing');
    expect(requests[0].source.map(item => item.id)).toEqual(['1', '3', '4']);
    await panel.getByLabel('Memory', { exact: true }).fill('The bridge opened and the travellers crossed. '.repeat(30));
    await expect(panel.locator('[data-role=savings]')).toContainText('tokens more');
    book.entries[6] = { uid: 6, comment: 'Another arc', stmemorybooks: true, stmbSummaryTier: 1,
        stmbSummary: true, content: 'Saved elsewhere.', stmbSourceEntryUids: ['3', '5'] };
    await writeFile(bookFile, JSON.stringify(book));
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await expect(panel.getByText(/Another consolidation already includes/)).toBeVisible();
    expect(await entries()).toEqual(Object.values(book.entries));
});

test('imported entries stay manual and moving an inactive arc does not recycle its sources', async ({ page }) => {
    const book = JSON.parse(await readFile(bookFile, 'utf8'));
    for (const uid of [9, 10, 11]) {
        book.entries[uid] = { ...book.entries[1], uid, comment: 'Imported ' + uid, content: 'MemoryBooks record ' + uid };
    }
    for (const uid of [12, 13]) {
        book.entries[uid] = { ...book.entries[1], uid, comment: 'New ' + uid, content: 'Source ' + uid, chloMemory: { tier: 0 } };
    }
    await writeFile(bookFile, JSON.stringify(book));
    const workspace = await openWorkspace(page);
    const panel = await openMemory(page, workspace);
    await tab(panel, 'Consolidate');
    await expect(panel.locator('[data-role=progress]')).toHaveText('2 / 3 summaries');
    await expect(page.locator('#chlo-consolidation-notice')).toBeHidden();
    await expect(panel.getByRole('button', { name: 'Select next 3' })).toBeDisabled();
    await panel.getByLabel('Select Imported 9').check();
    await panel.getByLabel('Select New 12').check();
    await panel.getByLabel('Select New 13').check();
    await panel.getByRole('button', { name: 'Create arc', exact: true }).click();
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await expect(panel.getByText('Memory saved.', { exact: true })).toBeVisible();
    const saved = JSON.parse(await readFile(bookFile, 'utf8'));
    const arc = Object.values(saved.entries).find(row => row.stmbSummaryTier === 1);
    expect(arc.disable).toBe(true);
    for (const uid of [9, 12, 13]) {
        expect(saved.entries[uid]).toEqual({ ...book.entries[uid], chloConsolidation: { manualOnly: true, used: true } });
    }
    delete saved.entries[arc.uid];
    await writeFile(bookFile, JSON.stringify(saved));
    // Reopen after an external edit. Switching tabs keeps the existing draft.
    await workspace.locator('[data-mw=close]').click();
    await openMemory(page);
    await tab(panel, 'Consolidate');
    await expect(panel.locator('[data-role=progress]')).toHaveText('0 / 3 summaries');
    await tab(panel, 'Browse');
    await panel.getByRole('button', { name: 'Open Imported 10' }).click();
    await panel.getByLabel('Keep out of reminders and Select next').uncheck();
    await panel.getByLabel('Exclude from automatic summary context').check();
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await expect(panel.getByText('Memory saved.', { exact: true })).toBeVisible();
    await tab(panel, 'Consolidate');
    await expect(panel.locator('[data-role=progress]')).toHaveText('1 / 3 summaries');
    expect((await entries()).find(entry => entry.uid === 10)).toEqual({ ...book.entries[10], chloExcludeFromSummaryContext: true, chloConsolidation: { manualOnly: false } });
});

test('a summary reminder selects 25 messages and checks the full request before sending', async ({ page }) => {
    const file = JSON.parse(await readFile(bookFile, 'utf8'));
    const longMemory = 'river '.repeat(27000) + 'end of previous summary';
    file.entries[1].content = longMemory;
    await writeFile(bookFile, JSON.stringify(file));
    const notice = page.locator('#chlo-summary-notice');
    await page.evaluate(async () => {
        const { chat, eventSource, eventTypes } = SillyTavern.getContext();
        while (chat.length < 24) chat.push({ name: 'Reader', is_user: true, mes: 'A new event ' + chat.length });
        chat.push({ name: 'Note', is_system: true, mes: 'system note' });
        await eventSource.emit(eventTypes.GENERATION_ENDED);
    });
    const panel = await openMemory(page);
    await expect(notice).toBeHidden();
    await panel.getByText('Summary context', { exact: true }).click();
    await expect(panel.getByRole('combobox', { name: 'Previous summaries' })).toHaveValue('5');
    await page.locator('[data-mw=library]').click();
    await page.getByLabel('Close Memory', { exact: true }).click();
    await page.evaluate(async () => {
        const { chat, eventSource, eventTypes } = SillyTavern.getContext();
        chat.push({ name: 'Archivist', mes: 'Only this version', swipes: ['Old version', 'Only this version'], swipe_id: 1 });
        await eventSource.emit(eventTypes.GENERATION_ENDED);
    });
    await expect(notice).toContainText('Messages 0–25');
    await notice.getByRole('button', { name: 'Review', exact: true }).click();
    await expect(panel.getByLabel('Last message')).toHaveValue('25');
    await expect(panel.locator('[data-role=range-preview]')).toContainText('25 messages');
    expect(requests).toHaveLength(0);
    const generate = panel.getByRole('button', { name: 'Create summary', exact: true });
    await generate.click();
    await expect(page.getByText('Token warning threshold exceeded')).toBeVisible();
    expect(requests).toHaveLength(0);
    await page.getByText('Adjust selection', { exact: true }).click();
    await panel.getByLabel('Last message').fill('22');
    await panel.getByLabel('Last message').blur();
    await expect(panel.locator('[data-role=range]')).toHaveText('Selected: messages 0–22');
    await panel.getByLabel('Last message').fill('25');
    await panel.getByLabel('Last message').blur();
    await generate.click();
    await page.getByText('Generate anyway', { exact: true }).click();
    await expect(panel.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue('Window light');
    expect(requests).toHaveLength(1);
    expect(requests[0].source).toHaveLength(25);
    expect(requests[0].source.at(-1).text).toBe('Only this version');
    expect(requests[0].previousSummaries[0].memory).toBe(longMemory);
    expect(requests[0].max_tokens).toBe(4096);
    expect(await entries()).toHaveLength(3);
    await panel.getByRole('button', { name: 'Save Memory', exact: true }).click();
    await expect.poll(async () => (await entries()).length).toBe(4);
    await page.evaluate(async () => {
        const { chat, eventSource, eventTypes } = SillyTavern.getContext();
        for (let id = 0; id < 25; id++) chat.push({ name: 'Archivist', mes: 'Later ' + id });
        await eventSource.emit(eventTypes.GENERATION_ENDED);
    });
    await expect(notice).toContainText('Messages 26–50');
    expect(requests).toHaveLength(1);
});

test('automatic summaries wait for approval over the threshold and Manual stops reminders on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const panel = await openMemory(page);
    await panel.getByText('Summary settings', { exact: true }).click();
    const save = panel.getByRole('button', { name: 'Save settings', exact: true });
    const mode = panel.getByLabel('Summary creation');
    await mode.selectOption('auto');
    await panel.getByLabel('Messages per summary').fill('3');
    await panel.getByLabel('Token warning threshold').fill('60');
    await save.click();
    const notice = page.locator('#chlo-summary-notice');
    await expect(notice).toContainText('Automatic summary paused');
    expect(requests).toHaveLength(0);
    await page.locator('[data-mw=library]').click();
    await page.getByLabel('Close Memory', { exact: true }).click();
    await expect(page.locator('#cm-sidebar')).toBeVisible();
    await dismissTool(page);
    await notice.getByRole('button', { name: 'Review', exact: true }).click();
    await expect(panel.getByLabel('Last message')).toHaveValue('2');
    await panel.getByRole('button', { name: 'Create summary', exact: true }).click();
    await page.getByText('Adjust selection', { exact: true }).click();
    await mode.selectOption('manual');
    await save.click();
    await expect(panel.getByText('Memory settings saved.')).toBeVisible();
    await expect(notice).toBeHidden();
    expect(requests).toHaveLength(0);
    expect(await entries()).toHaveLength(3);
});
