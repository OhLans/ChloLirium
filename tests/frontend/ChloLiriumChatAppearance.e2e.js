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
let dataRoot, server, url;

test.use({ video: 'off', viewport: { width: 1440, height: 900 } });

test.beforeAll(async () => {
    test.setTimeout(60_000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-chat-appearance-'));
    const user = path.join(dataRoot, 'default-user');
    await mkdir(path.join(user, 'characters'), { recursive: true });
    await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', 'qa-card.png'));
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.background = {
        name: 'cityscape medieval market.jpg',
        url: 'url("/backgrounds/cityscape%20medieval%20market.jpg")',
        fitting: 'classic',
    };
    Object.assign(settings.power_user, {
        chat_display: 3, hideChatAvatars_enabled: true, fast_ui_mode: false, mesIDDisplay_enabled: true,
        message_token_count_enabled: true, chat_width: 52,
    });
    settings.extension_settings.SillyTavernMoonlitEchoesTheme = {
        customTopBarColor: 'rgba(25, 30, 55, 0.4)',
        sheldBackgroundColor: 'rgba(52, 34, 28, 0.94)',
        sheldBlurStrength: 12,
        mobileSheldBlurStrength: 3,
    };
    await writeFile(path.join(user, 'settings.json'), JSON.stringify(settings));
    const config = path.join(dataRoot, 'config.yaml');
    await copyFile(path.join(root, 'default/config.yaml'), config);
    const reservation = createServer().listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    const { port } = reservation.address();
    await new Promise(resolve => reservation.close(resolve));
    url = 'http://127.0.0.1:' + port;
    server = spawn(process.execPath, ['server.js', '--configPath', config, '--dataRoot', dataRoot, '--port', String(port), '--browserLaunchEnabled', 'false', '--listen', 'false'], {
        cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    for (const pipe of [server.stdout, server.stderr]) pipe.on('data', chunk => { log = (log + chunk).slice(-6000); });
    for (let i = 0; i < 400 && server.exitCode === null; i++) {
        try { if ((await fetch(url + '/csrf-token')).ok) return; } catch { /* Starting. */ }
        await delay(100);
    }
    throw new Error('Chat appearance fixture did not start: ' + log);
});

test.afterAll(async () => {
    if (server?.exitCode === null) {
        const stopped = once(server, 'exit');
        server.kill('SIGTERM');
        await stopped;
    }
    if (dataRoot) await rm(dataRoot, { recursive: true, force: true });
});

async function waitReady(page) {
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.evaluate(() => document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click()));
    await expect(page.locator('#chlo-settings-heading')).toBeAttached();
    await expect(page.locator('#extensionsMenuButton')).toBeVisible();
}

async function openAppearance(page) {
    await page.locator('#extensionsMenuButton').click();
    const menu = page.locator('#extensionsMenu');
    await expect(menu.locator('#data_bank_wand_container')).toHaveCount(1);
    await menu.getByRole('button', { name: 'Chat appearance', exact: true }).click();
    const drawer = page.locator('#user-settings-block');
    await expect(drawer.getByRole('heading', { name: 'Chat appearance', exact: true })).toBeVisible();
    await expect(drawer.locator('#chat_display')).toHaveCount(1);
    await expect(menu).toBeHidden();
    return drawer;
}

async function seedConversation(page) {
    return page.evaluate(async () => {
        const app = await import('/script.js');
        await app.getCharacters();
        const ctx = SillyTavern.getContext();
        const firstCard = ctx.characters.findIndex(card => card.avatar === 'qa-card.png');
        if (firstCard < 0) throw new Error('Missing QA avatar: ' + ctx.characters.map(card => card.avatar).join(', '));
        await ctx.selectCharacterById(firstCard, { switchMenu: false });
        for (const [name, is_user, text, count] of [
            ['Lee', true, 'There is a light in the window.', 17],
            ['Seraphina', false, 'I left the lantern for you.\n\n"The rain will pass."\n\n*There is tea on the stove.*', 1252],
        ]) {
            const message = { name, is_user, is_system: false, send_date: '2026-01-01T10:00:00Z', mes: text, extra: { token_count: count } };
            app.chat.push(message);
            app.addOneMessage(message);
        }
        return app.chat.length - 1;
    });
}

const canvas = page => page.locator('#sheld').evaluate(shell => {
    const style = getComputedStyle(shell, '::before');
    return { background: style.backgroundColor, opacity: style.opacity, filter: style.backdropFilter, content: style.content };
});

test.beforeEach(async ({ page }) => {
    await page.goto(url);
    await waitReady(page);
});

test('Document uses the chat panel controls and text palette at desktop and phone width', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await drawer.getByRole('combobox', { name: 'Chat style', exact: true }).selectOption('Document');
    const start = { background: 'rgba(52, 34, 28, 0.94)', opacity: '1', filter: 'blur(12px)', content: '""' };
    await expect.poll(() => canvas(page)).toEqual(start);
    await drawer.getByRole('button', { name: 'Theme & Colors', exact: true }).click();
    await drawer.locator('summary').filter({ hasText: /^Chat panel$/ }).click();
    await drawer.locator('#cts-sheldBackgroundColor-text').fill('#203544');
    await drawer.locator('#cts-sheldBackgroundColor-text').press('Tab');
    await expect.poll(() => canvas(page)).toEqual({ ...start, background: 'rgba(32, 53, 68, 0.94)' });
    await page.evaluate(() => {
        const picker = document.getElementById('quote-color-picker');
        picker.dispatchEvent(new CustomEvent('change', { detail: { rgba: 'rgba(135, 186, 212, 1)' } }));
    });
    await expect(page.locator('#chat .mes_text q').last()).toHaveCSS('color', 'rgb(135, 186, 212)');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => canvas(page)).toEqual({ ...start, background: 'rgba(32, 53, 68, 0.94)', filter: 'blur(3px)' });
    await drawer.getByRole('button', { name: 'Chat Interface', exact: true }).click();
    await drawer.getByText('No Blur Effect', { exact: true }).click();
    await expect.poll(async () => (await canvas(page)).filter).toBe('none');
});

test('Echo, Whisper and Ripple remember their surfaces and retain artwork and independent avatars after reload', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const surface = drawer.getByRole('group', { name: 'Chat surface' });
    const hide = drawer.getByRole('checkbox', { name: 'Hide avatars in this style' });
    const last = page.locator('#chat .mes').last();
    await expect(style).toHaveValue('3');
    await expect(hide).toBeChecked();
    await expect(last.locator('.avatar')).toBeHidden();
    const echoArt = await last.locator('.mes_text').evaluate(node => getComputedStyle(node, '::before').backgroundImage);
    expect(echoArt).toContain('url(');
    await surface.getByRole('button', { name: 'Cards' }).click();
    await expect.poll(async () => (await canvas(page)).content).toBe('none');
    await expect.poll(() => last.locator('.mes_text').evaluate(node => getComputedStyle(node, '::before').backgroundImage)).toBe(echoArt);
    await style.selectOption('Whisper');
    await expect(surface.getByRole('button', { name: 'Canvas' })).toHaveAttribute('aria-pressed', 'true');
    await expect(hide).not.toBeChecked();
    await expect.poll(() => last.evaluate(node => getComputedStyle(node, '::before').backgroundImage)).toContain('url(');
    await surface.getByRole('button', { name: 'Cards' }).click();
    await expect.poll(async () => (await canvas(page)).content).toBe('none');
    await style.selectOption('Ripple');
    await expect(last.locator('.avatar')).toBeVisible();
    await expect(surface.getByRole('button', { name: 'Canvas' })).toHaveAttribute('aria-pressed', 'true');
    await surface.getByRole('button', { name: 'Cards' }).click();
    await expect(last.locator('.avatar')).toBeVisible();
    await style.selectOption('Echo');
    await expect(hide).toBeChecked();
    await expect(surface.getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => {
        const data = JSON.parse(await readFile(path.join(dataRoot, 'default-user/settings.json'), 'utf8'));
        const prefs = data.power_user.chat_appearance;
        return [data.power_user.chat_display, prefs?.surface, prefs?.hideAvatars];
    }).toEqual([3, { 3: 'cards', 4: 'cards', 6: 'cards' }, { 3: true }]);
    await page.reload();
    await waitReady(page);
    await openAppearance(page);
    await expect(hide).toBeChecked();
    await expect(surface.getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true');
    await style.selectOption('Ripple');
    await expect(hide).not.toBeChecked();
});

test('Tide and Bubbles have distinct layouts, a detached composer, and readable message details', async ({ page }) => {
    const lastId = await seedConversation(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    await style.selectOption('Tide');
    await expect.poll(async () => (await canvas(page)).content).toBe('none');
    const turn = page.locator('#chat .mes').last();
    await expect(turn.locator('.avatar')).toBeVisible();
    const text = turn.locator('.mes_text');
    await expect(text.locator('p')).toHaveCount(3);
    await expect(text.locator('p').first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await style.selectOption('Bubbles');
    await expect(text).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(text.locator('p').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(turn.locator('.chlo-message-meta .mesIDDisplay')).toHaveText(String(lastId).padStart(2, '0'));
    await expect(turn.locator('.chlo-message-meta .tokenCounterDisplay')).toHaveText('1,252 tokens');
    await drawer.getByText('Message details & layout', { exact: true }).click();
    await drawer.getByRole('checkbox', { name: 'Message numbers' }).uncheck();
    await expect(turn.locator('.mesIDDisplay')).toBeHidden();
    await expect(turn.locator('.tokenCounterDisplay')).toBeVisible();
    await drawer.getByRole('button', { name: 'Right', exact: true }).click();
    await drawer.getByRole('slider', { name: 'Chat height', exact: true }).press('Home');
    await drawer.getByRole('slider', { name: 'Composer width', exact: true }).press('Home');
    await drawer.getByRole('slider', { name: 'Composer height', exact: true }).press('End');
    await drawer.getByRole('slider', { name: 'Composer corner radius', exact: true }).press('End');
    const layout = page.locator('#sheld');
    const composer = page.locator('#send_form');
    await expect(composer).toHaveCSS('border-radius', '32px');
    await expect(page.locator('#send_textarea')).not.toHaveCSS('min-height', '50px');
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    await expect(page.locator('#extensionsMenuButton')).toBeFocused();
    const frame = await layout.boundingBox();
    expect(frame.x + frame.width).toBeCloseTo(1440 - 16, 0);
    expect(frame.height).toBeLessThan(550);
    expect((await composer.boundingBox()).width).toBeLessThan(frame.width * .8);
    await page.setViewportSize({ width: 390, height: 700 });
    await expect.poll(() => page.evaluate(() => {
        const rect = id => document.getElementById(id).getBoundingClientRect();
        const shell = rect('sheld'), form = rect('send_form'), chat = rect('chat');
        return {
            sideMargins: form.left > shell.left && form.right < shell.right,
            bottomMargin: form.bottom < shell.bottom && form.bottom <= innerHeight,
            gapAboveComposer: form.top > chat.bottom,
            fitsViewport: document.documentElement.scrollWidth <= innerWidth,
        };
    })).toEqual({ sideMargins: true, bottomMargin: true, gapAboveComposer: true, fitsViewport: true });
    await page.locator('#send_textarea').fill('A draft stays editable.');
    await expect(page.locator('#send_textarea')).toHaveValue('A draft stays editable.');
});
