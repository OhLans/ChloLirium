import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const line = 'The lingonberry cookies were a dare, not a gift.';
const opening = 'The first thing I remembered was the orchard.';
const turn = opening + '\n\n' + 'A winter morning conversation. '.repeat(60)
    + '\n\n' + line + '\n\n' + 'The kettle whistled at the window. '.repeat(65);
let dataRoot, server, url, requests;

test.beforeEach(async ({ page }) => {
    test.setTimeout(75_000);
    page.setDefaultTimeout(10_000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-recall-'));
    const user = path.join(dataRoot, 'default-user');
    for (const dir of ['characters', 'chats/archivist', 'chats/other']) await mkdir(path.join(user, dir), { recursive: true });
    for (const file of ['archivist.png', 'other.png']) {
        await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', file));
    }
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.main_api = 'openai';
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
        requests.push(route.request().postDataJSON());
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'I remember our conversation.' } }] } });
    });
    await page.goto(url);
    await openChat(page);
});

test.afterEach(async () => {
    if (server?.exitCode === null && server.signalCode === null) {
        const done = once(server, 'exit');
        server.kill('SIGTERM');
        await done;
    }
    if (dataRoot) await rm(dataRoot, { recursive: true, force: true });
});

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

async function recall(page) {
    const rail = page.locator('#rn-left-rail [data-rn-key="extensions"]');
    await (await rail.isVisible() ? rail : page.locator('#extensions-settings-button > .drawer-toggle')).click();
    await page.locator('#rm_extensions_block').getByRole('button', { name: 'Recall', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Recall', exact: true });
    await expect(drawer).toBeVisible();
    return drawer;
}

function prompt() {
    return requests.at(-1)?.messages.map(item => item.content).join('\n') ?? '';
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test.describe(viewport.width === 390 ? 'phone' : 'desktop', () => {
        test.use({ viewport, hasTouch: viewport.width === 390, isMobile: viewport.width === 390 });

        test('searches original passages, attaches once, and automatically recalls only linked chapters', async ({ page }) => {
            const panel = await recall(page);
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

            const settings = await recall(page);
            await settings.getByText('Linked chats & automatic recall').click();
            await settings.getByRole('checkbox', { name: 'Chapter 02', exact: true }).check();
            await expect(settings.getByRole('checkbox', { name: 'Another Character', exact: true })).toHaveCount(0);
            await settings.getByRole('combobox', { name: 'Automatic recall', exact: true }).selectOption('words');
            await settings.getByRole('button', { name: 'Save linked chats', exact: true }).click();
            await expect(settings.getByText('Links saved for this chat.')).toBeVisible();
            await page.reload();
            await openChat(page);
            await reply(page, 'Do you remember the lingonberry cookies?');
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
