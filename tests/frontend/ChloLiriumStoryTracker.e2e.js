import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { trackerFormat } from '../../public/scripts/chlolirium/story-tracker/model.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const book = 'Old Events';
const memoryText = 'A rook stole a sandwich at the riverside picnic last winter.';
const privateThought = 'Private note from the tracker.';
const firstReply = 'Ten minutes later, the bell rang.';
const changedReply = 'Twenty minutes later, the bell rang.';
const seed = { format: trackerFormat, name: 'Clock test', flashbackBook: book, clock: { date: '2017-08-30', time: '09:00' },
    events: [{ date: '2017-08-09', text: 'First meeting.' }, { date: '2017-08-30', time: '17:00', kind: 'plan', text: 'Train planned.' }],
    cast: { present: ['Archivist'], known: ['Visitor'] } };
let dataRoot, userRoot, server, url, requests;

test.beforeEach(async ({ page }) => {
    test.setTimeout(85_000);
    page.setDefaultTimeout(10_000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-tracker-'));
    userRoot = path.join(dataRoot, 'default-user');
    for (const dir of ['characters', 'chats/archivist', 'worlds']) await mkdir(path.join(userRoot, dir), { recursive: true });
    await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(userRoot, 'characters', 'archivist.png'));
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.main_api = 'openai';
    settings.extension_settings.connectionManager = {
        selectedProfile: '',
        profiles: [{ id: 'tracker-qa', name: 'Tracking model', mode: 'cc', api: 'openrouter', model: 'qa/tracker' }],
    };
    await writeFile(path.join(userRoot, 'settings.json'), JSON.stringify(settings));
    await writeFile(path.join(userRoot, 'worlds', book + '.json'), JSON.stringify({ entries: {
        0: { uid: 0, comment: 'The old picnic', key: ['riverside picnic'], constant: false, content: memoryText },
        1: { uid: 1, comment: 'Old piano', key: ['broken piano'], constant: false, content: 'Unrelated piano flashback.' },
    } }));
    for (const file of ['Current story', 'Next chapter', 'Alternative']) {
        await writeFile(path.join(userRoot, 'chats/archivist', file + '.jsonl'), [
            { user_name: 'Reader', character_name: 'Archivist', chat_metadata: { integrity: file } },
            { name: 'Archivist', is_user: false, mes: 'We are here.' },
        ].map(x => JSON.stringify(x)).join('\n'));
    }

    const config = path.join(dataRoot, 'config.yaml');
    await copyFile(path.join(root, 'default/config.yaml'), config);
    const socket = createServer().listen(0, '127.0.0.1');
    await once(socket, 'listening');
    url = 'http://127.0.0.1:' + socket.address().port;
    await new Promise(resolve => socket.close(resolve));
    server = spawn(process.execPath, ['server.js', '--configPath', config, '--dataRoot', dataRoot, '--port', new URL(url).port,
        '--listen', 'false', '--browserLaunchEnabled', 'false'], { cwd: root });
    let log = '';
    for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => { log = (log + chunk).slice(-6000); });
    for (let i = 0; ; i++) {
        if (i === 400 || server.exitCode !== null) throw new Error(log);
        try { if ((await fetch(url + '/csrf-token')).ok) break; } catch { /* Starting. */ }
        await delay(100);
    }

    requests = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const payload = route.request().postDataJSON();
        const all = payload.messages.map(row => row.content).join('\n');
        requests.push({ ...payload, all });
        const input = () => JSON.parse(payload.messages.find(message => message.role === 'user').content);
        let content;
        if (all.includes('Select up to two genuinely useful past memories')) {
            expect(payload.model).toBe('qa/tracker');
            content = JSON.stringify({ ids: input().turns.at(-1)?.text?.includes('stolen lunch') ? ['0'] : [] });
        } else if (all.includes('Track what actually changed in the current scene')) {
            expect(payload.model).toBe('qa/tracker');
            const turn = input().turns.at(-1);
            const quote = turn.text === changedReply ? 'Twenty minutes later' : turn.text === firstReply ? 'Ten minutes later' : '';
            content = JSON.stringify({
                clock: quote ? { message: turn.index, quote } : null,
                event: quote ? { message: turn.index, quote, text: 'The bell rang.' } : null,
                present: null, bonds: [],
                thoughts: [{ who: 'Archivist', thought: privateThought, inferred: true }],
            });
        } else {
            expect(payload.model).toBe('qa/writer');
            content = all.includes('stolen lunch') && !all.includes('Other scene') ? firstReply : 'Nothing changes.';
        }
        await route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] } });
    });
    await page.goto(url);
    await openChat(page, 'Current story');
});

test.afterEach(async () => {
    if (server?.exitCode === null && server.signalCode === null) {
        const done = once(server, 'exit');
        server.kill('SIGTERM');
        await done;
    }
    if (dataRoot) await rm(dataRoot, { recursive: true, force: true });
});

async function openChat(page, file) {
    await page.evaluate(async file => {
        const { eventSource, event_types } = await import('/scripts/events.js');
        if (!eventSource.autoFireLastArgs.has(event_types.APP_READY)) await new Promise(resolve => eventSource.once(event_types.APP_READY, resolve));
        const context = SillyTavern.getContext();
        await context.getCharacters();
        const index = context.characters.findIndex(card => card.avatar === 'archivist.png');
        if (index !== context.characterId) await context.selectCharacterById(index, { switchMenu: false });
        await context.openCharacterChat(file);
    }, file);
    await expect(page.locator('.splash-screen')).toBeHidden();
}

async function reply(page, text) {
    await page.evaluate(async message => {
        const script = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.stream_openai = false;
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/writer';
        script.setOnlineStatus('Connected');
        document.getElementById('send_textarea').value = message;
        await script.Generate('normal');
    }, text);
}

async function tracker(page) {
    await page.locator('#extensionsMenuButton').click();
    await page.getByRole('button', { name: 'Story Tracker', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Story Tracker' });
    await expect(panel).toBeVisible();
    return panel;
}

const latestWriter = () => requests.findLast(req => req.model === 'qa/writer')?.all ?? '';

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const phone = viewport.width === 390;
    test.describe(phone ? 'phone' : 'desktop', () => {
        test.use({ viewport, hasTouch: phone, isMobile: phone });
        test('keeps the empty tracker usable after dragging and reopening', async ({ page }) => {
            const panel = await tracker(page);
            await expect(panel).toHaveCSS('position', 'fixed');
            const original = await panel.boundingBox();
            const title = await panel.getByRole('heading', { name: 'Story Tracker' }).boundingBox();
            const start = { x: title.x + title.width / 2, y: title.y + title.height / 2 };
            const end = { x: 2, y: viewport.height - 2 };
            if (phone) {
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
            const moved = await panel.boundingBox();
            const rail = await page.locator('#rn-left-rail').boundingBox();
            expect(moved.x).toBeGreaterThanOrEqual(rail ? rail.x + rail.width : 0);
            expect(moved.y).toBeGreaterThan(original.y);
            expect(moved.height).toBe(original.height);
            expect(moved.y + moved.height).toBeLessThanOrEqual(viewport.height);

            const appearance = panel.getByRole('button', { name: 'Widget appearance' });
            const close = panel.getByRole('button', { name: 'Close Story Tracker' });
            await appearance.click();
            await expect(appearance).toHaveAttribute('aria-expanded', 'true');
            await close.click();
            await tracker(page);
            await expect(appearance).toHaveAttribute('aria-expanded', 'false');
            expect(await panel.boundingBox()).toEqual(moved);

            const chooser = page.waitForEvent('filechooser');
            await panel.getByRole('button', { name: 'Import timeline' }).press('Enter');
            await chooser;

            await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker?.appearance?.y).toBe(moved.y);
            await page.route('**/story-tracker/style.css', async route => {
                await delay(400);
                await route.continue();
            });
            await page.reload();
            await openChat(page, 'Current story');
            await tracker(page);
            await expect(panel).toHaveCSS('position', 'fixed');
            expect(await panel.boundingBox()).toEqual(moved);
        });

        test('imports a pinned clock, rechecks edited replies, and injects only relevant flashbacks in the linked chat', async ({ page }) => {
            const panel = await tracker(page);
            const box = await panel.boundingBox();
            expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
            expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
            await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
            await expect(panel.locator('[data-part=clock]')).toContainText('09:00');
            await expect(panel.getByText('First meeting.')).toBeVisible();
            await panel.getByText('Tracker settings', { exact: true }).click();
            await expect(panel.getByLabel('Flashback Lorebook')).toHaveValue(book);
            await panel.getByLabel('Tracking connection').selectOption('tracker-qa');
            await panel.getByLabel('Update after each reply').check();
            await panel.getByRole('button', { name: 'Collapse Story Tracker' }).click();
            await expect(panel.getByText('First meeting.')).toBeHidden();
            await panel.getByRole('button', { name: 'Expand Story Tracker' }).click();

            await reply(page, 'Tell me about the stolen lunch.');
            expect(latestWriter()).toContain('Story Tracker: current continuity');
            expect(latestWriter()).toContain(memoryText);
            expect(latestWriter()).not.toContain('Unrelated piano flashback');
            const selection = requests.find(req => req.all.includes('Select up to two'));
            expect(selection?.all).toContain('The old picnic');
            expect(selection?.all).not.toContain(memoryText);
            await expect(panel.locator('[data-part=clock]')).toContainText('09:10');
            await panel.getByText('Thoughts', { exact: false }).click();
            await expect(panel.getByText(privateThought, { exact: false })).toBeVisible();

            await page.evaluate(async message => {
                const { chat, eventSource, event_types, saveChatConditional } = await import('/script.js');
                chat.at(-1).mes = message;
                await saveChatConditional();
                await eventSource.emit(event_types.MESSAGE_EDITED, chat.length - 1);
            }, changedReply);
            await expect(panel.locator('[data-part=clock]')).toContainText('09:20');
            await reply(page, 'Other scene: read the schedule.');
            expect(latestWriter()).toContain('"time":"09:20"');
            expect(latestWriter()).not.toContain(privateThought);
            expect(latestWriter()).not.toContain(memoryText);
            expect(latestWriter()).toContain('"plans":[{"date":"2017-08-30","time":"17:00"');
            await expect(panel.getByText('The bell rang.', { exact: true })).toHaveCount(1);

            await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
                .extension_settings.chloStoryTracker?.stories?.[0]?.records?.[0]?.update?.clock?.time).toBe('09:20');
            await openChat(page, 'Alternative');
            await reply(page, 'Other scene: hello.');
            expect(latestWriter()).not.toContain('Story Tracker: current continuity');
            await openChat(page, 'Next chapter');
            await expect(panel.getByRole('button', { name: 'Continue in this chat' })).toBeVisible();
            await panel.getByRole('button', { name: 'Continue in this chat' }).click();
            await expect(panel.locator('[data-part=clock]')).toContainText('09:20');
        });
    });
}
