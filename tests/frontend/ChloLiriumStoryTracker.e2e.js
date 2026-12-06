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
            if (turn.text === changedReply) content = 'Here is the update.\n\x60\x60\x60json\n' + content + '\n\x60\x60\x60';
        } else {
            expect(payload.model).toBe('qa/writer');
            content = all.includes('stolen lunch') && !all.includes('Other scene') ? firstReply : 'Nothing changes.';
        }
        if (payload.stream) {
            await route.fulfill({
                contentType: 'text/event-stream',
                body: `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\ndata: [DONE]\n\n`,
            });
        } else {
            await route.fulfill({ json: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content } }] } });
        }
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

async function reply(page, text, stream = false) {
    await page.evaluate(async ({ message, stream }) => {
        const script = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.stream_openai = stream;
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/writer';
        script.setOnlineStatus('Connected');
        document.getElementById('send_textarea').value = message;
        await script.Generate('normal');
    }, { message: text, stream });
}

async function tracker(page) {
    await page.locator('#extensionsMenuButton').click();
    await page.getByRole('button', { name: 'Story Tracker', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Story Tracker' });
    await expect(panel).toBeVisible();
    return panel;
}

const latestWriter = () => requests.findLast(req => req.model === 'qa/writer')?.all ?? '';

test('resumes automatic tracking on a later streamed reply while the panel is closed', async ({ page }) => {
    const panel = await tracker(page);
    await panel.locator('[name=import]').setInputFiles({ name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
    await panel.getByRole('tab', { name: 'Settings' }).click();
    await panel.getByLabel('Tracking connection').selectOption('tracker-qa');
    const automatic = panel.getByLabel('Update after each reply');
    await expect(automatic).toBeChecked();
    await automatic.uncheck();
    await automatic.check();
    let failed = false;
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const request = route.request().postDataJSON();
        if (!failed && request.messages[0]?.content.includes('Track what actually changed in the current scene')) {
            failed = true;
            await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'Please try again.' } }] } });
            return;
        }
        if (request.stream && request.model === 'qa/writer') {
            // The Stop button can disappear before a reply is committed.
            await page.locator('#mes_stop').evaluate(button => { button.style.display = 'none'; });
        }
        await route.fallback();
    });

    await reply(page, 'Tell me about the stolen lunch.');
    await expect(panel.getByRole('status')).toContainText('Update now');
    await panel.getByRole('button', { name: 'Close Story Tracker' }).click();
    await reply(page, 'Other scene: read the schedule.', true);
    await expect.poll(async () => JSON.parse(await readFile(path.join(userRoot, 'settings.json'), 'utf8'))
        .extension_settings.chloStoryTracker?.stories?.[0]?.records?.length).toBe(2);
    await tracker(page);
    await expect(panel.locator('[data-part=clock]')).toContainText('09:10');
});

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

            const settings = panel.getByRole('tab', { name: 'Settings' });
            const appearance = panel.locator('[data-part=appearance]');
            const close = panel.getByRole('button', { name: 'Close Story Tracker' });
            const collapse = panel.getByRole('button', { name: 'Collapse Story Tracker' });
            const [closeIcon, collapseIcon] = await Promise.all([close.locator('i').boundingBox(), collapse.locator('i').boundingBox()]);
            expect(closeIcon.y + closeIcon.height / 2).toBeCloseTo(collapseIcon.y + collapseIcon.height / 2);
            await settings.click();
            await appearance.getByText('Appearance', { exact: true }).click();
            await expect(appearance).toHaveAttribute('open', '');
            await close.click();
            await tracker(page);
            await expect(panel.getByRole('tab', { name: 'Tracker' })).toHaveAttribute('aria-selected', 'true');
            await expect(appearance).not.toHaveAttribute('open', '');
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
            await expect(panel.getByRole('tab')).toHaveText(['Tracker', 'Settings']);
            const overview = panel.getByRole('tabpanel', { name: 'Tracker', exact: true });
            await expect(overview.locator('details[data-section] > summary')).toHaveText(['Timeline', 'Cast', 'Thoughts', 'Bonds', 'Flashbacks']);

            const trackerTab = panel.getByRole('tab', { name: 'Tracker' });
            const settingsTab = panel.getByRole('tab', { name: 'Settings' });
            await trackerTab.press('End');
            await expect(settingsTab).toBeFocused();
            await expect(panel.getByText('First meeting.')).toBeHidden();
            const settings = panel.getByRole('tabpanel', { name: 'Settings' });
            await expect(settings.getByLabel('Flashback Lorebook')).toHaveValue(book);
            await settings.getByLabel('Tracking connection').selectOption('tracker-qa');
            await expect(settings.getByLabel('Update after each reply')).toBeChecked();
            const date = settings.getByLabel('Correct story date');
            const time = settings.getByLabel('Time (optional)');
            await expect(date).toHaveCSS('color-scheme', 'dark');
            await expect(time).toHaveCSS('color-scheme', 'dark');
            const [dateBox, timeBox] = await Promise.all([date.boundingBox(), time.boundingBox()]);
            expect(dateBox.y).toBeCloseTo(timeBox.y);
            expect(dateBox.width).toBeCloseTo(timeBox.width, 0);

            await settingsTab.press('Home');
            await expect(trackerTab).toBeFocused();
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
            for (const name of ['Cast', 'Thoughts', 'Bonds', 'Flashbacks']) await overview.getByText(name, { exact: true }).click();
            await expect(overview.getByText('Present: Archivist')).toBeVisible();
            await expect(overview.getByText(privateThought, { exact: false })).toBeVisible();
            await expect(overview.getByText('No relationship changes are recorded yet.')).toBeVisible();
            await expect(overview.getByText('Used in the last reply: The old picnic')).toBeVisible();
            await overview.getByText('The old picnic', { exact: true }).click();
            await expect(overview.getByText(memoryText)).toBeVisible();
            await overview.getByText('Timeline', { exact: true }).click();
            await expect(overview.getByText('First meeting.')).toBeHidden();
            await expect(overview.getByText(memoryText)).toBeVisible();
            await overview.getByText('Timeline', { exact: true }).click();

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
            await settingsTab.click();
            await date.fill('2017-08-30');
            await time.fill('10:45');
            await settings.getByRole('button', { name: 'Set story clock' }).click();
            await expect(panel.locator('[data-part=clock]')).toContainText('10:45');
        });
    });
}
