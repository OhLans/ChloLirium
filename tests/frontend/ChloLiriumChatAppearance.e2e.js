import { dismissTool, openJournalOptions, openTool, showMessageBar } from './frontent-test-utils.js';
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
let dataRoot, server, url, initialSettings;

test.use({ video: 'off', viewport: { width: 1440, height: 900 } });

test.beforeAll(async () => {
    test.setTimeout(60_000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-chat-appearance-'));
    const user = path.join(dataRoot, 'default-user');
    await mkdir(path.join(user, 'characters'), { recursive: true });
    await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', 'qa-card.png'));
    await copyFile(path.join(root, 'default/content/default_Seraphina.png'), path.join(user, 'characters', 'qa-other.png'));
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.background = {
        name: 'cityscape medieval market.jpg',
        url: 'url("/backgrounds/cityscape%20medieval%20market.jpg")',
        fitting: 'classic',
    };
    Object.assign(settings.power_user, {
        theme: 'QA initial',
        chat_display: 3, hideChatAvatars_enabled: true, chat_appearance: { surface: {}, hideAvatars: { 3: true } }, fast_ui_mode: false, mesIDDisplay_enabled: true,
        message_token_count_enabled: true, chat_width: 52,
    });
    settings.extension_settings.SillyTavernMoonlitEchoesTheme = {
        customTopBarColor: 'rgba(25, 30, 55, 0.4)',
        sheldBackgroundColor: 'rgba(52, 34, 28, 0.94)',
        sheldBlurStrength: 12,
        mobileSheldBlurStrength: 3,
    };
    initialSettings = JSON.stringify(settings);
    await writeFile(path.join(user, 'settings.json'), initialSettings);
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
    const events = await page.evaluateHandle(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs);
    await page.waitForFunction(emitted => emitted.has('app_ready'), events);
    await events.dispose();
    await page.evaluate(() => document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click()));
    await expect(page.locator('#chlo-settings-heading')).toBeAttached();
    await page.locator('#preloader').waitFor({ state: 'detached' });
    await expect(page.locator('#extensionsMenuButton')).toBeAttached();
}

async function openAppearance(page) {
    await showMessageBar(page);
    await page.locator('#extensionsMenuButton').click();
    const menu = page.locator('#extensionsMenu');
    await menu.getByRole('button', { name: 'Chat Appearance', exact: true }).click();
    const drawer = page.locator('#user-settings-block');
    await expect(drawer.getByRole('heading', { name: 'Chat appearance', exact: true })).toBeVisible();
    await expect(drawer.locator('#chat_display')).toHaveCount(1);
    await expect(menu).toBeHidden();
    return drawer;
}

async function openInterfaceSettings(page, section) {
    await openTool(page, 'usersettings');
    const drawer = page.locator('#user-settings-block');
    await drawer.getByRole('button', { name: /^Interface / }).click();
    await drawer.getByRole('button', { name: section }).click();
    return drawer;
}

async function saveAppearance(page) {
    const name = await page.evaluate(async () => {
        const { updateTheme, getAppliedThemeName } = await import('/scripts/power-user.js');
        await updateTheme();
        return getAppliedThemeName();
    });
    return JSON.parse(await readFile(path.join(dataRoot, 'default-user/themes', name + '.json'), 'utf8'));
}

async function importAppearanceTheme(page, theme) {
    await page.locator('#ui_preset_import_file').setInputFiles({
        name: `${theme.name}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(theme)),
    });
    await expect(page.locator('#themes option').filter({ hasText: theme.name })).toHaveCount(1);
}

async function seedConversation(page, withAlternates = false, withReasoning = false, repeats = 11) {
    return page.evaluate(async ({ alternates, reasoning, repeats }) => {
        const app = await import('/script.js');
        await app.getCharacters();
        const ctx = SillyTavern.getContext();
        const firstCard = ctx.characters.findIndex(card => card.avatar === 'qa-card.png');
        if (firstCard < 0) throw new Error('Missing QA avatar: ' + ctx.characters.map(card => card.avatar).join(', '));
        await ctx.selectCharacterById(firstCard, { switchMenu: false });
        const turns = [
            ['Lee', true, 'There is a light in the window.', 17],
            ['Seraphina', false, 'I left the lantern for you.\n\n"The rain will pass."\n\n*There is tea on the stove.*', 1252],
        ];
        if (alternates) {
            const long = 'The rain fell across the whole street, leaving each window dark but one. '.repeat(repeats).trim();
            turns.unshift(['Seraphina', false, long, 1213]);
            turns[1][2] = long;
            turns[2][2] = long + '\n\nThe lantern is still lit.';
        }
        for (const [name, is_user, text, count] of turns) {
            const message = { name, is_user, is_system: false, send_date: '2026-01-01T10:00:00Z', mes: text, extra: { token_count: count } };
            if (reasoning && !is_user) {
                message.extra.reasoning = 'The lantern will guide us.';
                message.extra.reasoning_duration = 44000;
            }
            if (alternates && !is_user) {
                message.swipes = [text, 'The lamp never went out.'];
                message.swipe_id = 0;
                message.swipe_info = [
                    { send_date: message.send_date, extra: { token_count: count } },
                    { send_date: message.send_date, extra: { token_count: 21 } },
                ];
            }
            app.chat.push(message);
            app.addOneMessage(message);
        }
        if (alternates) app.showSwipeButtons();
        return app.chat.length - 1;
    }, { alternates: withAlternates, reasoning: withReasoning, repeats });
}

const canvas = page => page.locator('#sheld').evaluate(shell => {
    const style = getComputedStyle(shell, '::before');
    return { background: style.backgroundColor, opacity: style.opacity, filter: style.backdropFilter, content: style.content };
});

async function checkCanvasEdges(page, name, width) {
    const shell = page.locator('#sheld');
    const { borders, ...edges } = await shell.evaluate(el => {
        const sheet = getComputedStyle(el, '::before');
        const frame = el.getBoundingClientRect();
        const chat = getComputedStyle(el.querySelector('#chat'));
        return {
            square: sheet.borderRadius === '0px' && sheet.borderTopWidth === '0px' && sheet.boxShadow === 'none',
            edges: [sheet.top, sheet.right, sheet.bottom, sheet.left],
            borders: [...el.querySelectorAll('#chat > .mes:not(.smallSysMes, .lastInContext)')].map(row => {
                const css = getComputedStyle(row);
                return [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth];
            }),
            bottomGap: Math.round(window.innerHeight - frame.bottom),
            filter: sheet.backdropFilter, mask: sheet.maskImage, textMask: chat.maskImage, gutter: chat.scrollbarGutter,
        };
    });
    const framed = ['Ripple', 'Whisper', 'Veil', 'Hush'].includes(name);
    for (const border of borders) {
        expect(border, name + ' Canvas at ' + width).toEqual(Array(4).fill(framed ? '1px' : '0px'));
    }
    expect(edges, name + ' Canvas at ' + width).toEqual({
        square: true, edges: Array(4).fill('0px'), bottomGap: 0,
        filter: name === 'Document' ? 'blur(15px)' : 'none', mask: 'none', textMask: 'none', gutter: name === 'Echo' ? 'stable' : 'auto',
    });
    await expect(page.locator('#chat')).toHaveCSS('scrollbar-color', / rgba\(0, 0, 0, 0\)$/);
    if (width === 1440) {
        await page.locator('#chat').hover();
        await expect(page.locator('#chat')).toHaveCSS('scrollbar-color', /^(?!rgba\(0, 0, 0, 0\) ).+ rgba\(0, 0, 0, 0\)$/);
    }
}

test.beforeEach(async ({ page }) => {
    await rm(path.join(dataRoot, 'default-user/speaker-styles.json'), { force: true });
    await writeFile(path.join(dataRoot, 'default-user/settings.json'), initialSettings);
    await writeFile(path.join(dataRoot, 'default-user/themes/QA initial.json'), JSON.stringify({ name: 'QA initial' }));
    await page.goto(url);
    await waitReady(page);
});

async function expandAppearance(drawer, key) {
    const section = drawer.locator(`details[data-section="${key}"]`);
    if (!await section.evaluate(el => el.open)) await section.locator(':scope > summary').click();
    await expect(section).toHaveJSProperty('open', true);
}

test('Theme & Colors saves independent collapsed navigator preferences without changing the top portraits', async ({ page }) => {
    test.setTimeout(90_000);
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const colors = drawer.locator('[data-settings-page="appearance-colors"]');
    for (const id of ['hotswapEnabled', 'cts-favoriteSymbol', 'cts-checkbox-favoriteSymbolAnimation', 'toastr_position', 'reduced_motion', 'play_message_sound', 'font_scale', 'blur_strength']) {
        await expect(colors.locator('#' + id)).toHaveCount(1);
    }
    await expect(drawer.locator('#show_card_avatar_urls, #bogus_folders, [data-appearance-setting="customCSS-ChatGradientBlur"], [data-appearance-setting="enableMobile-horizontal_hotswap"]')).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Theme & Colors', exact: true }).click();
    await colors.getByText('Navigation & portraits', { exact: true }).click();
    const auto = colors.getByLabel('Auto-hide navigator buttons');
    const portraits = colors.getByLabel('Show bottom portraits when collapsed');
    await expect(auto).toBeChecked();
    await expect(portraits).toBeChecked();
    const hotswap = colors.locator('#hotswapEnabled');
    await hotswap.uncheck();
    await expect(page.locator('body')).toHaveClass(/no-hotswap/);
    await hotswap.check();
    await expect(page.locator('body')).not.toHaveClass(/no-hotswap/);
    await auto.uncheck();
    await expect(portraits).toBeChecked();
    await portraits.uncheck();
    const saved = await saveAppearance(page);
    expect(saved).toMatchObject({ auto_hide_navigator_buttons: false, show_collapsed_portraits: false });
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    const left = page.locator('#rn-collapse');
    const top = page.locator('#rn-toggle-top');
    const pair = page.locator('#rn-manager-duplicates');
    await expect(pair).toBeVisible();
    await left.click();
    await expect(pair).toBeHidden();
    await expect(page.locator('#persona-management-button > .drawer-toggle')).toBeVisible();
    await top.click();
    await page.mouse.move(640, 340);
    await expect(left).toHaveCSS('opacity', '1');
    await expect(top).toHaveCSS('opacity', '1');
    const arrow = await left.boundingBox();
    expect(page.viewportSize().height - arrow.y - arrow.height).toBeCloseTo(6, 0);
    await left.click();
    await top.click();
    await expect(pair).toBeVisible();
    await page.reload();
    await waitReady(page);
    await openInterfaceSettings(page, /^Theme & Colors/);
    await colors.getByText('Navigation & portraits', { exact: true }).click();
    await expect(auto).not.toBeChecked();
    await expect(portraits).not.toBeChecked();
    await auto.check();
    await expect(portraits).not.toBeChecked();
    await expect(page.locator('body')).not.toHaveClass(/rn-keep-switches/);
    await expect(page.locator('body')).toHaveClass(/rn-hide-portraits/);
    await page.setViewportSize({ width: 390, height: 844 });
    await colors.getByText('Notifications & accessibility', { exact: true }).click();
    const position = colors.getByLabel('Notification position');
    await position.selectOption({ index: 1 });
    expect(await page.evaluate(() => toastr.options.positionClass)).toBe(await position.inputValue());
    expect(await colors.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test('Appearance switches use the theme text and chat positions share the whole row', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await expandAppearance(drawer, 'Layout');
    const group = drawer.getByRole('group', { name: 'Chat position', exact: true });
    const checkbox = drawer.getByRole('checkbox', { name: 'Panel glass', exact: true });
    await expandAppearance(drawer, 'Glass');
    await checkbox.check();
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(group).toBeVisible();
        const layout = await group.evaluate(el => {
            const buttons = [...el.children].map(c => c.getBoundingClientRect());
            const right = el.getBoundingClientRect().right - buttons.at(-1).right;
            return { widths: buttons.map(b => b.width), right };
        });
        expect.soft(layout.right).toBeLessThan(6);
        expect.soft(Math.max(...layout.widths) - Math.min(...layout.widths)).toBeLessThan(1);
        const colors = await checkbox.evaluate(el => [getComputedStyle(el, '::before').backgroundColor, getComputedStyle(el).color]);
        expect.soft(colors[0]).toBe(colors[1]);
    }
});

test('Damon stays put behind desktop drawers and the wand preserves the draft and placement', async ({ page }) => {
    await seedConversation(page);
    const host = page.locator('#chlo-damon');
    await page.evaluate(async () => (await import('/scripts/chlolirium/memory/index.js')).openDamon());
    const draft = host.getByLabel('Ask Damon');
    await draft.fill('Still drafting');
    const move = host.locator('[data-action=move]');
    await move.press('Shift+ArrowRight');
    const full = await host.boundingBox();
    const settings = page.locator('#user-settings-block');
    await openAppearance(page);
    await expect.soft(host).toHaveCSS('left', full.x + 'px');
    await settings.getByRole('button', { name: 'Close chat appearance' }).click();
    await expect(settings).toBeHidden();
    const toggle = async label => {
        await page.locator('#extensionsMenuButton').click();
        await page.locator('#extensionsMenu').getByRole('button', { name: label }).click();
        await expect(page.locator('#extensionsMenu')).toBeHidden();
    };
    await toggle('Hide Damon');
    await expect(host).toBeHidden();
    await toggle('Show Damon');
    await expect(draft).toHaveValue('Still drafting');
    await expect.poll(() => host.boundingBox()).toEqual(full);
    await host.getByLabel('Minimize assistant').click();
    const mini = host.locator('.mini');
    await mini.press('Shift+ArrowRight');
    const point = await mini.boundingBox();
    const quick = page.locator('#rn-left-actions [data-rn-key="quickreplies"]');
    await quick.click();
    await expect(page.locator('#chlo-quick-replies-drawer')).toHaveClass(/openDrawer/);
    await expect.poll(() => mini.boundingBox()).toEqual(point);
    await quick.click();
    await toggle('Hide Damon');
    await toggle('Show Damon');
    await expect.poll(() => mini.boundingBox()).toEqual(point);
    await mini.click();
    await expect(draft).toHaveValue('Still drafting');
    await toggle('Hide Damon');
});

test('composer separates chat actions, media and wand shortcuts at desktop and phone width', async ({ page }) => {
    test.setTimeout(60_000);
    await seedConversation(page);
    const wand = page.locator('#extensionsMenuButton');
    const wandMenu = page.locator('#extensionsMenu');
    const mediaButton = page.getByRole('button', { name: 'Chat media', exact: true });
    const mediaMenu = page.getByRole('group', { name: 'Chat media', exact: true });
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        const phone = viewport.width < 1000;
        if (phone) {
            await expect(page.locator('body')).toHaveClass(/chlo-phone/);
            const toggle = page.locator('#qr_toggle_button');
            if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
        }
        // Measure both buttons in one frame while the composer is settling after resize.
        const [wandBox, mediaBox] = await mediaButton.evaluate(media =>
            [document.getElementById('extensionsMenuButton'), media].map(button => button.getBoundingClientRect().toJSON()),
        );
        if (phone) expect(mediaBox.y).toBeGreaterThanOrEqual(wandBox.y + wandBox.height);
        else expect(mediaBox.x - (wandBox.x + wandBox.width)).toBeGreaterThanOrEqual(5);
        expect(mediaBox.width).toBeCloseTo(wandBox.width, 0);
        expect(mediaBox.height).toBeCloseTo(wandBox.height, 0);
        if (!phone) expect(mediaBox.y + mediaBox.height / 2).toBeCloseTo(wandBox.y + wandBox.height / 2, 0);
        await wand.click();
        await expect(wandMenu.getByRole('button')).toHaveText(['Chat Appearance', 'Preset Control', 'Story Tracker', 'Show Damon']);
        await expect(wandMenu).toBeInViewport({ ratio: 1 });
        await expect(page.locator('#manageAttachments')).toBeHidden();
        const hamburger = page.locator('#options_button');
        const options = page.locator('#options');
        await expect(hamburger).toBeInViewport({ ratio: 1 });
        expect((await hamburger.boundingBox()).x).toBeLessThan(wandBox.x);
        await hamburger.press('Enter');
        await expect(wandMenu).toBeHidden();
        await expect(hamburger).toHaveAttribute('aria-expanded', 'true');
        await expect(options.getByRole('button')).toHaveText(['Delete Messages', 'Continue']);
        await expect(options).toBeInViewport({ ratio: 1 });
        await expect(options.locator('#option_delete_mes')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(options).toBeHidden();
        await expect(hamburger).toBeFocused();
        await hamburger.click();

        await mediaButton.press('Enter');
        await expect(options).toBeHidden();
        await expect(mediaButton).toHaveAttribute('aria-expanded', 'true');
        await expect(mediaMenu.getByRole('button')).toHaveText(['Show Gallery', 'Attach a File']);
        await expect(mediaMenu).toBeInViewport({ ratio: 1 });
        await expect(mediaMenu.getByRole('button', { name: 'Show Gallery' })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(mediaMenu).toBeHidden();
        await expect(mediaButton).toBeFocused();
    }

    await mediaButton.click();
    const picker = page.waitForEvent('filechooser');
    await mediaMenu.getByRole('button', { name: 'Attach a File' }).click();
    const fileInput = (await picker).element();
    await expect.poll(() => fileInput.getAttribute('id')).toBe('file_form_input');
    await expect(mediaMenu).toBeHidden();
    await mediaButton.click();
    await mediaMenu.getByRole('button', { name: 'Show Gallery' }).click();
    await expect(page.locator('#gallery')).toBeVisible();
    await expect(mediaMenu).toBeHidden();
});

test('the hamburger opens bulk message deletion on desktop and phone', async ({ page }) => {
    const messageCount = (await seedConversation(page, true)) + 1;
    const messages = page.locator('#chat > .mes');
    const hamburger = page.locator('#options_button');
    const menu = page.locator('#options');
    const controls = page.locator('#dialogue_del_mes');

    await hamburger.click();
    await menu.getByRole('button', { name: 'Delete Messages', exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(controls).toBeVisible();
    await messages.nth(messageCount - 2).click();
    await expect(messages.filter({ has: page.locator('.del_checkbox:checked') })).toHaveCount(2);
    await controls.getByText('Cancel', { exact: true }).click();
    await expect(messages).toHaveCount(messageCount);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator('body')).toHaveClass(/chlo-phone/);
    const toggle = page.locator('#qr_toggle_button');
    if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    await hamburger.click();
    await menu.getByRole('button', { name: 'Delete Messages', exact: true }).click();
    await expect(menu).toBeHidden();
    await expect(controls).toBeVisible();
    await messages.nth(messageCount - 2).click();
    await expect(messages).toHaveCount(messageCount);
    await controls.getByText('Delete', { exact: true }).click();
    await expect(messages).toHaveCount(messageCount - 2);
    await expect(hamburger).toBeVisible();
});

test('the hamburger continues the current message without adding a turn', async ({ page }) => {
    const messageCount = (await seedConversation(page)) + 1;
    await page.route('**/api/backends/chat-completions/generate', route => route.fulfill({
        json: { choices: [{ message: { role: 'assistant', content: 'The kettle whistles.' }, finish_reason: 'stop' }] },
    }));
    await page.evaluate(async () => {
        const { oai_settings } = await import('/scripts/openai.js');
        oai_settings.stream_openai = false;
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.openrouter_model = 'qa/writer';
        (await import('/script.js')).setOnlineStatus('Connected');
    });
    await page.locator('#options_button').click();
    await page.locator('#options').getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.locator('#options')).toBeHidden();
    const messages = page.locator('#chat > .mes');
    await expect(messages.last().locator('.mes_text')).toContainText('The kettle whistles.');
    await expect(messages.last().locator('.mes_text')).toContainText('I left the lantern for you.');
    await expect(messages).toHaveCount(messageCount);
});

test('Document uses the chat panel controls and text palette at desktop and phone width', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await drawer.getByRole('combobox', { name: 'Chat style', exact: true }).selectOption('Document');
    await expandAppearance(drawer, 'Glass');
    await expect(drawer.locator('#atelier-blur')).toBeHidden();
    await expect(drawer.locator('#atelier-pageBlur')).toBeVisible();
    const start = { background: 'rgba(52, 34, 28, 0.94)', opacity: '1', filter: 'blur(15px)', content: '""' };
    await expect.poll(() => canvas(page)).toEqual(start);
    await checkCanvasEdges(page, 'Document', page.viewportSize().width);
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await drawer.getByText('Theme color defaults', { exact: true }).click();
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
    await expect.poll(() => canvas(page)).toEqual({ ...start, background: 'rgba(32, 53, 68, 0.94)' });
    await checkCanvasEdges(page, 'Document', 390);
    await drawer.getByRole('button', { name: 'Back to Document · Canvas' }).click();
    await drawer.getByRole('button', { name: 'Theme & Colors', exact: true }).click();
    await drawer.getByText('Interface effects', { exact: true }).click();
    await drawer.getByText('No Blur Effect', { exact: true }).click();
    await expect.poll(async () => (await canvas(page)).filter).toBe('none');
});

test('Speaker Styles opens below Chat Interface without a chat and search reveals its effects and CSS', async ({ page }) => {
    await openTool(page, 'usersettings');
    const drawer = page.locator('#user-settings-block');
    const back = drawer.getByRole('button', { name: 'Back', exact: true });
    const panel = drawer.locator('.chlo-speaker-settings');
    await expect(drawer.locator('.chlo-settings-home').getByRole('button', { name: /^Speaker Styles/ })).toHaveCount(0);
    await drawer.getByRole('button', { name: /^Interface / }).click();
    const overview = drawer.locator('[data-settings-page="interface"]');
    const titles = await overview.locator('.chlo-settings-category strong').allTextContents();
    expect(titles.slice(1, 5)).toEqual(['Chat Interface', 'Speaker Styles', 'Mobile Interface', 'Story Tracker']);
    await overview.getByRole('button', { name: /^Speaker Styles/ }).click();
    await expect(drawer.getByRole('heading', { name: 'Speaker Styles' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Character', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByLabel('Font source')).toBeVisible();
    await expect(drawer.locator('#chat_display')).toBeHidden();
    for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        const titleEnd = await drawer.locator('#chlo-settings-heading').evaluate(heading => {
            const text = document.createRange();
            text.selectNodeContents(heading);
            return text.getBoundingClientRect().right;
        });
        expect(titleEnd).toBeLessThan((await drawer.getByRole('button', { name: 'Save changes' }).boundingBox()).x);
    }
    await panel.getByText('Name font & effects', { exact: true }).click();
    await back.click();
    await expect(overview).toBeVisible();
    await back.click();
    const search = drawer.getByRole('searchbox', { name: 'Search settings' });
    for (const [term, role] of [['Persona name', 'Persona'], ['Character font', 'Character']]) {
        await search.fill(term);
        await drawer.locator('.chlo-settings-results').getByRole('button', { name: role + ' Speaker Styles', exact: true }).click();
        await expect(panel.getByRole('button', { name: role, exact: true })).toHaveAttribute('aria-pressed', 'true');
        await back.click();
    }
    for (const term of ['Glow', 'Gradient', 'Name CSS']) {
        await search.fill(term);
        await drawer.locator('.chlo-settings-results').getByRole('button', { name: term + ' Speaker Styles', exact: true }).click();
        await expect(panel.getByLabel(term, { exact: true })).toBeFocused();
        await back.click();
        await expect(search).toHaveValue(term);
    }
});

test('speaker styles stay with each avatar and share controls across appearance menus', async ({ page, browser }) => {
    test.setTimeout(60_000);
    const user = path.join(dataRoot, 'default-user');
    const characterPng = path.join(user, 'characters', 'qa-card.png');
    const originalCard = await readFile(characterPng);
    const fontFile = 'QA Font.woff2';
    const fontPath = path.join(user, 'fonts', fontFile);
    await rm(fontPath, { force: true });
    for (const avatar of ['qa-persona.png', 'qa-guest.png']) {
        await copyFile(characterPng, path.join(user, 'User Avatars', avatar));
    }
    await page.evaluate(async () => {
        const { initPersona, setUserAvatar } = await import('/scripts/personas.js');
        await initPersona('qa-persona.png', 'Lee', '', '');
        await initPersona('qa-guest.png', 'Lee', '', '');
        await setUserAvatar('qa-persona.png');
    });
    await seedConversation(page);
    const addSpeakerMessages = async page => page.evaluate(async () => {
        const app = await import('/script.js');
        for (const speaker of [
            { name: 'Lee', is_user: true, force_avatar: app.getThumbnailUrl('persona', 'qa-persona.png') },
            { name: 'Lee', is_user: true, force_avatar: '/User Avatars/qa-guest.png' },
            { name: 'Seraphina', is_user: false, original_avatar: 'qa-other.png' },
        ]) {
            const message = { is_system: false, mes: 'I heard the latch. "A visitor?"', send_date: '2026-01-01T10:00:00Z', ...speaker };
            app.chat.push(message);
            app.addOneMessage(message);
        }
    });
    await addSpeakerMessages(page);

    const drawer = await openInterfaceSettings(page, /^Speaker Styles/);
    const settings = drawer.locator('.chlo-speaker-settings');
    const speaker = settings.getByRole('combobox', { name: 'Speaker', exact: true });
    const selectRole = name => settings.getByRole('button', { name, exact: true }).click();
    const field = name => settings.getByLabel(name, { exact: true });
    const turn = avatar => page.locator(`#chat > .mes[data-speaker-avatar="${avatar}"]`).last();
    const character = turn('qa-card.png');
    const secondCharacter = turn('qa-other.png');
    const persona = turn('qa-persona.png');
    const otherPersona = turn('qa-guest.png');

    await expect(settings.getByLabel('Glow', { exact: true })).toBeVisible();
    await expect(speaker).toHaveValue('qa-card.png');
    await speaker.selectOption('');
    await field('Text color').fill('#e2c4ac');
    await speaker.selectOption('qa-card.png');
    await field('Name color').fill('#c191a9');
    await field('Dialogue color').fill('#d4a9cc');
    const listedFonts = page.waitForResponse(response => response.url().endsWith('/api/chat-fonts') && response.ok());
    await field('Font source').selectOption('file');
    expect(await (await listedFonts).json()).toEqual([]);
    await copyFile(path.join(root, 'public/webfonts/NotoSans/NotoSans-Regular.woff2'), fontPath);
    await settings.getByText('Name font & effects', { exact: true }).click();
    await settings.getByText('Name font & effects', { exact: true }).click();
    await expect(field('Font file').locator('option', { hasText: fontFile })).toHaveCount(1);
    await field('Font file').selectOption(fontFile);
    await expect(character.locator('.name_text')).toHaveCSS('font-family', /Chat font: QA Font\.woff2/);
    expect(await page.evaluate(async () => (await document.fonts.load('bold 16px "Chat font: QA Font.woff2"')).map(font => font.status))).toEqual(['loaded']);
    await field('Glow').selectOption('on');
    await field('Glow color').fill('#b284dd');
    await expect(character.locator('.name_text')).toHaveCSS('text-shadow', 'rgb(178, 132, 221) 0px 0px 6px');
    await field('Shadow').selectOption('on');
    await field('Shadow color').fill('#253648');
    const characterName = character.locator('.name_text');
    await expect(characterName).toHaveCSS('text-shadow', 'rgb(178, 132, 221) 0px 0px 6px, rgb(37, 54, 72) 2px 2px 6px');
    const baseSize = await characterName.evaluate(name => parseFloat(getComputedStyle(name).fontSize));
    await field('Name size').fill('150');
    await expect.poll(async () => await characterName.evaluate(name => parseFloat(getComputedStyle(name).fontSize)) / baseSize).toBeCloseTo(1.5, 2);
    await field('Gradient').selectOption('on');
    await field('Gradient start color').fill('#eaba96');
    await field('Gradient end color').fill('#c191a9');
    const gradientName = characterName.locator('.chlo-speaker-name-fill');
    const gradient = 'linear-gradient(90deg in oklab, rgb(234, 186, 150), rgb(193, 145, 169))';
    const effectLayer = characterName.locator('.chlo-speaker-name-gradient');
    const effectShadows = layer => layer.evaluate(node => getComputedStyle(node, '::before').textShadow);
    await expect(gradientName).toHaveCSS('background-image', gradient);
    await expect(gradientName).toHaveCSS('filter', 'none');
    await expect(gradientName).toHaveCSS('text-shadow', 'none');
    await expect(effectLayer).toHaveAttribute('data-speaker-label', await gradientName.textContent());
    await expect.poll(() => effectShadows(effectLayer)).toBe('rgb(178, 132, 221) 0px 0px 6px, rgb(37, 54, 72) 2px 2px 6px');
    await expect(secondCharacter.locator('.chlo-speaker-name-fill')).toHaveCSS('background-image', 'none');
    await field('Shadow').selectOption('off');
    await expect.poll(() => effectShadows(effectLayer)).toBe('rgb(178, 132, 221) 0px 0px 6px');
    await field('Shadow').selectOption('on');
    await field('Gradient').selectOption('off');
    await expect(gradientName).toHaveCSS('background-image', 'none');
    await expect(characterName).toHaveCSS('text-shadow', 'rgb(178, 132, 221) 0px 0px 6px, rgb(37, 54, 72) 2px 2px 6px');
    await field('Gradient').selectOption('on');
    await expect(character.locator('.mes_text q')).toHaveCSS('color', 'rgb(212, 169, 204)');
    await expect(secondCharacter.locator('.mes_text p')).toHaveCSS('color', 'rgb(226, 196, 172)');
    await expect(secondCharacter.locator('.name_text')).not.toHaveCSS('color', 'rgb(193, 145, 169)');

    await selectRole('Persona');
    await expect(speaker).toHaveValue('qa-persona.png');
    await field('Text color').fill('#92c7b1');
    await field('Name color').fill('#84bbd7');
    await field('Dialogue color').fill('#acd4ec');
    await page.route('https://fonts.googleapis.com/css2?**', route => route.fulfill({ contentType: 'text/css', body: '/* font request */' }));
    const googleFont = page.waitForRequest(request => request.url().startsWith('https://fonts.googleapis.com/css2?'));
    await field('Font source').selectOption('google');
    await field('Font name').fill('Cormorant Garamond');
    await field('Font name').press('Tab');
    expect([...new URL((await googleFont).url()).searchParams]).toEqual([['family', 'Cormorant Garamond'], ['display', 'swap']]);
    await expect(persona.locator('.name_text')).toHaveCSS('font-family', /Cormorant Garamond/);
    await field('Shadow').selectOption('on');
    await field('Shadow offset').press('End');
    await expect(persona.locator('.name_text')).toHaveCSS('text-shadow', 'rgb(0, 0, 0) 12px 12px 6px');
    await expect(settings.getByText('Custom CSS', { exact: true })).toBeVisible();
    await field('Message CSS').fill('text-align: left;');
    await field('Name CSS').fill('text-transform: uppercase;');
    await field('Name CSS').press('Tab');
    await expect(persona.locator('.mes_text p')).toHaveCSS('color', 'rgb(146, 199, 177)');
    await expect(persona.locator('.mes_text q')).toHaveCSS('color', 'rgb(172, 212, 236)');
    await expect(persona.locator('.name_text')).toHaveCSS('text-transform', 'uppercase');
    await expect(otherPersona.locator('.name_text')).not.toHaveCSS('text-transform', 'uppercase');
    await expect(otherPersona.locator('.mes_text q')).not.toHaveCSS('color', 'rgb(172, 212, 236)');

    await drawer.getByRole('button', { name: 'Close User Settings' }).click();
    await openAppearance(page);
    await expandAppearance(drawer, 'Glass');
    await drawer.getByRole('button', { name: 'Speaker Styles', exact: true }).click();
    await expect(drawer.locator('#chlo-speaker-target')).toHaveCount(1);
    await expect(field('Name color')).toHaveValue('#84bbd7');
    await selectRole('Character');
    await expect(field('Font file')).toHaveValue(fontFile);
    await expect(field('Name color')).toHaveValue('#c191a9');
    const saved = await saveAppearance(page);
    const profile = JSON.parse(await readFile(path.join(user, 'settings.json'), 'utf8'));
    expect(profile.power_user.speaker_styles).toEqual({ persona: {}, character: {} });
    const shared = JSON.parse(await readFile(path.join(user, 'speaker-styles.json'), 'utf8'));
    expect(shared.speakers).toMatchObject({
        persona: { 'qa-persona.png': { nameColor: '#84bbd7', messageCss: 'text-align: left;', nameCss: 'text-transform: uppercase;' } },
        character: { 'qa-card.png': { nameColor: '#c191a9', fontFile, nameSize: 150, glow: true, shadow: true, gradient: true,
            glowColor: '#b284dd', shadowColor: '#253648', gradientStart: '#eaba96', gradientEnd: '#c191a9' } },
    });
    expect(await readFile(characterPng)).toEqual(originalCard);
    expect(shared.defaults).toEqual({ persona: {}, character: { textColor: '#e2c4ac' } });
    expect(saved.speaker_styles).toEqual({ persona: {}, character: {} });
    expect(saved.chat_appearance.speakerDefaults).toEqual({ persona: {}, character: {} });

    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
        const mobile = await phone.newPage();
        await mobile.route('https://fonts.googleapis.com/css2?**', route => route.fulfill({ contentType: 'text/css', body: '' }));
        await mobile.goto(url);
        await waitReady(mobile);
        await seedConversation(mobile);
        await addSpeakerMessages(mobile);
        await openTool(mobile, 'usersettings');
        const mobileDrawer = mobile.locator('#user-settings-block');
        await mobileDrawer.getByRole('button', { name: /^Interface / }).tap();
        await mobileDrawer.getByRole('button', { name: /^Speaker Styles/ }).tap();
        await mobileDrawer.locator('.chlo-speaker-settings').getByRole('button', { name: 'Persona', exact: true }).click();
        await expect(mobileDrawer.getByLabel('Name color', { exact: true })).toHaveValue('#84bbd7');
        await expect(mobile.locator('#chat > .mes[data-speaker-avatar="qa-card.png"] .name_text').last()).toHaveCSS('color', 'rgb(193, 145, 169)');
        const mobileGradient = mobile.locator('#chat > .mes[data-speaker-avatar="qa-card.png"] .chlo-speaker-name-fill').last();
        await expect(mobileGradient).toHaveCSS('background-image', gradient);
        await expect(mobileGradient).toHaveCSS('-webkit-text-fill-color', 'rgba(0, 0, 0, 0)');
        const mobileSettings = mobileDrawer.locator('.chlo-speaker-settings');
        expect(await mobileSettings.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
        await mobileDrawer.getByRole('button', { name: 'Reset Name color', exact: true }).click();
        await expect(mobileDrawer.getByRole('button', { name: 'Reset Name color', exact: true })).toBeHidden();
        await expect(mobile.locator('#chat > .mes[data-speaker-avatar="qa-persona.png"] .name_text').last()).not.toHaveCSS('color', 'rgb(132, 187, 215)');
    } finally {
        await phone.close();
    }
});

test('shared speaker edits require Save and theme exceptions reset independently', async ({ page }) => {
    test.setTimeout(180_000);
    const user = path.join(dataRoot, 'default-user');
    const readJSON = async file => JSON.parse(await readFile(path.join(user, file), 'utf8'));
    const readShared = () => readJSON('speaker-styles.json');
    const readTheme = () => readJSON('themes/QA initial.json');
    const switchTo = value => page.evaluate(name => {
        const select = document.getElementById('themes');
        select.value = name;
        select.dispatchEvent(new Event('change'));
        return select.value;
    }, value);
    await seedConversation(page);
    const drawer = await openInterfaceSettings(page, /^Speaker Styles/);
    const panel = drawer.locator('.chlo-speaker-settings');
    const name = panel.getByLabel('Name color', { exact: true });
    const dialogue = panel.getByLabel('Dialogue color', { exact: true });
    const action = label => panel.getByRole('button', { name: label, exact: true });
    const save = drawer.getByRole('button', { name: 'Save changes' });
    const commit = async () => {
        const response = page.waitForResponse('**/api/themes/save');
        await save.click();
        expect((await response).ok()).toBe(true);
        await expect(save).toBeEnabled();
    };
    await expect(panel.locator('#chlo-speaker-target')).toHaveValue('qa-card.png');
    await expect(action('Shared')).toHaveAttribute('aria-pressed', 'true');
    await expect(action('Make shared')).toBeHidden();
    const original = await name.inputValue();
    await name.fill('#123456');
    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    await expect(readShared()).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await switchTo('Dark Lite')).toBe('Dark Lite');
    await switchTo('QA initial');
    await expect(name).toHaveValue(original);

    await name.fill('#336699');
    await dialogue.fill('#456789');
    await page.route('**/api/themes/save', route => route.fulfill({ status: 500 }), { times: 1 });
    await save.click();
    await expect(page.getByText('Theme could not be saved', { exact: true })).toBeVisible();
    await expect(save).toBeEnabled();
    await expect(name).toHaveValue('#336699');
    await expect(readShared()).rejects.toMatchObject({ code: 'ENOENT' });
    await commit();
    expect((await readShared()).speakers.character['qa-card.png']).toEqual({ nameColor: '#336699', dialogueColor: '#456789' });
    expect((await readTheme()).speaker_styles.character).toEqual({});
    await switchTo('Dark Lite');
    await expect(name).toHaveValue('#336699');
    await switchTo('QA initial');
    await action('This theme').click();
    await name.fill('#998877');
    const source = panel.getByLabel('Font source', { exact: true });
    await source.selectOption('installed');
    const family = panel.getByLabel('Font name', { exact: true });
    await family.fill('Georgia');
    await family.press('Tab');
    await source.selectOption('');
    await expect(dialogue).toHaveValue('#456789');
    await expect(panel.locator('.chlo-speaker-source').filter({ hasText: 'Shared' }).first()).toBeVisible();
    await commit();
    const saved = await readTheme();
    expect(saved).not.toHaveProperty('shared_speaker_styles');
    expect(saved.speaker_styles.character['qa-card.png']).toEqual({ nameColor: '#998877' });
    await switchTo('Dark Lite');
    await expect(name).toHaveValue('#336699');
    await switchTo('QA initial');
    await expect(name).toHaveValue('#998877');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await action('Reset to shared').click();
    await expect(name).toHaveValue('#336699');
    await name.fill('#112233');
    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    await page.reload();
    await waitReady(page);
    await seedConversation(page);
    await openInterfaceSettings(page, /^Speaker Styles/);
    await expect(name).toHaveValue('#998877');
    await action('Make shared').click();
    await expect(action('Shared')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialogue).toHaveValue('#456789');
    expect((await readShared()).speakers.character['qa-card.png'].nameColor).toBe('#336699');
    await commit();
    expect((await readTheme()).speaker_styles.character).toEqual({});
    await switchTo('Dark Lite');
    await expect(name).toHaveValue('#998877');
    await expect(dialogue).toHaveValue('#456789');
});

test('Interface settings and the shortcuts share appearance and restore it from an exported theme', async ({ page }) => {
    test.setTimeout(60_000);
    await seedConversation(page);
    await page.evaluate(async () => {
        const { changeTrackerAppearance } = await import('/scripts/chlolirium/story-tracker/appearance.js');
        changeTrackerAppearance({ x: 180, y: 145, folded: true, opacity: '65' });
        const { setSpeakerStyle } = await import('/scripts/chlolirium/speaker-styles/index.js');
        setSpeakerStyle('character', 'qa-card.png', { glow: true, nameColor: '#ffffff' }, 'shared');
        setSpeakerStyle('character', 'qa-card.png', { nameColor: '#123456' }, 'theme');
    });

    const drawer = await openInterfaceSettings(page, /^Chat Interface/);
    const height = drawer.getByRole('slider', { name: 'Chat height', exact: true });
    const close = drawer.getByRole('button', { name: 'Close User Settings' });
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expandAppearance(drawer, 'Layout');
    await height.fill('79');
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    await drawer.getByLabel('Top Info Bar placement').selectOption('top');
    await close.click();

    await openAppearance(page);
    await expect(height).toHaveValue('79');
    await expect(drawer.getByRole('button', { name: 'Cards', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expandAppearance(drawer, 'Details');
    await drawer.getByText('Message badges & buttons', { exact: true }).click();
    await drawer.getByLabel('Badge color', { exact: true }).fill('#38526b');
    await drawer.getByRole('button', { name: 'Theme & Colors', exact: true }).click();
    await expect(drawer.getByLabel('Character theme', { exact: true })).toBeEnabled();
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();

    await openInterfaceSettings(page, /^Story Tracker /);
    await drawer.getByLabel('Match chat theme', { exact: true }).uncheck();
    await drawer.getByLabel('Glass tint', { exact: true }).fill('#202f42');
    await drawer.getByLabel('Opacity', { exact: true }).fill('73');
    await close.click();

    await page.locator('[data-rn-key="extensions"]:visible').click();
    const extensions = page.locator('#rm_extensions_block');
    await extensions.getByRole('button', { name: 'Story Tracker', exact: true }).click();
    const trackerSettings = extensions.locator('#chlo-tracker-settings');
    await trackerSettings.getByText('Appearance', { exact: true }).click();
    await expect(trackerSettings.getByLabel('Glass tint', { exact: true })).toHaveValue('#202f42');
    await expect(trackerSettings.getByLabel('Opacity', { exact: true })).toHaveValue('73');
    await trackerSettings.getByLabel('Spark', { exact: true }).fill('#efbe86');
    await extensions.getByRole('button', { name: 'Close Extensions' }).click();

    await openInterfaceSettings(page, /^Theme & Colors/);
    await drawer.getByText('Theme actions', { exact: true }).click();
    const download = page.waitForEvent('download');
    await drawer.getByRole('button', { name: 'Export theme', exact: true }).click();
    const snapshot = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    expect(snapshot.chat_appearance).toMatchObject({
        height: 79, surface: { 3: 'cards' }, hideAvatars: { 3: true }, messageControls: { color: '#38526b' },
    });
    expect(snapshot.top_info_bar_placement).toBe('top');
    expect(snapshot.story_tracker_appearance).toMatchObject({ theme: false, tint: '#202f42', opacity: 73, spark: '#efbe86' });
    expect(Object.keys(snapshot.story_tracker_appearance).sort()).toEqual(['accent', 'blur', 'grudge', 'ink', 'opacity', 'sent', 'spark', 'theme', 'tint']);
    expect(snapshot.speaker_styles.character['qa-card.png']).toEqual({ nameColor: '#123456', glow: true });
    await importAppearanceTheme(page, { ...snapshot, name: 'QA appearance round trip' });
    // Importing an export must not implicitly save the shared preview.
    await expect(readFile(path.join(dataRoot, 'default-user/speaker-styles.json'))).rejects.toMatchObject({ code: 'ENOENT' });

    await close.click();
    await openInterfaceSettings(page, /^Chat Interface/);
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expandAppearance(drawer, 'Layout');
    await height.fill('95');
    await drawer.getByLabel('Top Info Bar placement').selectOption('chat');
    await close.click();
    await page.setViewportSize({ width: 390, height: 844 });
    await openInterfaceSettings(page, /^Story Tracker /);
    await expect(drawer.getByLabel('Spark', { exact: true })).toHaveValue('#efbe86');
    await drawer.getByLabel('Spark', { exact: true }).fill('#aa1166');
    await close.click();
    await openInterfaceSettings(page, /^Theme & Colors/);
    await drawer.getByLabel('Theme preset', { exact: true }).selectOption('QA appearance round trip');
    await expect(page.locator('#chat > .mes[data-speaker-avatar="qa-card.png"] .name_text').last()).toHaveCSS('color', 'rgb(18, 52, 86)');
    await close.click();
    await openInterfaceSettings(page, /^Chat Interface/);
    await expandAppearance(drawer, 'Layout');
    await expect(height).toHaveValue('79');
    await expect(drawer.getByLabel('Top Info Bar placement')).toHaveValue('top');
    await close.click();
    await openInterfaceSettings(page, /^Story Tracker /);
    await expect(drawer.getByLabel('Spark', { exact: true })).toHaveValue('#efbe86');
    await close.click();
    await expect(page.locator('#cm-sidebar')).toBeVisible();
    await dismissTool(page);
    await showMessageBar(page);
    await page.locator('#extensionsMenuButton').click();
    await page.locator('#extensionsMenu').getByRole('button', { name: 'Story Tracker', exact: true }).click();
    await expect(page.locator('#chlo-tracker')).toHaveCSS('--tracker-spark', '#efbe86');
});

test('character themes keep the active theme and its saved settings as the fallback', async ({ page }) => {
    test.setTimeout(60_000);
    await seedConversation(page);
    const drawer = await openInterfaceSettings(page, /^Chat Interface/);
    const close = drawer.getByRole('button', { name: 'Close User Settings' });
    const height = drawer.getByRole('slider', { name: 'Chat height', exact: true });
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expandAppearance(drawer, 'Layout');
    await height.fill('88');
    await page.evaluate(async () => {
        const { setSpeakerStyle } = await import('/scripts/chlolirium/speaker-styles/index.js');
        setSpeakerStyle('character', 'qa-card.png', { nameColor: '#224466' }, 'shared');
        setSpeakerStyle('character', 'qa-card.png', { nameColor: '#113355' }, 'theme');
    });
    const name = page.locator('#chat > .mes[data-speaker-avatar="qa-card.png"] .name_text').last();
    expect((await saveAppearance(page)).chat_appearance.height).toBe(88);
    await expect(name).toHaveCSS('color', 'rgb(17, 51, 85)');
    await close.click();

    const wandColors = drawer.getByRole('button', { name: 'Theme & Colors', exact: true });
    const closeWand = drawer.getByRole('button', { name: 'Close chat appearance' });
    await openAppearance(page);
    await wandColors.click();
    const active = drawer.getByLabel('Theme preset', { exact: true });
    const character = drawer.getByLabel('Character theme', { exact: true });
    const activeName = await active.inputValue();
    const characterTheme = {
        name: 'QA character theme',
        chat_display: 4, chat_width: 63,
        chat_appearance: { position: 'right', height: 71 },
        story_tracker_appearance: { spark: '#c4b8ff' },
    };
    await expect(character).toHaveCount(1);
    await expect(character).toHaveValue('');
    await drawer.getByText('Theme actions', { exact: true }).click();
    const chooser = page.waitForEvent('filechooser');
    await drawer.getByRole('button', { name: 'Import theme', exact: true }).click();
    await (await chooser).setFiles({
        name: 'QA character theme.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(characterTheme)),
    });
    await character.selectOption('QA character theme');
    await expect(name).toHaveCSS('color', 'rgb(34, 68, 102)');
    await expect(active).toHaveValue(activeName);
    await expect(page.locator('body')).toHaveAttribute('data-chat-position', 'right');
    await expect(page.locator('body')).toHaveClass(/whisperstyle/);
    await closeWand.click();

    await openInterfaceSettings(page, /^Theme & Colors/);
    await expect(character).toHaveValue('QA character theme');
    const expectAlignedThemeFields = async () => {
        const [accountField, characterField] = await Promise.all([active.boundingBox(), character.boundingBox()]);
        expect(characterField.x).toBeCloseTo(accountField.x, 0);
        expect(characterField.width).toBeCloseTo(accountField.width, 0);
    };
    await expectAlignedThemeFields();
    await close.click();
    await openAppearance(page);
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expandAppearance(drawer, 'Layout');
    await expect(height).toHaveValue('71');
    await height.fill('74');
    await closeWand.click();
    await openInterfaceSettings(page, /^Theme & Colors/);
    await drawer.getByText('Theme actions', { exact: true }).click();
    const savedTheme = page.waitForResponse(response => response.url().endsWith('/api/themes/save') && response.ok());
    await drawer.getByRole('button', { name: 'Save changes', exact: true }).click();
    await savedTheme;
    const themeFile = path.join(dataRoot, 'default-user/themes', 'QA character theme.json');
    expect(JSON.parse(await readFile(themeFile, 'utf8')).chat_appearance.height).toBe(74);
    await expect(active).toHaveValue(activeName);

    const localSettings = path.join(dataRoot, 'default-user/settings.json');
    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    const saved = JSON.parse(await readFile(localSettings, 'utf8'));
    expect(saved.power_user).toMatchObject({
        theme: activeName, chat_display: 3, chat_width: 52,
        character_themes: { 'qa-card.png': 'QA character theme' },
        chat_appearance: { position: 'center', height: 100 },
    });
    expect(saved.extension_settings.chloStoryTracker.appearance.spark).toBe('#d8ae5d');

    const selectCharacter = avatar => page.evaluate(async file => {
        const ctx = SillyTavern.getContext();
        await ctx.selectCharacterById(ctx.characters.findIndex(card => card.avatar === file), { switchMenu: false });
    }, avatar);
    await close.click();
    await selectCharacter('qa-other.png');
    await expect(page.locator('body')).toHaveAttribute('data-chat-position', 'center');
    await expect(page.locator('body')).toHaveClass(/echostyle/);
    await selectCharacter('qa-card.png');
    await expect(page.locator('body')).toHaveAttribute('data-chat-position', 'right');
    await expect(page.locator('#sheld')).toHaveCSS('--chlo-chat-height-scale', '0.74');

    await page.reload();
    await waitReady(page);
    await selectCharacter('qa-card.png');
    await expect(page.locator('body')).toHaveAttribute('data-chat-position', 'right');
    await page.setViewportSize({ width: 390, height: 844 });
    await openAppearance(page);
    await wandColors.click();
    await expect(character).toHaveValue('QA character theme');
    await expectAlignedThemeFields();
    await character.selectOption({ label: 'Use active theme' });
    await expect(active).toHaveValue(activeName);
    await expect(page.locator('body')).toHaveAttribute('data-chat-position', 'center');
    await closeWand.click();
    await openInterfaceSettings(page, /^Theme & Colors/);
    await expect(character).toHaveValue('');
    await close.click();
    await openInterfaceSettings(page, /^Chat Interface/);
    await expandAppearance(drawer, 'Layout');
    await expect(height).toHaveValue('88');
});

test('Phone home opens with portraits and can hide recent chats independently', async ({ page }) => {
    const home = page.locator('#chat > .welcomePanel');
    const recent = home.locator('.homeJournal');
    await expect(recent).toBeVisible();
    await page.setViewportSize({ width: 400, height: 865 });
    await expect(recent).toBeHidden();
    await expect(home.locator('.homePortrait').first()).toHaveCSS('border-radius', '50%');
    await home.locator('.showRecentChats').click();
    await expect(recent).toBeVisible();
    await home.locator('.hideRecentChats').click();
    await expect(recent).toBeHidden();
    await home.locator('.homeCharacters').click();
    const gallery = page.locator('#right-nav-panel');
    await expect(gallery).toHaveAttribute('data-card-shape', 'circle');
    const cards = gallery.locator('#rm_print_characters_block .rcp-character-card');
    await expect(cards.first()).toBeVisible();
    const [left, right] = await Promise.all([cards.first().boundingBox(), cards.nth(1).boundingBox()]);
    expect(left.y).toBeCloseTo(right.y, 0);
    expect(right.x).toBeGreaterThan(left.x);
    await gallery.locator('#rcp-list-close').click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(recent).toBeVisible();
});

test.describe('Phone Recent chats', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('title drags track the finger, recover a stuck panel and leave the list scrollable', async ({ page }) => {
        const home = page.locator('#chat > .welcomePanel');
        const stage = home.locator('.homeStage');
        const panel = home.locator('.homeJournal');
        const title = panel.locator('.recentChatsTitle');
        const list = panel.locator('.welcomeRecent');
        const touch = await page.context().newCDPSession(page);
        const swipe = async (target, dx, dy) => {
            const box = await target.boundingBox();
            for (let i = 0; i <= 6; i++) {
                const x = Math.round(box.x + box.width / 2 + dx * i / 6);
                const y = Math.round(box.y + box.height / 2 + dy * i / 6);
                await touch.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }] });
            }
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await expect(panel).not.toHaveClass(/homeMoving/);
        };
        const expectAt = async (expected) => {
            await expect.poll(async () => {
                const actual = await panel.boundingBox();
                return Math.max(...Object.keys(expected).map(key => Math.abs(actual[key] - expected[key])));
            }).toBeLessThan(1);
        };
        await home.locator('.showRecentChats').tap();
        await page.evaluate(() => document.fonts.ready);
        const initial = await panel.boundingBox();
        await swipe(title, 0, -45);
        await expectAt({ ...initial, y: initial.y - 45 });
        await swipe(title, 0, 230);
        const bounds = await stage.boundingBox();
        const bottom = bounds.y + bounds.height - initial.height;
        await expectAt({ y: bottom });

        // The old layout saved y=1 after jumping past the bottom edge.
        await page.route('**/api/chats/recent', route => route.fulfill({
            json: Array.from({ length: 20 }, (_, i) => ({
                avatar: 'qa-card.png', file_name: 'Chapter ' + i + '.jsonl', last_mes: '2026-01-01',
            })),
        }));
        await page.evaluate(async () => (await import('/scripts/welcome-screen.js')).openWelcomeScreen({ force: true, expand: true }));
        await home.locator('.showRecentChats').tap();
        await expectAt({ y: bottom });
        // A phone browser may release pointer capture before touchend.
        await title.evaluate(handle => handle.addEventListener('pointermove', event => {
            handle.releasePointerCapture(event.pointerId);
        }, { once: true }));
        await swipe(title, 0, -60);
        await expectAt({ y: bottom - 60 });
        await panel.locator('.hideRecentChats').tap();
        await home.locator('.showRecentChats').tap();
        await expectAt({ y: bottom - 60 });
        await swipe(panel.locator('.homeResize'), -70, -100);
        await swipe(title, 42, 30);
        const moved = { x: initial.x + 42, y: bottom - 30, width: initial.width - 70, height: initial.height - 100 };
        await expectAt(moved);
        await page.setViewportSize({ width: 844, height: 390 });
        await expect(panel).toBeInViewport({ ratio: 1 });
        await expect(title).toBeInViewport({ ratio: 1 });
        await page.setViewportSize({ width: 390, height: 844 });
        await expectAt(moved);
        await swipe(list, 0, -90);
        await expect.poll(() => list.evaluate(node => node.scrollTop)).toBeGreaterThan(10);
        await expectAt(moved);
        await panel.locator('.hideRecentChats').tap();
        const book = home.locator('.showRecentChats');
        const origin = await book.boundingBox();
        await swipe(book, 28, 65);
        await expect(panel).toBeHidden();
        const drop = { ...origin, x: origin.x + 28, y: origin.y + 65 };
        await expectBox(book, drop);
        await book.tap();
        await expectAt(moved);
        await panel.locator('.hideRecentChats').tap();
        await expectBox(book, drop);
        await touch.detach();
    });
});

test('Phone composer grows around its draft and keeps Stop reachable while generating', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 810 });
    await seedConversation(page);
    const form = page.locator('#send_form');
    const input = page.locator('#send_textarea');
    const send = page.locator('#send_but');
    const stop = page.locator('#mes_stop');
    const toggle = page.locator('#qr_toggle_button');
    await send.evaluate(button => button.classList.remove('displayNone'));
    await expect(send).toBeVisible();
    const radius = await form.evaluate(node => getComputedStyle(node).borderRadius);
    expect(parseFloat(radius)).toBeGreaterThanOrEqual(24);
    const initial = await input.boundingBox();
    const draft = 'A long line in the composer. '.repeat(9);
    await input.fill(draft);
    await expect.poll(async () => (await input.boundingBox()).height).toBeGreaterThan(initial.height);
    await toggle.click();
    await expect(input).toHaveValue(draft);
    await expect(form).toHaveCSS('border-radius', radius);
    await stop.evaluate(button => { button.style.display = 'flex'; });
    await expect(send).toBeHidden();
    await expect(stop).toBeVisible();
    await stop.click({ trial: true });
    expect((await stop.boundingBox()).width).toBeGreaterThanOrEqual(34);
    await stop.evaluate(button => { button.style.display = 'none'; });
    await expect(send).toBeVisible();
    expect(await form.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThan(2);
});

test('Desktop input spacing adds to the chosen gap only above the mobile breakpoint', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openInterfaceSettings(page, /^Chat Interface/);
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    await expandAppearance(drawer, 'Layout');
    const spacing = drawer.locator('#cts-checkbox-increaseDesktopInputSpacing');
    const gap = () => page.locator('#form_sheld').evaluate(node => parseFloat(getComputedStyle(node).marginBottom));
    const desktop = await gap();
    await spacing.check();
    await expect.poll(gap).toBe(desktop + 5);
    await page.setViewportSize({ width: 1000, height: 844 });
    await expect(page.locator('body')).toHaveClass(/chlo-phone/);
    const phone = await gap();
    await spacing.uncheck();
    await expect.poll(gap).toBe(phone);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(gap).toBe(desktop);
});

test('Reading Mode restores the mobile visibility choices and preserves live swipes', async ({ page }) => {
    await seedConversation(page, true);
    const drawer = await openInterfaceSettings(page, /^Mobile Interface /);
    const mobile = drawer.locator('[data-settings-page="appearance-mobile"]');
    await mobile.getByText('Message visibility', { exact: true }).click();
    await mobile.getByLabel('Hide token counts').check();
    expect((await saveAppearance(page)).chat_appearance.phoneHidden).toEqual(['tokens']);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await waitReady(page);
    const lastId = await seedConversation(page, true);
    await page.evaluate(() => document.body.classList.add('swipeAllMessages'));
    const last = page.locator('#chat .mes.last_mes');
    const older = page.locator('#chat .mes[mesid="' + (lastId - 2) + '"] .swipes-counter');
    const tokens = last.locator('.tokenCounterDisplay');
    const number = last.locator('.mesIDDisplay');
    const actions = last.locator('.mes_buttons');
    const controls = page.locator('#chlo-mobile');
    const reading = controls.locator('.cm-reading');
    const options = controls.locator('#cm-message-visibility');
    await expect(tokens).toBeHidden();
    await expect(number).toBeVisible();
    await expect(actions).toBeVisible();
    await expect(older).toBeVisible();
    await controls.locator('.cm-brand').click();
    await controls.locator('.cm-visibility').click();
    await expect(options.getByLabel('Hide token counts')).toBeChecked();
    await options.getByLabel('Hide message numbers').check();
    await expect(number).toBeHidden();
    await expect(mobile.getByLabel('Hide message numbers')).toBeChecked();
    await reading.click();
    await expect(reading).toHaveAttribute('aria-pressed', 'true');
    await expect(options.locator('input:checked')).toHaveCount(4);
    await expect(tokens).toBeHidden();
    await expect(actions).toBeHidden();
    await expect(older).toBeHidden();
    expect((await saveAppearance(page)).chat_appearance.phoneHidden).toEqual(['tokens', 'numbers']);
    await controls.locator('.cm-brand').click();
    for (const selector of ['.swipes-counter', '.swipe_left', '.swipe_right']) {
        await expect(last.locator(selector)).toBeVisible();
    }
    await last.locator('.swipe_right').click();
    await expect(last.locator('.mes_text')).toHaveText('The lamp never went out.');
    await expect(last.locator('.swipes-counter')).toHaveText('2/2');
    await page.waitForFunction(async () => (await import('/script.js')).isSwipingAllowed());
    await last.locator('.mes_text').dispatchEvent('swiped-right');
    await expect(last.locator('.swipes-counter')).toHaveText('1/2');
    await last.locator('.swipes-counter').click();
    const picker = page.locator('dialog.swipe_picker_popup[open]');
    await expect(picker.locator('.swipe_picker_block')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(picker).toBeHidden();
    await controls.locator('.cm-brand').click();
    await reading.click();
    await expect(tokens).toBeHidden();
    await expect(number).toBeHidden();
    await expect(older).toBeVisible();
    await expect(actions).toBeVisible();
    await controls.locator('.cm-visibility').click();
    await options.getByLabel('Hide past swipe counters').check();
    await expect(older).toBeHidden();
    await expect(last.locator('.swipes-counter')).toBeVisible();
    await expect(actions).toBeVisible();
    await options.getByLabel('Hide message actions').check();
    await expect(actions).toBeHidden();
    await controls.locator('.cm-brand').click();
    // When the next reply arrives, the previous footer should disappear on its own.
    await page.evaluate(async () => {
        const app = await import('/script.js');
        const reply = structuredClone(app.chat.at(-1));
        app.chat.push(reply);
        app.addOneMessage(reply);
        app.showSwipeButtons();
    });
    const former = page.locator('#chat .mes[mesid="' + lastId + '"] .swipes-counter');
    await expect(former).toBeHidden();
    await expect(last.locator('.swipes-counter')).toBeVisible();
    await expect(last.locator('.swipe_right')).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const control of [tokens, number, actions, older, former]) await expect(control).toBeVisible();
});

test('Mobile Interface edits phone defaults on desktop and restores them across reload and resize', async ({ page }) => {
    await seedConversation(page, true);
    const drawer = await openInterfaceSettings(page, /^Mobile Interface /);
    const mobile = drawer.locator('[data-settings-page="appearance-mobile"]');
    await expect(mobile).toBeVisible();
    await expect(mobile.locator('summary')).toHaveText(['General', 'Chat appearance', 'Message visibility', 'Artwork', 'Composer', 'Quick Replies']);
    await expect(drawer.locator('#compact_input_area, #cts-checkbox-enableMobile-send_form, #cts-checkbox-fixTabletMenuLayout')).toHaveCount(0);
    await expect(drawer.locator('[data-settings-page="appearance-chat"] #cts-checkbox-increaseDesktopInputSpacing')).toHaveCount(1);
    const follow = mobile.locator('#atelier-follow-desktop');
    const style = mobile.getByLabel('Mobile chat style');
    const surface = mobile.getByLabel('Mobile chat surface');
    const body = page.locator('body');
    await expect(follow).toBeChecked();
    await expect(style).toBeDisabled();
    await expect(surface).toBeDisabled();
    await expect(mobile.locator('#cts-slider-mobileSheldBlurStrength')).toBeVisible();
    await follow.uncheck();
    await style.selectOption('Muse');
    await surface.selectOption('Cards');
    await style.selectOption('Document');
    await expect(surface).toBeDisabled();
    await expect(surface).toHaveValue('canvas');
    await style.selectOption('Muse');
    await expect(surface).toHaveValue('cards');
    await expect(drawer.locator('#chat_display')).toHaveValue('3');
    await expect(body).toHaveClass(/echostyle/);
    await expect(body).toHaveAttribute('data-chat-surface', 'canvas');
    await mobile.getByText('Quick Replies', { exact: true }).click();
    await mobile.locator('#cts-mobileQRsBarHeight').selectOption('3');
    await mobile.getByText('Composer', { exact: true }).click();
    await mobile.locator('#cts-checkbox-increaseMobileInputSpacing').check();
    await mobile.getByText('Artwork', { exact: true }).click();
    await mobile.locator('#cts-custom-EchoAvatarMobileWidth').fill('22%');
    await mobile.locator('#cts-custom-EchoAvatarMobileWidth').blur();
    const saved = await saveAppearance(page);
    expect(saved.chat_display).toBe(3);
    expect(saved.chat_appearance).toMatchObject({ phoneStyle: 9, phoneSurface: 'cards' });
    expect(saved.chlo_appearance).toMatchObject({ 'custom-EchoAvatarMobileWidth': '22%', mobileQRsBarHeight: '3', increaseMobileInputSpacing: true });
    await page.reload();
    await waitReady(page);
    await seedConversation(page);
    await expect(body).toHaveClass(/echostyle/);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(body).toHaveClass(/musestyle/);
    await expect(body).toHaveAttribute('data-chat-surface', 'cards');
    await expect(page.locator('#send_form')).toHaveCSS('padding-bottom', '23px');
    await page.setViewportSize({ width: 1200, height: 850 });
    await expect(body).toHaveClass(/echostyle/);
    await expect(body).toHaveAttribute('data-chat-surface', 'canvas');
    await expect(page.locator('#send_form')).not.toHaveCSS('padding-bottom', '23px');
});

test('Mobile Interface keeps panel padding, message spacing and the composer stable on narrow screens', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedConversation(page);
    const drawer = await openInterfaceSettings(page, /^Mobile Interface /);
    const mobile = drawer.locator('[data-settings-page="appearance-mobile"]');
    await expect(mobile.locator('#gestures-checkbox')).toBeVisible();
    const scrollbars = mobile.locator('#cts-checkbox-enableMobile-hidden_scrollbar');
    const characters = page.locator('#rm_print_characters_block');
    await scrollbars.uncheck();
    const padding = await characters.evaluate(node => getComputedStyle(node).padding);
    await scrollbars.check();
    await expect(page.locator('#chat')).toHaveCSS('scrollbar-width', 'none');
    await expect(characters).toHaveCSS('padding', padding);
    await mobile.locator('#atelier-follow-desktop').uncheck();
    const style = mobile.getByLabel('Mobile chat style');
    await style.selectOption('Whisper');
    await expect(page.locator('body')).toHaveClass(/whisperstyle/);
    const message = page.locator('#chat .mes').last();
    const top = await message.evaluate(node => getComputedStyle(node).paddingTop);
    await mobile.locator('#cts-checkbox-inlineMobileMeta').check();
    await expect(message).toHaveCSS('padding-top', top);
    await expect(message.locator('.chlo-message-identity > .alignItemsBaseline')).toHaveCSS('display', 'contents');
    await style.selectOption('Echo');
    await expect(message.locator('.chlo-message-identity')).toHaveCSS('flex-direction', 'row');
    await mobile.locator('#cts-checkbox-inlineMobileMeta').uncheck();
    await expect(message.locator('.chlo-message-identity')).toHaveCSS('flex-direction', 'column-reverse');
    await mobile.getByText('Quick Replies', { exact: true }).click();
    const below = mobile.locator('#cts-checkbox-moveQRsBelowInputMobile');
    await below.uncheck();
    const shortcuts = page.locator('#chlo-composer-shortcuts');
    const input = page.locator('#nonQRFormItems');
    await expect(shortcuts).not.toHaveCSS('order', '3');
    await below.check();
    await expect(shortcuts).toHaveCSS('order', '3');
    await expect(input).toHaveCSS('order', '2');
    await mobile.getByText('Artwork', { exact: true }).click();
    await mobile.getByText('Composer', { exact: true }).click();
    for (const width of [320, 390, 820, 1000]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(input).toHaveCSS('display', 'grid');
        expect(await mobile.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        expect(await mobile.locator('input, select').evaluateAll(fields => fields.every(field =>
            field.getBoundingClientRect().right <= field.closest('details').getBoundingClientRect().right))).toBe(true);
    }
});

test('Muse stays on the phone and follows explicit theme saving across reloads', async ({ page }) => {
    await seedConversation(page, true);
    const drawer = await openAppearance(page);
    const select = drawer.locator('#chat_display');
    const follow = drawer.locator('#atelier-follow-desktop');
    const body = page.locator('body');
    await select.selectOption('Echo');
    await drawer.getByRole('button', { name: 'Canvas', exact: true }).click();
    await expect(select.locator('option[value="9"]')).toHaveCount(0);
    await expect(follow).toBeHidden();
    await page.setViewportSize({ width: 400, height: 865 });
    await expect(follow).toBeChecked();
    await select.selectOption('Muse');
    await expect(follow).not.toBeChecked();
    await expect(body).toHaveClass(/musestyle/);
    await expect(body).toHaveAttribute('data-chat-surface', 'canvas');
    await page.reload();
    await waitReady(page);
    await expect(body).not.toHaveClass(/musestyle/);
    await seedConversation(page, true);
    await openAppearance(page);
    await select.selectOption('Muse');
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    const saved = await saveAppearance(page);
    expect(saved.chat_display).toBe(3);
    expect(saved.chat_appearance).toMatchObject({ phoneStyle: 9, phoneSurface: 'cards' });
    await page.reload();
    await waitReady(page);
    await seedConversation(page, true);
    await expect(body).toHaveClass(/musestyle/);
    await expect(body).toHaveAttribute('data-chat-surface', 'cards');
    await expect(select).toHaveValue('9');
    const message = page.locator('#chat .mes').last();
    const portrait = message.locator('.avatar img');
    await expect(portrait).toHaveCSS('border-radius', '50%');
    const bubble = message.locator('.mes_text');
    expect((await bubble.boundingBox()).width).toBeGreaterThan(320);
    const actions = message.locator('.extraMesButtons');
    const hint = message.locator('.extraMesButtonsHint');
    await hint.click();
    await expect(actions).toBeInViewport({ ratio: 1 });
    await actions.locator('.mes_edit').click();
    await expect(message.locator('.edit_textarea')).toBeVisible();
    await message.locator('.mes_edit_cancel').click();
    await hint.click();
    await page.keyboard.press('Escape');
    await expect(actions).toBeHidden();
    await hint.click();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(actions).toBeHidden();
    await expect(body).toHaveClass(/echostyle/);
    await expect(body).toHaveAttribute('data-chat-surface', 'canvas');
    await expect(select.locator('option[value="9"]')).toHaveCount(0);
    await page.setViewportSize({ width: 375, height: 850 });
    await expect(body).toHaveClass(/musestyle/);
    await openAppearance(page);
    await drawer.getByRole('button', { name: 'Mobile Interface', exact: true }).click();
    await follow.check();
    await expect(body).toHaveClass(/echostyle/);
    expect((await saveAppearance(page)).chat_appearance).not.toHaveProperty('phoneStyle');
});

test('changing chat style keeps the active surface across styles and Document on desktop and phone', async ({ page }) => {
    test.setTimeout(180_000);
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const surface = drawer.getByRole('group', { name: 'Chat surface' });
    const choose = name => surface.getByRole('button', { name, exact: true });
    const check = async name => {
        await expect(page.locator('body')).toHaveAttribute('data-chat-surface', name.toLowerCase());
        await expect(choose(name)).toHaveAttribute('aria-pressed', 'true');
    };
    // Reproduce a previous Cards selection conflicting with Echo on Canvas.
    await style.selectOption('Ripple');
    await choose('Cards').click();
    await style.selectOption('Echo');
    await choose('Canvas').click();
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        for (const mode of ['Canvas', 'Cards', 'Air']) {
            await choose(mode).click();
            for (const name of ['Ripple', 'Whisper', 'Veil', 'Hush', 'Tide', 'Bubbles', 'Echo']) {
                await style.selectOption(name);
                await check(mode);
            }
            await style.selectOption('Document');
            await expect(surface).toBeHidden();
            await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'canvas');
            await style.selectOption('Echo');
            await check(mode);
        }
    }
});

test('opacity drag updates its readout without rewriting typography and undoes as one edit', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await expandAppearance(drawer, 'Glass');
    const opacity = drawer.locator('#atelier-opacity');
    const output = opacity.locator('..').locator('output');
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await opacity.fill('60');
        const changes = await opacity.evaluate(slider => {
            const typography = document.querySelector('#user-settings-block details[data-section="Reading"]');
            const observer = new MutationObserver(() => {});
            observer.observe(typography, { attributes: true, childList: true, characterData: true, subtree: true });
            for (const value of [61, 62, 63]) {
                slider.valueAsNumber = value;
                slider.dispatchEvent(new Event('input', { bubbles: true }));
            }
            const records = observer.takeRecords();
            observer.disconnect();
            slider.dispatchEvent(new Event('change', { bubbles: true }));
            return records.length;
        });
        expect(changes).toBe(0);
        await expect(output).toHaveText('63%');
        await drawer.getByRole('button', { name: 'Undo appearance change' }).click();
        await expect(opacity).toHaveValue('60');
        await drawer.getByRole('button', { name: 'Redo appearance change' }).click();
        await expect(opacity).toHaveValue('63');
    }
});

test('appearance history stays with the active editor across slash commands and tab changes', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await expandAppearance(drawer, 'Glass');
    const opacity = drawer.locator('#atelier-opacity');
    const button = name => drawer.getByRole('button', { name, exact: true });
    const undo = button('Undo appearance change');
    const redo = button('Redo appearance change');
    const command = text => page.evaluate(async command => {
        const { executeSlashCommandsWithOptions } = await import('/scripts/slash-commands.js');
        await executeSlashCommandsWithOptions(command);
    }, text);

    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await opacity.fill(width === 1440 ? '45' : '48');
        await expect(undo).toBeEnabled();
        await command('/bubbles');
        await expect(drawer.locator('#chat_display')).toHaveValue('1');
        await expect(undo).toBeDisabled();
        await expect(redo).toBeDisabled();
        await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'canvas');
        await opacity.fill('52');
        await undo.click();
        await expect(redo).toBeEnabled();
        await command('/story');
        await expect(drawer.locator('#chat_display')).toHaveValue('2');
        await expect(redo).toBeDisabled();
        await button('Edit shared defaults').click();
        await opacity.fill(width === 1440 ? '67' : '68');
        await command('/flat');
        await expect(drawer.locator('#chat_display')).toHaveValue('5');
        await expect(undo).toBeDisabled();
        await command('/echostyle');
        await expect(opacity).toHaveValue(width === 1440 ? '45' : '48');
        await opacity.fill('51');
        await expect(undo).toBeEnabled();
        await button('Theme & Colors').click();
        await button('Chat Interface').click();
        await expect(undo).toBeDisabled();
        await expect(opacity).toHaveValue('51');
    }
});

test('Illustrated styles retain the active surface and keep the two portrait layouts free of icons', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const surface = drawer.getByRole('group', { name: 'Chat surface' });
    const hide = drawer.getByRole('checkbox', { name: 'Hide avatars in this style' });
    const last = page.locator('#chat .mes').last();
    await expect(style).toHaveValue('3');
    await expandAppearance(drawer, 'Artwork');
    await expect(hide).toBeChecked();
    await expect(last.locator('.avatar')).toBeHidden();
    const echoArt = await last.locator('.mes_text').evaluate(node => getComputedStyle(node, '::before').backgroundImage);
    expect(echoArt).toContain('url(');
    await surface.getByRole('button', { name: 'Cards' }).click();
    await expect.poll(async () => (await canvas(page)).content).toBe('none');
    await expect.poll(() => last.locator('.mes_text').evaluate(node => getComputedStyle(node, '::before').backgroundImage)).toBe(echoArt);
    await expect(last).toHaveCSS('border-top-width', '0px');
    await expect(last).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(last.locator('.mes_text')).toHaveCSS('background-color', 'rgba(52, 34, 28, 0.94)');
    await expect(last.locator('.mes_text')).toHaveCSS('backdrop-filter', 'blur(12px)');
    await style.selectOption('Whisper');
    await expect(surface.getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true');
    await expect(hide).not.toBeChecked();
    await expect.poll(() => last.evaluate(node => getComputedStyle(node, '::before').backgroundImage)).toContain('url(');
    await expect.poll(async () => (await canvas(page)).content).toBe('none');
    await expect(last).toHaveCSS('backdrop-filter', 'blur(12px)');
    await expect(last.locator('.mes_text')).toHaveCSS('border-top-width', '0px');
    await style.selectOption('Ripple');
    await expect(surface.getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true');
    await expect(last.locator('.avatar')).toBeHidden();
    await expect(last).toHaveCSS('backdrop-filter', 'blur(12px)');
    await expect(last.locator('.mes_text')).toHaveCSS('border-top-width', '0px');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(last).toHaveCSS('backdrop-filter', 'blur(3px)');
    await page.setViewportSize({ width: 1440, height: 900 });
    await style.selectOption('Echo');
    await expect(hide).toBeChecked();
    await expect(surface.getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true');
    const saved = await saveAppearance(page);
    expect(saved.chat_display).toBe(3);
    expect(saved.chat_appearance.surface).toEqual({ 3: 'cards', 4: 'cards', 6: 'cards', 8: 'cards' });
    expect(saved.chat_appearance.hideAvatars).toEqual({ 3: true });
    expect(saved.chat_atelier.styles).toEqual({});
    await page.reload();
    await waitReady(page);
    await openAppearance(page);
    await expandAppearance(drawer, 'Artwork');
    await expect(hide).toBeChecked();
    await expect(surface.getByRole('button', { name: 'Cards' })).toHaveAttribute('aria-pressed', 'true');
    await style.selectOption('Ripple');
    await expect(hide).toBeChecked();
    await expect(hide).toBeDisabled();
    await style.selectOption('Veil');
    await expect(hide).toBeEnabled();
    await expect(hide).not.toBeChecked();
});

async function openHomeShortcuts(page) {
    await page.getByRole('button', { name: 'ChloLirium menu' }).click();
    await page.getByRole('button', { name: 'Assistant & shortcuts' }).click();
}

test('Welcome keeps the same greeting, artwork and shortcuts when chat surfaces change', async ({ page }) => {
    await showMessageBar(page);
    await openHomeShortcuts(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const surface = drawer.getByRole('group', { name: 'Chat surface' });
    const welcome = page.locator('#chat > .welcomePanel');
    const assistant = welcome.locator('.welcomeAssistant');
    await expect(assistant.getByRole('heading', { name: 'Assistant' })).toBeVisible();
    const artwork = assistant.locator('img');
    await expect(artwork).toHaveCSS('object-fit', 'contain');
    await expect.poll(() => artwork.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    await expect(assistant.getByRole('button', { name: 'API Connections' })).toBeVisible();
    await expect(assistant.getByRole('button', { name: 'Character Management' })).toBeVisible();
    await expect(assistant.getByRole('button', { name: 'Extensions', exact: true })).toBeVisible();
    const frame = await assistant.boundingBox();
    const fill = await canvas(page);
    expect(fill.content).toBe('""');
    for (const name of ['Echo', 'Whisper', 'Ripple']) {
        await style.selectOption(name);
        await surface.getByRole('button', { name: 'Cards' }).click();
        await expect.poll(() => canvas(page)).toEqual(fill);
        expect(await assistant.boundingBox()).toEqual(frame);
    }
    await style.selectOption('Bubbles');
    await expect.poll(() => canvas(page)).toEqual(fill);
    expect(await assistant.boundingBox()).toEqual(frame);
    await style.selectOption('Echo');
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    await assistant.getByRole('button', { name: 'Character Management' }).click();
    await expect(page.locator('#right-nav-panel')).toHaveClass(/openDrawer/);
    await seedConversation(page);
    await expect(welcome).toHaveCount(0);
    await expect.poll(async () => (await canvas(page)).content).toBe('none');
});

test('Echo puts compact counts above both senders and keeps the welcome card clear', async ({ page }) => {
    const drawer = await openAppearance(page);
    await expandAppearance(drawer, 'Details');
    await drawer.getByText('Message details & layout', { exact: true }).click();
    await drawer.locator('#show_swipe_num_all_messages').check();
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();

    const welcome = page.locator('#chat > .welcomePanel');
    await openHomeShortcuts(page);
    await expect(welcome.getByRole('heading', { name: 'Assistant' })).toBeVisible();
    await expect(welcome.locator('.mesIDDisplay, .swipes-counter')).toHaveCount(0);

    const lastId = await seedConversation(page);
    const message = id => page.locator(`#chat .mes[mesid="${id}"]`);
    const speaker = message(lastId);
    const user = message(lastId - 1);
    await expect(message(0).locator('.mesIDDisplay')).toHaveText('0');
    await expect(speaker.locator('.mesIDDisplay')).toHaveText(String(lastId));
    await expect(speaker.locator('.tokenCounterDisplay')).toHaveText('1,252 tokens');
    await expect(speaker.locator('.tokenCounterDisplay')).toHaveAttribute('title', '1,252 tokens');
    await expect(user.locator('.tokenCounterDisplay')).toHaveText('17 tokens');

    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        for (const [turn, edge] of [[speaker, bounds => bounds.x], [user, bounds => bounds.x + bounds.width]]) {
            const badge = turn.locator('.mesIDDisplay');
            await expect(badge).toBeVisible();
            await expect(badge).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
            const badgeBounds = await badge.boundingBox();
            const nameBounds = await turn.locator('.name_text').boundingBox();
            expect(badgeBounds.y + badgeBounds.height).toBeLessThanOrEqual(nameBounds.y + 1);
            expect(Math.abs(edge(badgeBounds) - edge(nameBounds))).toBeLessThan(3);
        }
    }
});

test('Tide and Bubbles have distinct layouts, a detached composer, and readable message details', async ({ page }) => {
    const lastId = await seedConversation(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    await style.selectOption('Tide');
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    await expect.poll(async () => (await canvas(page)).content).toBe('none');
    const turn = page.locator('#chat .mes').last();
    await expect(turn.locator('.avatar')).toBeVisible();
    const text = turn.locator('.mes_text');
    await expect(text.locator('p')).toHaveCount(3);
    await expect(text.locator('p').first()).toHaveCSS('backdrop-filter', 'blur(12px)');
    await expect(text.locator('p').first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await style.selectOption('Bubbles');
    await expect(text).toHaveCSS('backdrop-filter', 'blur(12px)');
    await expect(text).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(text.locator('p').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(turn.locator('.ch_name .mesIDDisplay')).toHaveText(String(lastId));
    await expect(turn.locator('.ch_name .tokenCounterDisplay')).toHaveText('1,252 tokens');
    await expandAppearance(drawer, 'Details');
    await drawer.getByText('Message details & layout', { exact: true }).click();
    await drawer.getByRole('checkbox', { name: 'Message numbers' }).uncheck();
    await expect(turn.locator('.mesIDDisplay')).toBeHidden();
    await expect(turn.locator('.tokenCounterDisplay')).toBeVisible();
    await expandAppearance(drawer, 'Layout');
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

test('Older reply counts and live swipe controls have their own space below the message', async ({ page }) => {
    const lastId = await seedConversation(page, true);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const details = drawer.getByText('Message details & layout', { exact: true });
    const showOlder = drawer.locator('#show_swipe_num_all_messages');
    await expandAppearance(drawer, 'Details');
    await details.click();
    await showOlder.check();
    const last = page.locator(`#chat .mes[mesid="${lastId}"]`);
    const older = page.locator(`#chat .mes[mesid="${lastId - 2}"]`);

    async function checkFooter(message, arrows) {
        await expect(message.locator('.swipes-counter')).toHaveText('1/2');
        await expect(message.locator('.swipes-counter')).toBeVisible();
        await expect(message.locator('.tokenCounterDisplay')).toBeVisible();
        const layout = await message.evaluate(node => {
            const meta = node.querySelector('.chlo-message-meta').getBoundingClientRect();
            const text = node.querySelector('.mes_text').getBoundingClientRect();
            const buttons = [...node.querySelectorAll('.swipe_left, .swipes-counter, .swipe_right')]
                .filter(control => getComputedStyle(control).visibility !== 'hidden' && control.getClientRects().length);
            return {
                count: buttons.length,
                belowText: buttons.every(control => control.getBoundingClientRect().top >= text.bottom - 1),
                separated: buttons.every(control => control.getBoundingClientRect().top >= meta.bottom),
            };
        });
        expect(layout).toEqual({ count: arrows ? 3 : 1, belowText: true, separated: true });
    }

    for (const name of ['Echo', 'Whisper', 'Ripple', 'Hush', 'Veil', 'Tide', 'Bubbles']) {
        await style.selectOption(name);
        await drawer.getByRole('button', { name: 'Canvas', exact: true }).click();
        await checkFooter(older, false);
        await checkFooter(last, true);
    }
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    await older.locator('.swipes-counter').click();
    const history = page.locator('dialog.swipe_picker_popup[open]');
    await expect(history).toBeVisible();
    await expect(history.locator('.swipe_picker_block')).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(history).toBeHidden();
    await page.setViewportSize({ width: 390, height: 844 });
    await openAppearance(page);
    await style.selectOption('Tide');
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    await checkFooter(last, true);
    await last.locator('.swipe_right').click();
    await expect(last.locator('.mes_text')).toHaveText('The lamp never went out.');
    await expect(last.locator('.swipes-counter')).toHaveText('2/2');
    await last.locator('.swipe_left').click();
    await expect(last.locator('.swipes-counter')).toHaveText('1/2');
    await expect(last.locator('.mes_text')).toContainText('The lantern is still lit.');
});

test('Saved swipes move the new reply once and keep the chat anchored across surfaces', async ({ page }) => {
    test.setTimeout(120_000);
    // Keep the chat scrollable even when the last reply is a single line.
    await seedConversation(page, true, false, 50);
    const chat = page.locator('#chat');
    const change = (direction, forceDuration) => chat.evaluate(async (chat, { direction, forceDuration }) => {
        const { swipe, chat: messages } = await import('/script.js');
        const row = chat.querySelector('.last_mes');
        const text = row.querySelector('.mes_text');
        chat.scrollTop = chat.scrollHeight;
        // Hold the first entrance through the reversal to catch queued motion.
        await swipe(null, direction, { forceDuration });
        const moves = row.getAnimations({ subtree: true }).filter(animation =>
            animation.effect.target.matches('.mes, .mes_block, .mesAvatarWrapper, .mes_text') &&
            animation.effect.getKeyframes().some(frame => frame.translate || frame.transform));
        const offsets = moves.map(animation => {
            animation.pause();
            const start = parseFloat(animation.effect.getKeyframes()[0].translate);
            return animation.effect.target === text && Math.abs(start) <= 16 ? Math.sign(start) : 'full slide';
        });
        return {
            id: messages.at(-1).swipe_id, offsets,
            // Short replies can end above the portrait. The chat itself must stay at the bottom.
            pinned: Math.abs(chat.scrollHeight - chat.scrollTop - chat.clientHeight) < 1,
            alternate: text.textContent.includes('The lamp never went out.'),
        };
    }, { direction, forceDuration });

    const styles = ['Echo', 'Ripple', 'Whisper', 'Veil', 'Hush', 'Tide', 'Bubbles'].map(name => ({ name, surfaces: ['cards', 'canvas', 'air'] }));
    styles.push({ name: 'Document', surfaces: ['canvas'] });
    for (const width of [1920, 390]) {
        await page.setViewportSize({ width, height: 900 });
        for (const { name, surfaces } of styles) {
            await page.locator('#chat_display').evaluate((select, name) => {
                select.value = Array.from(select.options).find(option => option.label === name).value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }, name);
            for (const surface of surfaces) {
                await page.evaluate(async surface => {
                    const { changeLook } = await import('/scripts/chlolirium/user-settings/atelier-state.js');
                    changeLook({ surface });
                }, surface);
                await expect(page.locator('body')).toHaveAttribute('data-chat-surface', surface);
                const label = name + ' ' + surface + ' at ' + width;
                expect(await change('right', 1500), label).toEqual({ id: 1, offsets: [1], pinned: true, alternate: true });
                expect(await change('left', 1500), label).toEqual({ id: 0, offsets: [-1], pinned: true, alternate: false });
            }
        }
    }
    expect(await change('right', 0)).toEqual({ id: 1, offsets: [], pinned: true, alternate: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(await change('left', 1500)).toEqual({ id: 0, offsets: [], pinned: true, alternate: false });
});

test('docked Top Info Bar uses one surface with legacy theme CSS at desktop and phone width', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 980 });
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await drawer.getByRole('button', { name: 'Theme & Colors', exact: true }).click();
    const legacy = JSON.parse(await readFile(path.join(root, 'default/content/themes/Celestial Macaron.json'), 'utf8'));
    legacy.name = 'Legacy toolbar tint';
    // Switching themes discards unsaved toolbar placement changes.
    legacy.top_info_bar_placement = 'top';
    legacy.custom_css = `
        #extensionTopBar {
            background: var(--SmartThemeChatTintColor) !important;
            backdrop-filter: blur(10px) !important;
            border: 1px solid var(--SmartThemeBorderColor) !important;
            box-shadow: 0 0 4px #000 !important;
        }
    `;
    await importAppearanceTheme(page, legacy);
    await drawer.getByRole('combobox', { name: 'Theme preset' }).selectOption({ label: legacy.name });
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgba(23, 36, 55, 0.9)');

    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    const expectSurface = async (host, surface) => {
        const toolbar = page.locator(`${host} > #extensionTopBar`);
        await expect(toolbar).toBeVisible();
        await expect(toolbar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(toolbar).toHaveCSS('backdrop-filter', 'none');
        await expect(toolbar).toHaveCSS('border-top-width', '0px');
        await expect(toolbar).toHaveCSS('box-shadow', 'none');
        await expect(page.locator(surface)).toHaveCSS('background-color', 'rgba(25, 30, 55, 0.4)');
        await expect(page.locator(surface)).toHaveCSS('backdrop-filter', 'blur(10px)');
    };
    await expectSurface('#chlo-toolbar-nav-slot', '#rn-top-bar');
    await page.setViewportSize({ width: 390, height: 980 });
    await page.locator('.cm-brand').click();
    await expectSurface('#chlo-toolbar-mobile-slot', '.cm-top');
});

test('Detached turns use the available width without an outer frame, and reset restores the centered theme layout', async ({ page }) => {
    const lastId = await seedConversation(page, true);
    const drawer = await openAppearance(page);
    await drawer.getByRole('button', { name: 'Theme & Colors', exact: true }).click();
    await drawer.getByRole('combobox', { name: 'Theme preset' }).selectOption({ label: 'Celestial Macaron' });
    await drawer.getByRole('button', { name: 'Chat Interface', exact: true }).click();
    const layout = page.locator('#sheld');
    const width = drawer.getByRole('slider', { name: 'Chat width', exact: true });
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const last = page.locator(`#chat .mes[mesid="${lastId}"]`);
    const previous = page.locator(`#chat .mes[mesid="${lastId - 1}"]`);
    await expandAppearance(drawer, 'Layout');
    await expect(width).toHaveValue('58');

    for (const name of ['Tide', 'Bubbles']) {
        await style.selectOption(name);
        await expect.poll(async () => (await canvas(page)).content).toBe('none');
        for (const turn of [previous, last]) {
            await expect(turn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
            await expect(turn.locator('.mes_block')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
            await expect(turn.locator('.mes_block')).toHaveCSS('border-top-width', '0px');
        }
        const available = (await page.locator('#chat').boundingBox()).width;
        const line = last.locator('.mes_text p').first();
        expect((await line.boundingBox()).width).toBeGreaterThan(available * .72);
        const user = await previous.locator('.mes_text').boundingBox();
        const speaker = await last.locator('.mes_text').boundingBox();
        expect(user.x).toBeGreaterThan(speaker.x + 8);
        expect(user.x + user.width).toBeGreaterThan(speaker.x + speaker.width + 8);
    }
    const originalBubble = (await last.locator('.mes_text').boundingBox()).width;
    await drawer.getByRole('button', { name: 'Right', exact: true }).click();
    await width.press('End');
    await expect.poll(async () => (await last.locator('.mes_text').boundingBox()).width).toBeGreaterThan(originalBubble + 90);
    await drawer.getByRole('slider', { name: 'Chat height', exact: true }).press('Home');
    await drawer.getByRole('slider', { name: 'Composer width', exact: true }).press('Home');
    await expandAppearance(drawer, 'Artwork');
    await drawer.getByRole('checkbox', { name: 'Hide avatars in this style' }).check();
    await expandAppearance(drawer, 'Layout');
    await expect(width).toHaveValue('100');
    await drawer.getByRole('button', { name: 'Reset chat layout' }).click();
    await expect(drawer.getByRole('button', { name: 'Center', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(width).toHaveValue('58');
    await expect(drawer.getByRole('slider', { name: 'Chat height', exact: true })).toHaveValue('100');
    await expect(drawer.getByRole('slider', { name: 'Composer width', exact: true })).toHaveValue('100');
    await expandAppearance(drawer, 'Artwork');
    await expect(drawer.getByRole('checkbox', { name: 'Hide avatars in this style' })).toBeChecked();
    await expect(style).toHaveValue('1');
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    const frame = await layout.boundingBox();
    expect(frame.x + frame.width / 2).toBeCloseTo(720, 0);
    expect(frame.width).toBeCloseTo(1440 * .58, 0);
    expect(frame.height).toBeGreaterThan(800);
    const saved = await saveAppearance(page);
    expect(saved.chat_width).toBe(58);
    expect(saved.chat_appearance).toMatchObject({ position: 'center', height: 100, inputWidth: 100 });
});

test('message badges share a saved tint and reveal from the header or keyboard focus', async ({ page, browser }) => {
    test.setTimeout(60_000);
    await expect(page.locator('.splash-screen')).toBeHidden();
    const lastId = await seedConversation(page, false, true);
    const drawer = await openAppearance(page);
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expandAppearance(drawer, 'Details');
    await drawer.getByText('Message badges & buttons', { exact: true }).click();
    const color = drawer.getByLabel('Badge color', { exact: true });
    const setRange = (name, value) => drawer.getByRole('slider', { name, exact: true }).evaluate((input, next) => {
        input.value = String(next);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }, value);
    await color.fill('#865d6e');
    await setRange('Badge opacity', 42);

    const last = page.locator(`#chat .mes[mesid="${lastId}"]`);
    const badge = last.locator('.chlo-message-meta');
    const actions = last.locator('.mes_buttons');
    const more = actions.locator('.extraMesButtonsHint');
    const edit = actions.locator('.mes_edit');
    const reason = last.locator('.mes_reasoning_details');
    const readTint = locator => locator.evaluate(node => {
        const pixel = document.createElement('canvas');
        pixel.width = pixel.height = 1;
        const ctx = pixel.getContext('2d');
        ctx.fillStyle = getComputedStyle(node).backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    });
    for (const selector of ['.mesIDDisplay', '.tokenCounterDisplay', '.mes_reasoning_header', '.extraMesButtonsHint', '.mes_edit']) {
        await expect.poll(async () => {
            const rgba = await readTint(last.locator(selector));
            return rgba.every((channel, index) => Math.abs(channel - [134, 93, 110, 107][index]) <= 2);
        }).toBe(true);
    }

    await drawer.getByRole('checkbox', { name: 'Reveal on hover' }).check();
    await setRange('Fade in', 75);
    await setRange('Fade out', 300);
    await drawer.getByRole('combobox', { name: 'Fade curve' }).selectOption('linear');
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    await expect(drawer).toBeHidden();
    const leaveMessage = async () => {
        await page.mouse.move(10, 50);
        await page.evaluate(() => document.activeElement?.blur());
    };
    await leaveMessage();
    await expect(badge).toHaveCSS('opacity', '0');
    await expect(actions).toHaveCSS('opacity', '0');
    await expect(reason).toHaveCSS('opacity', '0');
    await expect(badge).toHaveCSS('transition-duration', '0.3s');
    await expect(badge).toHaveCSS('transition-timing-function', 'linear');
    const bounds = await last.boundingBox();
    const header = last.locator('.ch_name');
    const prose = last.locator('.mes_text p').first();
    await prose.hover();
    await expect(badge).toHaveCSS('pointer-events', 'none');
    await expect(badge).toHaveCSS('opacity', '0');
    await header.locator('.name_text').hover();
    await expect(badge).toHaveCSS('transition-duration', '0.075s');
    await expect(badge).toHaveCSS('opacity', '1');
    expect(await last.boundingBox()).toMatchObject({ width: bounds.width, height: bounds.height });
    await header.hover();
    await edit.hover();
    await expect(actions).toHaveCSS('opacity', '1');
    await prose.hover();
    await expect(badge).toHaveCSS('opacity', '0');
    await reason.locator('.mes_reasoning_header').hover();
    await expect(reason).toHaveCSS('opacity', '1');

    await leaveMessage();
    await edit.focus();
    await expect(actions).toHaveCSS('opacity', '1');
    await edit.press('Enter');
    await expect(last.locator('.edit_textarea')).toBeVisible();
    await leaveMessage();
    await expect(last.locator('.mes_edit_buttons')).toHaveCSS('opacity', '1');
    await expect.poll(() => readTint(last.locator('.mes_edit_done')).then(rgba => rgba[3])).toBe(107);
    await last.locator('.mes_edit_cancel').press('Enter');
    await expect(last.locator('.edit_textarea')).toBeHidden();

    await more.press('Enter');
    await expect(actions.locator('.extraMesButtons')).toBeVisible();
    await leaveMessage();
    await expect(actions).toHaveCSS('opacity', '1');
    await expect.poll(() => readTint(actions.locator('.mes_copy')).then(rgba => rgba[3])).toBe(107);
    await page.locator('#send_textarea').click();
    await expect(actions.locator('.extraMesButtons')).toBeHidden();
    await reason.locator('summary').press('Enter');
    await expect(reason).toHaveAttribute('open', '');
    await leaveMessage();
    await expect(reason).toHaveCSS('opacity', '1');
    await expect.poll(() => readTint(reason.locator('.mes_reasoning_copy')).then(rgba => rgba[3])).toBe(107);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(badge).toHaveCSS('transition-duration', '0s');
    const tideSettings = await openAppearance(page);
    await tideSettings.getByRole('combobox', { name: 'Chat style', exact: true }).selectOption('Tide');
    await tideSettings.getByRole('button', { name: 'Close chat appearance' }).click();
    await expect(tideSettings).toBeHidden();
    await leaveMessage();
    await expect(badge).toHaveCSS('opacity', '0');
    await expect.poll(() => readTint(last.locator('.tokenCounterDisplay')).then(rgba => rgba[3])).toBe(107);
    const saved = await saveAppearance(page);
    expect(saved.chat_appearance.messageControls).toEqual({ color: '#865d6e', opacity: 42, revealOnHover: true, fadeIn: 75, fadeOut: 300, fadeCurve: 'linear' });

    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
        const mobile = await phone.newPage();
        await mobile.goto(url);
        await waitReady(mobile);
        const lastIdOnPhone = await seedConversation(mobile);
        const mobileBadge = mobile.locator(`#chat .mes[mesid="${lastIdOnPhone}"] .tokenCounterDisplay`);
        await expect(mobile.locator('#chat')).toHaveClass(/chlo-message-controls-on-hover/);
        await expect(mobileBadge.locator('..')).toHaveCSS('opacity', '1');
        await expect.poll(() => readTint(mobileBadge).then(rgba => rgba[3])).toBe(107);
    } finally {
        await phone.close();
    }
});

test('Journal advances on wheel up and returns on wheel down only over the scenery', async ({ page }) => {
    const home = page.locator('#chat > .welcomePanel');
    const scene = home.locator('.homeScene span');
    await expect(scene).toHaveText('The Writer’s Attic');
    await expect(home.locator('.homeGuide')).toContainText('Scroll up');
    await home.locator('.homePause').click();
    const scrollAllowed = await home.locator('.homeJournal').evaluate(panel =>
        panel.dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, cancelable: true })));
    expect(scrollAllowed).toBe(true);
    await home.locator('.homeVista').hover();
    await page.mouse.wheel(0, 120);
    await page.mouse.wheel(0, 20);
    await page.mouse.wheel(0, -42);
    await expect(scene).toHaveText('Autumn Treetops');
    await delay(600); // Separate the two wheel gestures past the scene change cooldown.
    await page.mouse.wheel(0, 120);
    await expect(scene).toHaveText('The Writer’s Attic');

    await home.locator('.homePrev').click();
    await expect(scene).toHaveText('Willow Promenade');
    await expect(home.locator('.homeGuide')).toHaveText('Return to the attic');
    await home.locator('.homeVista').hover();
    await delay(600);
    await page.mouse.wheel(0, -120);
    await page.mouse.wheel(0, -20);
    await page.mouse.wheel(0, 42);
    await expect(scene).toHaveText('Hydrangea Steps');
    await expect(home.locator('.homeGuide')).toContainText('Scroll up');
});

async function watchOpeningArt(page) {
    const requested = [];
    await page.route('**/chlolirium/home/art/*.webp', route => {
        requested.push(route.request().url().split('/').pop());
        return route.continue();
    });
    return requested;
}

async function restoreIntoChat(page) {
    await page.route('**/api/settings/get', async route => {
        const response = await route.fetch();
        const json = await response.json();
        const settings = JSON.parse(json.settings);
        settings.power_user.auto_load_chat = true;
        settings.active_character = 'qa-card.png';
        settings.active_group = null;
        json.settings = JSON.stringify(settings);
        await route.fulfill({ response, json });
    });
    await page.reload();
    await waitReady(page);
    await expect(page.locator('#chat > .mes').first()).toBeVisible();
    await expect(page.locator('#chat > .welcomePanel')).toHaveCount(0);
}

test('opening a restored chat skips Home artwork', async ({ page }) => {
    const requested = await watchOpeningArt(page);
    await restoreIntoChat(page);
    expect(requested).toEqual([]);
});

for (const delayed of [false, true]) {
    test('Journal recovers from ' + (delayed ? 'stalled' : 'failed') + ' artwork on a first return from chat', async ({ page }) => {
        test.setTimeout(70_000);
        await restoreIntoChat(page);
        let release;
        const held = new Promise(resolve => { release = resolve; });
        const artwork = '**/home/art/Writers-Attic-Champagne.webp';
        await page.route(artwork, async route => {
            if (!delayed) return route.abort();
            await held;
            await route.continue();
        });
        try {
            await page.locator('#rn-home').click();
            const retry = page.getByRole('button', { name: 'Retry artwork' });
            await expect(retry).toBeVisible({ timeout: 8000 });
            await expect(page.locator('.chlo-transition')).toHaveCount(0);
            await expect(page.locator('.homeArt img')).toHaveCount(0);
            if (delayed) {
                // Pick another destination before the old request completes.
                await page.locator('.homeNext').click();
                await expect(page.locator('.homeScene span')).toHaveText('Autumn Treetops');
                const response = page.waitForResponse(artwork);
                release();
                await (await response).finished();
                await page.evaluate(async () => {
                    const image = new Image();
                    image.src = '/scripts/chlolirium/home/art/Writers-Attic-Champagne.webp';
                    await image.decode();
                });
                await expect(page.locator('.homeArt img:only-child')).toHaveAttribute('src', /Autumn-Treetops/);
                expect(await page.evaluate(async () => (await import('/scripts/chlolirium/home/index.js')).savedHomeScene())).toBe('Autumn-Treetops');
            } else {
                await page.unroute(artwork);
                await retry.click();
                await expect(page.locator('.homeArt img:only-child')).toHaveAttribute('src', /Writers-Attic/);
            }
            await expect(retry).toHaveCount(0);
        } finally {
            release();
        }
    });
}

async function countJournalDraws(page) {
    await page.evaluate(() => {
        const ctx = document.querySelector('.homeVista canvas').getContext('2d');
        const clear = ctx.clearRect.bind(ctx);
        window.journalDraws = 0;
        ctx.clearRect = (...args) => {
            window.journalDraws++;
            clear(...args);
        };
    });
    await page.waitForFunction(() => window.journalDraws >= 2);
}

async function expectJournalStill(page) {
    const changes = await page.evaluate(async () => {
        const camera = document.querySelector('.homeVista');
        const before = camera.style.transform;
        const draws = window.journalDraws;
        camera.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 10, clientY: 10 }));
        for (let i = 0; i < 10; i++) await new Promise(resolve => requestAnimationFrame(resolve));
        return { frames: window.journalDraws - draws, moved: before !== camera.style.transform };
    });
    expect(changes).toEqual({ frames: 0, moved: false });
}

test('Journal motion follows live system and app preferences without losing manual pause', async ({ page }) => {
    const pause = page.locator('.homePause');
    const toggle = page.locator('#reduced_motion');
    const setReduced = enabled => toggle.evaluate((input, value) => {
        input.checked = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    }, enabled);
    await countJournalDraws(page);
    await setReduced(true);
    await expectJournalStill(page);
    await expect(pause).toBeDisabled();
    await page.locator('.homeNext').click();
    await expect(page.locator('.homeArt img:only-child')).toHaveAttribute('src', /Autumn-Treetops/);
    await setReduced(false);
    await expect(pause).toBeEnabled();
    await page.evaluate(() => { window.journalDraws = 0; });
    await page.waitForFunction(() => window.journalDraws >= 2);
    await pause.click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(toggle).toBeDisabled();
    await expect(toggle).toBeChecked();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    await expect(pause).toHaveAccessibleName('Resume motion');
    await expectJournalStill(page);
    await pause.click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(pause).toBeDisabled();
    await expectJournalStill(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await expect(pause).toHaveAccessibleName('Pause motion');
    await page.evaluate(() => { window.journalDraws = 0; });
    await page.waitForFunction(() => window.journalDraws >= 2);
});

test('Journal settles a blend on hide and suspends the butterfly loop until visible', async ({ page }) => {
    await countJournalDraws(page);
    const hidden = await page.evaluate(async () => {
        const art = document.querySelector('.homeArt');
        const blending = new Promise(resolve => {
            const observer = new MutationObserver(() => {
                if (art.childElementCount < 2) return;
                observer.disconnect();
                resolve();
            });
            observer.observe(art, { childList: true });
        });
        document.querySelector('.homeNext').click();
        await blending;
        // Hold the real player to distinguish a forced finish from a natural one.
        for (const effect of art.getAnimations({ subtree: true })) effect.pause();
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return art.childElementCount;
    });
    expect(hidden).toBe(1);
    await expectJournalStill(page);
    await page.evaluate(() => {
        delete document.hidden;
        window.journalDraws = 0;
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => window.journalDraws >= 2);
    await expect(page.locator('.homeArt img:only-child')).toHaveAttribute('src', /Autumn-Treetops/);
});

test('Journal releases a held cover when reduced motion changes mid-fade', async ({ page }) => {
    await countJournalDraws(page);
    await page.evaluate(async () => {
        const { withJournalTransition } = await import('/scripts/chlolirium/home/transition.js');
        const started = new Promise(resolve => {
            const observer = new MutationObserver(() => {
                const effect = document.querySelector('.chlo-transition')?.getAnimations()[0];
                if (!effect) return;
                observer.disconnect();
                effect.pause();
                resolve();
            });
            observer.observe(document.body, { childList: true });
        });
        // Keep Home mounted, as on a failed or superseded chat selection.
        window.openResult = withJournalTransition(() => false);
        await started;
    });
    await expectJournalStill(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('.chlo-transition')).toHaveCount(0);
    expect(await page.evaluate(() => window.openResult)).toBe(false);
    await expectJournalStill(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => { window.journalDraws = 0; });
    await page.waitForFunction(() => window.journalDraws >= 2);
});

test('Journal batches a burst of pointer moves and commits the last resize on release', async ({ page }) => {
    const widget = page.locator('.homeJournal');
    const handle = widget.locator('.homeResize');
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + 10, box.y + 10);
    await handle.evaluate(el => el.addEventListener('pointerdown', event => {
        window.dragPointer = event.pointerId;
    }, { once: true }));
    await page.mouse.down();
    const result = await handle.evaluate((grip, start) => {
        const journal = grip.closest('.homeJournal');
        const bounds = journal.getBoundingClientRect.bind(journal);
        const initial = bounds().width;
        let reads = 0;
        journal.getBoundingClientRect = () => { reads++; return bounds(); };
        for (let dx = 10; dx <= 70; dx++) {
            grip.dispatchEvent(new PointerEvent('pointermove', {
                pointerId: window.dragPointer, pointerType: 'mouse', isPrimary: true, bubbles: true,
                clientX: start.x + 10 + dx, clientY: start.y + 10,
            }));
        }
        const during = reads;
        grip.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: window.dragPointer }));
        delete journal.getBoundingClientRect;
        return { during, delta: bounds().width - initial };
    }, box);
    await page.mouse.up();
    expect(result.delta).toBeCloseTo(70, 0);
    expect(result.during).toBe(0);
    await expect(widget).not.toHaveClass(/homeMoving/);
});

test('Journal retains the Attic lighting and paused camera, then hands off an active blend once', async ({ page }) => {
    test.setTimeout(70_000);
    await page.locator('.homePause').click();
    for (const title of ['Stoke the fire', 'Change crystal light']) {
        await page.getByRole('button', { name: title }).evaluate(button => button.click());
    }
    await page.evaluate(async () => {
        const app = await import('/script.js');
        const id = app.characters.findIndex(c => c.avatar === 'qa-card.png');
        window.covers = [];
        new MutationObserver(changes => {
            for (const change of changes) {
                for (const node of change.addedNodes) {
                    if (node.classList?.contains('chlo-transition')) {
                        const painting = node.querySelector('.chlo-painting');
                        window.covers.push({
                            file: painting?.querySelector('img')?.src.split('/').pop(),
                            lit: !!painting?.matches('.homeWarm.homeRose'),
                            layers: document.querySelectorAll('#chat .homeArt img').length,
                        });
                    }
                }
            }
        }).observe(document.body, { childList: true });
        await app.selectCharacterById(id);
        await app.closeCurrentChat();
    });
    await expect(page.locator('.homeVista.homeRose.homeWarm')).toHaveCount(1);
    await expect(page.locator('.homePause')).toHaveAccessibleName('Resume motion');
    await page.locator('.homePause').click();
    const results = await page.evaluate(async () => {
        const app = await import('/script.js');
        const id = name => app.characters.findIndex(c => c.avatar === name);
        const blend = new Promise(resolve => {
            const watch = new MutationObserver(() => {
                if (document.querySelectorAll('.homeArt img').length !== 2) return;
                watch.disconnect();
                resolve();
            });
            watch.observe(document.querySelector('.homeArt'), { childList: true });
        });
        document.querySelector('.homeNext').click();
        await blend;
        const success = await Promise.all([app.selectCharacterById(id('qa-other.png')), app.selectCharacterById(id('qa-card.png'))]);
        await app.closeCurrentChat();
        return { success, covers: window.covers };
    });
    expect(results.success).toEqual([false, true]);
    expect(results.covers).toEqual([
        { file: 'Writers-Attic-Champagne.webp', lit: true, layers: 1 },
        { file: 'Writers-Attic-Champagne.webp', lit: true, layers: 0 },
        { file: 'Autumn-Treetops.webp', lit: false, layers: 1 },
        { file: 'Autumn-Treetops.webp', lit: false, layers: 0 },
    ]);
    await expect(page.locator('.homeScene span')).toHaveText('Autumn Treetops');
});

for (const width of [1920, 390]) {
    test(`Drawers overlay the Journal without moving text or resizing portraits at ${width}px`, async ({ page }) => {
        test.setTimeout(60_000);
        await page.setViewportSize({ width, height: width === 390 ? 844 : 950 });
        const home = page.locator('#chat > .welcomePanel');
        await expect(home.locator('.homeCard')).toHaveCount(2);
        if (width === 390) {
            await page.locator('.cm-menu').click();
            await page.locator('#cm-sidebar').getByText('Recent chats').click();
        }
        await expect(home.locator('.homeJournal')).toBeVisible();
        await home.evaluate(async panel => {
            await document.fonts.ready;
            // Let the rail offsets settle after changing the viewport.
            await Promise.all(panel.getAnimations({ subtree: true })
                .filter(anim => ['top', 'left'].includes(anim.transitionProperty))
                .map(anim => anim.finished));
        });
        const layout = () => home.evaluate(panel => {
            const parts = panel.querySelectorAll('.homeBrand, .homeStage, .homeJournal, .showRecentChats, .homeCard, .homeCardName, .homeScene span, .homeGuide');
            return Array.from(parts, part => {
                const { x, y, width, height } = part.getBoundingClientRect();
                return { name: part.className, x, y, width, height };
            });
        });
        async function checkDrawer(key, id) {
            const before = await layout();
            const drawer = page.locator('#' + id);
            await openTool(page, key);
            await expect(drawer).toHaveClass(/openDrawer/);
            await drawer.evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished)));
            await drawer.click({ trial: true });
            expect(await layout(), key + ' open').toEqual(before);
            if (width === 390) await dismissTool(page);
            else await page.locator(`#rn-left-rail [data-rn-key="${key}"]`).click();
            await expect(drawer).toBeHidden();
            expect(await layout(), key + ' closed').toEqual(before);
        }

        await checkDrawer('aiconfig', 'left-nav-panel');
        await checkDrawer('api', 'rm_api_block');
        await home.locator('.hideRecentChats').click();
        await checkDrawer('extensions', 'rm_extensions_block');
        await checkDrawer('quickreplies', 'chlo-quick-replies-drawer');
        if (width === 390) {
            await page.locator('.cm-menu').click();
            await page.locator('#cm-sidebar').getByText('Recent chats').click();
        } else await home.locator('.showRecentChats').click();
        await expect(home.locator('.homeJournal')).toBeVisible();
    });
}

test('Home filters portraits in place and releases them on close at desktop and phone width', async ({ page }) => {
    const home = page.locator('#chat > .welcomePanel');
    const search = home.getByRole('searchbox', { name: 'Search characters' });
    const options = home.locator('.homeResults .homeOption');
    async function checkPicker() {
        await expect(options.first()).toBeVisible();
        const first = await options.first().elementHandle();
        const name = await first.getAttribute('aria-label');
        await search.fill('no-such-character');
        await expect(home.locator('.homeResults .homeOption:visible')).toHaveCount(0);
        await expect(home.getByText('No matches', { exact: true })).toBeVisible();
        await search.fill(name.toUpperCase());
        await expect(options.first()).toBeVisible();
        expect(await first.evaluate(button => button.isConnected && !button.hidden)).toBe(true);
        await home.locator('.homeClose').click();
        await expect(home.locator('.homeContent')).toBeEmpty();
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await home.locator('.homeAdd').click();
    await checkPicker();
    await page.setViewportSize({ width: 390, height: 900 });
    await page.locator('.cm-menu').click();
    await page.locator('#cm-sidebar').getByRole('button', { name: 'Add character' }).click();
    await checkPicker();
});

test('Journal panels fit below the header and its collapsed handle on short phones', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 375, height: 568 });
    const home = page.locator('#chat > .welcomePanel');
    const sheet = home.locator('.homeSheet');
    const edge = page.locator('.cm-edge');
    async function checkPanel() {
        await expect(sheet).toBeInViewport({ ratio: 1 });
        const bounds = await sheet.boundingBox();
        expect(bounds.y).toBeGreaterThanOrEqual((await edge.boundingBox()).y + 20);
        await home.locator('.homeClose').click();
        await expect(sheet).toBeHidden();
    }

    for (const action of ['.homeIndex', '.homeQuick']) {
        await openJournalOptions(page);
        await home.locator(action).click();
        await checkPanel();
    }
    await edge.click();
    await expect(edge).toHaveAccessibleName('Show header');
    await home.locator('.homeEdit').first().click();
    await checkPanel();
});

test('Journal keeps the selected scene, widgets and shortcuts across reload and phone width', async ({ page }) => {
    test.setTimeout(60_000);
    const home = page.locator('#chat > .welcomePanel');
    const scene = home.locator('.homeScene span');
    await expect(home.locator('nav, [data-layout]')).toHaveCount(0);
    await expect(home.locator('.homeJournal')).toBeVisible();
    await expect(scene).toHaveText('The Writer’s Attic');
    await expect(home.locator('.homeCard')).toHaveCount(2);
    await home.locator('.homePause').click();
    await home.getByRole('button', { name: 'The Eternal Library' }).click();
    await expect(scene).toHaveText('Inside the Last Bookshop');
    await home.locator('.homePrev').click();
    await expect(scene).toHaveText('The Last Bookshop');
    await home.locator('.homeHide').click();
    await expect(home.locator('.homeStage')).toBeHidden();
    await home.locator('.homeShow').click();
    await home.locator('.homeEdit').first().click();
    await home.getByLabel('Quote', { exact: true }).fill('A light in the window.');
    await home.getByRole('button', { name: 'Save widget' }).click();
    await expect(home.locator('.homeQuote').first()).toContainText('A light in the window.');
    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    const requested = await watchOpeningArt(page);
    await page.reload();
    await waitReady(page);
    expect(requested).toEqual(['The-Last-Bookshop.webp']);
    await expect(home.locator('.homeJournal')).toBeVisible();
    await expect(scene).toHaveText('The Last Bookshop');
    await expect(home.locator('.homeQuote').first()).toContainText('A light in the window.');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(home.locator('.homeJournal')).toBeHidden();
    await page.locator('.cm-menu').click();
    await page.locator('#cm-sidebar').getByText('Recent chats').click();
    await expect(home.locator('.homeJournal')).toBeInViewport();
    await home.locator('.hideRecentChats').click();
    await expect(home.locator('.homeJournal')).toBeHidden();
    await home.locator('.homeNext').click();
    await expect(scene).toHaveText('Inside the Last Bookshop');
    await openJournalOptions(page);
    await home.getByRole('button', { name: 'Open private assistant' }).click();
    await expect(page.locator('#chlo-damon .widget')).toBeVisible();
    await page.locator('#chlo-damon [data-damon=min]').click();
    await expect(page.locator('#chlo-damon .mini')).toBeVisible();
    await expect(home.locator('.homeFooter [aria-controls="chlo-damon"]')).toHaveCount(0);
    await home.locator('.homeOpen').last().click();
    await expect(home).toHaveCount(0);
    await expect(page.locator('#chat .mes').first()).toBeVisible();
    await expect(page.locator('#chlo-toolbar-mobile-slot #chlo-damon .mini')).toHaveCount(1);
});

async function reducedTransparency(page) {
    const session = await page.context().newCDPSession(page);
    return async enabled => {
        await session.send('Emulation.setEmulatedMedia', {
            features: enabled ? [{ name: 'prefers-reduced-transparency', value: 'reduce' }] : [],
        });
        expect(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches)).toBe(enabled);
    };
}

// Relative colors can serialize as color(srgb ...) or rgb(...). Compare the
// actual tint bytes, keeping opacity of the surface separate from its tint.
async function glassSamples(page, selectors) {
    return page.evaluate(selectors => {
        const ctx = document.createElement('canvas').getContext('2d');
        return Object.fromEntries(selectors.map(key => {
            const [selector, pseudo] = key.split('::');
            const node = document.querySelector(selector);
            if (!node) throw Error('Missing surface ' + key);
            const style = getComputedStyle(node, pseudo ? '::' + pseudo : null);
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = style.backgroundColor;
            ctx.fillRect(0, 0, 1, 1);
            return [key, { tint: [...ctx.getImageData(0, 0, 1, 1).data], filter: style.backdropFilter, opacity: style.opacity }];
        }));
    }, selectors);
}

test('Shared glass follows live menu settings and keeps independent widget and bar colors through reduced transparency', async ({ page }) => {
    await page.locator('.homeBrand').click();
    await page.getByRole('button', { name: 'Open private assistant' }).click();
    await expect(page.locator('#chlo-damon .widget')).toBeVisible();
    await page.evaluate(async () => {
        await (await import('/scripts/chlolirium/story-tracker/index.js')).openTracker();
        document.body.classList.remove('no-blur');
        const root = document.documentElement;
        root.dataset.chloLeftRailBackground = 'custom';
        root.dataset.chloEmojiBackground = 'custom';
        for (const [name, value] of Object.entries({
            SmartThemeBlurTintColor: 'rgba(42, 40, 36, 0.5)', blurStrength: '7',
            customTopBarColor: 'rgba(68, 54, 46, 0.6)', chloLeftRailTint: 'rgba(32, 38, 42, 0.4)',
            chloEmojiTint: 'rgba(74, 62, 54, 0.5)', chloEmojiBlur: 'blur(11px)',
        })) root.style.setProperty('--' + name, value);
        const tracker = document.getElementById('chlo-tracker');
        tracker.style.setProperty('--tracker-filter', 'blur(9px)');
        tracker.style.setProperty('--tracker-tint', 'rgba(56, 42, 28, .5)');
        const damon = document.getElementById('chlo-damon');
        damon.style.setProperty('--blur', '13px');
        damon.style.setProperty('--tonal', '48 34 24');
        damon.style.setProperty('--frost', '.5');
    });
    await page.locator('#chlo-tracker [data-part="story"]').dispatchEvent('contextmenu', { clientX: 120, clientY: 100 });
    await expect(page.locator('#damon-target')).toBeVisible();
    const reduce = await reducedTransparency(page);
    const panels = ['.homeJournal', '.homeCard', '.homeTools', '#user-settings-block', '#options', '#extensionsMenu', '#damon-settings', '#damon-target'];
    const bars = ['#top-bar', '#rn-top-bar', '#rn-left-rail'];
    const widgets = ['#chlo-emoji-panel', '#chlo-tracker', '#chlo-damon .widget', '#chlo-damon .mini'];
    const all = [...panels, ...bars, ...widgets];
    const initial = await glassSamples(page, all);
    for (const key of [...panels, ...bars]) expect(initial[key].filter, key).toBe('blur(7px)');
    for (const key of panels) expect(initial[key].tint, key).toEqual([42, 40, 36, 128]);
    expect(widgets.map(key => initial[key].filter)).toEqual(['blur(11px)', 'blur(9px)', 'blur(13px) saturate(1.15)', 'blur(13px) saturate(1.15)']);
    await page.evaluate(() => document.body.classList.add('no-blur'));
    const off = await glassSamples(page, all);
    for (const key of all) {
        expect(off[key].filter, key).toBe('none');
        expect(off[key].tint, key).toEqual(initial[key].tint);
    }
    // A solid menu tint must not spill over to individually styled widgets.
    await page.evaluate(() => document.documentElement.style.setProperty('--SmartThemeBlurTintColor', 'rgb(42, 40, 36)'));
    const opaque = await glassSamples(page, all);
    for (const key of panels) expect(opaque[key].tint, key).toEqual([42, 40, 36, 255]);
    for (const key of [...bars, ...widgets]) expect(opaque[key], key).toEqual(off[key]);
    await page.evaluate(() => {
        document.documentElement.style.setProperty('--SmartThemeBlurTintColor', 'rgba(42, 40, 36, 0.5)');
        document.body.classList.remove('no-blur');
    });
    await reduce(true);
    const solid = await glassSamples(page, all);
    for (const key of panels) expect(solid[key].tint, key).toEqual([42, 40, 36, 255]);
    expect([...bars, ...widgets].map(key => solid[key].tint)).toEqual([
        [68, 54, 46, 255], [68, 54, 46, 255], [32, 38, 42, 255],
        [74, 62, 54, 255], [56, 42, 28, 255], [48, 34, 24, 255], [48, 34, 24, 255],
    ]);
    for (const key of all) expect(solid[key].filter, key).toBe('none');
    await reduce(false);
    expect(await glassSamples(page, all)).toEqual(initial);
});

test('Shared glass keeps canvas, message and composer tints distinct at desktop and phone width', async ({ page }) => {
    await seedConversation(page);
    const reduce = await reducedTransparency(page);
    const drawer = await openAppearance(page);
    const surface = drawer.getByRole('group', { name: 'Chat surface' });
    const card = '#chat .mes:last-child .mes_text';
    const composer = '#send_form';
    const sheet = '#sheld::before';
    await page.evaluate(() => {
        document.documentElement.style.setProperty('--SmartThemeBlurTintColor', 'rgba(42, 40, 36, .5)');
        document.documentElement.style.setProperty('--blurStrength', '7');
    });
    await expect(page.locator(card)).toHaveCSS('backdrop-filter', 'blur(12px)');
    await reduce(true);
    await expect(page.locator(card)).toHaveCSS('backdrop-filter', 'none');
    const solid = await glassSamples(page, [sheet, composer]);
    expect(solid[sheet]).toEqual({ tint: [52, 34, 28, 255], filter: 'none', opacity: '1' });
    expect(solid[composer]).toEqual({ tint: [42, 40, 36, 255], filter: 'none', opacity: '1' });
    await reduce(false);
    await surface.getByRole('button', { name: 'Cards' }).click();
    await expect(page.locator(card)).toHaveCSS('backdrop-filter', 'blur(12px)');
    const overlay = await page.locator(card).evaluate(el => getComputedStyle(el).backgroundImage);
    expect(overlay).toBe('none');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(card)).toHaveCSS('backdrop-filter', 'blur(3px)');
    await expect(page.locator(composer)).toHaveCSS('backdrop-filter', 'blur(7px)');
    await reduce(true);
    const compact = await glassSamples(page, [card, composer]);
    expect(compact[card]).toEqual(solid[sheet]);
    expect(compact[composer]).toEqual(solid[composer]);
    expect((await canvas(page)).content).toBe('none');
    await expect(page.locator(card)).toHaveCSS('background-image', overlay);
    await reduce(false);
    await expect(page.locator(card)).toHaveCSS('background-color', 'rgba(52, 34, 28, 0.94)');
    await expect(page.locator(card)).toHaveCSS('backdrop-filter', 'blur(3px)');
});

test('Journal follows theme colors and restores only the movable assistant', async ({ page }) => {
    const home = page.locator('#chat > .welcomePanel');
    const mini = page.locator('#chlo-damon .mini');
    await home.locator('.homePause').click();
    const panels = home.locator('.homeJournal, .homeCard, .homeTools');
    await expect(panels).toHaveCount(4);
    // Use the theme's opacity, border and blur, including changes while Home is open.
    for (const [tint, border, blur] of [
        ['rgba(30, 30, 30, 0.8)', 'rgba(198, 198, 198, 0.1)', '8px'],
        ['rgba(29, 48, 41, 0.6)', 'rgba(153, 183, 166, 0.3)', '12px'],
    ]) {
        await page.evaluate(({ tint, border, blur }) => {
            const style = document.documentElement.style;
            style.setProperty('--SmartThemeBlurTintColor', tint);
            style.setProperty('--SmartThemeBorderColor', border);
            style.setProperty('--SmartThemeBlurStrength', blur);
        }, { tint, border, blur });
        for (const panel of await panels.all()) {
            await expect(panel).toHaveCSS('background-color', tint);
            await expect(panel).toHaveCSS('border-top-color', border);
            await expect(panel).toHaveCSS('backdrop-filter', 'blur(' + blur + ')');
        }
    }
    await home.locator('.homeBrand').click();
    await home.getByRole('button', { name: 'Open private assistant' }).click();
    await page.locator('#chlo-damon [data-damon=min]').click();
    await mini.press('Shift+ArrowDown');
    // The painting's camera margin must never become scrollable page space.
    expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
    const moved = await mini.boundingBox();
    await page.reload();
    await waitReady(page);
    await expect(mini).toBeVisible();
    await expect(home.locator('.homeDamon, .homeFooter [aria-controls="chlo-damon"]')).toHaveCount(0);
    expect((await mini.boundingBox()).y).toBeCloseTo(moved.y, 0);
    await home.locator('.homeHide').click();
    await expect(mini).toBeHidden();
    await home.locator('.homeShow').click();
    await mini.click();
    await expect(page.locator('#chlo-damon .widget')).toBeVisible();
    await expect(mini).toBeHidden();
});

// Workers reuse a profile. Leave the Recent list and remembered chapter as we found them.
const chapterFixtures = [];
test.afterEach(async () => {
    for (const restore of chapterFixtures.splice(0).reverse()) await restore();
});

async function seedChapterPair(page, group) {
    const user = path.join(dataRoot, 'default-user');
    const folder = group ? path.join(user, 'group chats') : path.join(user, 'chats', 'qa-card');
    if (!group) {
        const card = path.join(user, 'characters', 'qa-card.png');
        const original = await readFile(card);
        chapterFixtures.push(() => writeFile(card, original));
    }
    const prefix = (group ? 'Team ' : 'Solo ') + Date.now();
    const files = [prefix + ' A', prefix + ' B'];
    await mkdir(folder, { recursive: true });
    for (const file of files) {
        const records = [
            { chat_metadata: { chapter: file, integrity: file }, user_name: 'Writer', character_name: 'Seraphina' },
            { name: 'Seraphina', is_user: false, mes: 'Opening ' + file, send_date: '2026-01-02T10:00:00Z' },
            { name: 'Writer', is_user: true, mes: 'Ending ' + file, send_date: '2026-01-02T10:01:00Z' },
        ];
        const target = path.join(folder, file + '.jsonl');
        chapterFixtures.push(() => rm(target, { force: true }));
        await writeFile(target, records.map(row => JSON.stringify(row)).join('\n'));
    }
    const groupId = await page.evaluate(async ({ group, files }) => {
        const app = await import('/script.js');
        let id;
        if (group) {
            const api = await import('/scripts/group-chats.js');
            const response = await fetch('/api/groups/create', {
                method: 'POST', headers: app.getRequestHeaders(),
                body: JSON.stringify({ name: 'Travellers', members: ['qa-card.png'] }),
            });
            id = (await response.json()).id;
            await api.getGroups();
            Object.assign(api.groups.find(g => g.id === id), { chats: files, chat_id: files[0] });
            if (!await api.editGroup(id, true, false)) throw Error('Could not prepare group');
        } else {
            const index = app.characters.findIndex(c => c.avatar === 'qa-card.png');
            await app.updateRemoteChatName(index, files[0]);
        }
        await (await import('/scripts/welcome-screen.js')).openWelcomeScreen({ force: true });
        return id;
    }, { group, files });
    if (groupId) chapterFixtures.push(() => rm(path.join(user, 'groups', groupId + '.json'), { force: true }));
    return { files, groupId, folder };
}

async function observeChapterOpens(page) {
    const reads = [];
    page.on('request', request => {
        if (/\/api\/chats\/(group\/)?get$/.test(request.url())) {
            const body = request.postDataJSON();
            reads.push(body.file_name ?? body.id);
        }
    });
    await page.evaluate(async () => {
        const app = await import('/script.js');
        window.chapterEvents = [];
        for (const name of ['CHAT_CHANGED', 'CHAT_LOADED', 'CHAT_CREATED', 'GROUP_CHAT_CREATED']) {
            app.eventSource.on(app.event_types[name], () => {
                if (app.getCurrentChatId()) window.chapterEvents.push([name, app.getCurrentChatId()]);
            });
        }
    });
    return reads;
}

const openRecent = (page, file) => page.locator('.recentChat[data-file="' + file + '"]').evaluate(el => el.click());

for (const width of [1440, 390]) {
    test(`Long chat rendering keeps the transcript and reading position at ${width}px`, async ({ page }) => {
        test.setTimeout(100_000);
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        const { folder, files } = await seedChapterPair(page, false);
        const file = files[1];
        let releaseImage;
        const imageReady = new Promise(resolve => { releaseImage = resolve; });
        await page.route('**/img/ai4.png?history-map', async route => {
            await imageReady;
            await route.continue();
        });
        const transcript = Array.from({ length: 160 }, (_, i) => ({
            name: i % 2 ? 'Seraphina' : 'Writer', is_user: !(i % 2), send_date: '2026-01-02T10:00:00Z',
            mes: 'Leaf-' + i + '. ' + 'The light was still on by the **river**. '.repeat(2 + (i * 13) % 39),
        }));
        transcript[58].mes += '\n\n![Map](/img/ai4.png?history-map)';
        const last = transcript.at(-1);
        Object.assign(last, { swipe_id: 0, swipes: [last.mes, 'Alternate ending.'], swipe_info: [{ extra: {} }, { extra: {} }] });
        const header = { chat_metadata: { integrity: file }, user_name: 'Writer', character_name: 'Seraphina' };
        await writeFile(path.join(folder, file + '.jsonl'), [header, ...transcript].map(row => JSON.stringify(row)).join('\n'));
        const toggle = page.locator('#chat_render_window');
        await expect(toggle).not.toBeChecked();
        const change = () => toggle.evaluate(input => input.click());
        await change();
        const chat = page.locator('#chat');
        const row = i => chat.locator(`:scope > .mes[mesid="${i}"]`);
        const frames = () => page.evaluate(() => new Promise(resolve => {
            let count = 0;
            const tick = () => ++count === 6 ? resolve() : requestAnimationFrame(tick);
            requestAnimationFrame(tick);
        }));
        const top = i => row(i).evaluate(el => el.getBoundingClientRect().top - el.parentElement.getBoundingClientRect().top);
        const command = script => page.evaluate(text => SillyTavern.getContext().executeSlashCommandsWithOptions(text, {
            handleParserErrors: false, handleExecutionErrors: false,
        }).then(result => result.pipe), script);
        await openRecent(page, file);
        await expect(row(159)).toBeAttached();
        await expect(page.locator('.chlo-transition')).toHaveCount(0);
        await expect(chat.locator(':scope > .mes')).toHaveCount(100);
        await expect(row(159)).toBeInViewport();
        await expect.poll(() => row(60).locator('.mes_text').evaluate(el => el.checkVisibility({ contentVisibilityAuto: true }))).toBe(false);
        const transcriptState = () => page.evaluate(async () => {
            const { chapterTurns } = await import('/scripts/chlolirium/memory/assistant.js');
            const { recallSession } = await import('/scripts/chlolirium/recall/generation.js');
            const session = recallSession();
            const turns = await chapterTurns(session, session.file);
            return [SillyTavern.getContext().chat.length, turns.length, turns[0].text, turns.at(-1).text];
        });
        expect(await transcriptState()).toEqual([160, 160, transcript[0].mes, last.mes]);

        // Prepend while the button is partly visible. Keep the old first row in place.
        await chat.evaluate(el => { el.scrollTop = 9; });
        await frames();
        const before = await top(60);
        // Locator.click scrolls a partially visible button fully into view on
        // narrow screens, moving the transcript *before* the app receives the click.
        const more = page.locator('#show_more_messages');
        await expect(more).toBeInViewport();
        await more.evaluate(button => button.click());
        await expect(row(0)).toBeAttached();
        await frames();
        expect(Math.abs(await top(60) - before)).toBeLessThan(2);
        await expect(chat.locator(':scope > .mes')).toHaveCount(160);
        const image = row(58).locator('.mes_text img');
        expect(await image.evaluate(img => img.complete)).toBe(false);
        releaseImage();
        await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
        await frames();
        expect(Math.abs(await top(60) - before)).toBeLessThan(2);

        for (const id of [106, 34, 138, 15]) {
            await command('/chat-jump ' + id);
            await expect(row(id)).toBeInViewport();
            await frames();
            expect(Math.abs(await top(id)), 'Jump to ' + id).toBeLessThan(3);
        }
        const selection = await page.evaluate(() => {
            const get = i => document.querySelector('#chat .mes[mesid="' + i + '"] .mes_text');
            const range = document.createRange();
            range.setStart(get(15), 0);
            range.setEnd(get(18), get(18).childNodes.length);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            return selection.toString();
        });
        expect(selection).toContain('Leaf-15.');
        expect(selection).toContain('Leaf-18.');
        await change();
        await frames();
        expect(await page.evaluate(() => window.getSelection().toString())).toBe(selection);
        expect(Math.abs(await top(15))).toBeLessThan(3);
        await expect(row(15)).toHaveCSS('content-visibility', 'visible');
        await change();
        await frames();
        expect(Math.abs(await top(15))).toBeLessThan(3);

        // Headless Chromium selects the match without scrolling. Verify that
        // Find exposes the actual text node, then exercise the app's jump.
        const match = await page.evaluate(() => {
            const selection = window.getSelection();
            selection.removeAllRanges();
            if (!window.find('Leaf-127.', false, false, true)) return null;
            return [selection.toString(), selection.anchorNode.parentElement.closest('.mes').getAttribute('mesid')];
        });
        expect(match).toEqual(['Leaf-127.', '127']);
        await expect.poll(() => row(127).locator('.mes_text').evaluate(el => el.checkVisibility({ contentVisibilityAuto: true }))).toBe(true);
        await page.evaluate(() => window.getSelection().removeAllRanges());
        await command('/chat-jump 127');
        await expect(row(127)).toBeInViewport();
        await row(127).locator('.mes_edit').click();
        await row(127).locator('.edit_textarea').fill('Edited in the middle.');
        await row(127).locator('.mes_edit_done').click();
        await expect(row(127).locator('.mes_text')).toHaveText('Edited in the middle.');
        await command('/chat-jump 159');
        await expect(row(159)).toBeInViewport();
        await row(159).locator('.swipe_right').click();
        await expect(row(159).locator('.mes_text')).toHaveText('Alternate ending.');
        await row(159).locator('.swipe_left').click();
        await expect(row(159).locator('.mes_text')).toContainText('Leaf-159.');
        expect(await transcriptState()).toEqual([160, 160, transcript[0].mes, last.mes]);
        expect(await page.evaluate(() => SillyTavern.getContext().chat[127].mes)).toBe('Edited in the middle.');
    });
}

test('Long chat rendering is optional and keeps the saved message count across reload', async ({ page }) => {
    const drawer = page.locator('#user-settings-block');
    await page.locator('#rn-left-rail [data-rn-key="usersettings"]').click();
    await drawer.getByRole('button', { name: /^Chat & Messages/ }).click();
    await drawer.getByRole('button', { name: /^History & Editing/ }).click();
    const toggle = drawer.getByRole('checkbox', { name: 'Optimize long chats (experimental)' });
    await expect(toggle).not.toBeChecked();
    const count = drawer.locator('#chat_truncation');
    await count.fill('0');
    await toggle.check();
    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    await page.reload();
    await waitReady(page);
    await expect(drawer.locator('#chat_render_window')).toBeChecked();
    await expect(count).toHaveValue('0');
    await expect(page.locator('#chat')).toHaveClass(/chlo-render-window/);
    const { files, folder } = await seedChapterPair(page, true);
    const target = path.join(folder, files[1] + '.jsonl');
    const [header, first, last] = (await readFile(target, 'utf8')).trimEnd().split('\n');
    const middle = Array.from({ length: 108 }, (_, i) => JSON.stringify({ ...JSON.parse(first), mes: 'Group reply ' + i }));
    await writeFile(target, [header, first, ...middle, last].join('\n'));
    await openRecent(page, files[1]);
    await expect(page.locator('#chat > .mes')).toHaveCount(110);
    await expect(page.locator('#chat > #show_more_messages')).toHaveCount(0);
    await expect(page.locator('#chat > .last_mes')).toContainText('Ending ' + files[1]);
    await page.evaluate(async () => (await import('/script.js')).closeCurrentChat());
    await expect(page.locator('#chat > .welcomePanel')).toBeVisible();
    await expect(page.locator('#chat > .mes')).toHaveCount(0);
});

test('Character and group controls follow chat selection with their drawers closed', async ({ page }) => {
    const solo = await seedChapterPair(page, false);
    const team = await seedChapterPair(page, true);
    const panels = () => page.evaluate(() => {
        const displayed = id => getComputedStyle(document.getElementById(id)).display !== 'none';
        return {
            character: displayed('chara_cfg_container'),
            group: displayed('groupchat_cfg_use_chara_container'),
            prompt: displayed('sd_character_prompt_block'),
            single: displayed('expression-wrapper'),
            novel: displayed('visual-novel-wrapper'),
        };
    });
    await page.evaluate(async () => { (await import('/scripts/power-user.js')).power_user.waifuMode = true; });
    await openRecent(page, team.files[1]);
    await expect.poll(panels).toEqual({ character: false, group: true, prompt: false, single: false, novel: true });
    await page.evaluate(async () => (await import('/script.js')).closeCurrentChat());
    await openRecent(page, solo.files[1]);
    await expect.poll(panels).toEqual({ character: true, group: false, prompt: true, single: true, novel: false });
    await expect(page.locator('#open_chat_expressions')).not.toHaveCSS('display', 'none');
    await page.evaluate(async () => (await import('/script.js')).closeCurrentChat());
    await expect(page.locator('#open_chat_expressions')).toHaveCSS('display', 'none');
    await expect(page.locator('#no_chat_expressions')).not.toHaveCSS('display', 'none');
});

for (const group of [false, true]) {
    const kind = group ? 'group' : 'character';
    test('Recent chats reads and activates exactly the selected ' + kind + ' chapter once', async ({ page }) => {
        if (group) await page.setViewportSize({ width: 390, height: 844 });
        const { files, groupId } = await seedChapterPair(page, group);
        const reads = await observeChapterOpens(page);
        for (const file of [files[1], files[1], files[0]]) {
            await openRecent(page, file);
            await expect(page.locator('#chat > .mes .mes_text').last()).toHaveText('Ending ' + file, { timeout: 20000 });
            await expect(page.locator('.chlo-transition')).toHaveCount(0, { timeout: 15000 });
            expect(reads.splice(0)).toEqual([file]);
            const events = await page.evaluate(() => window.chapterEvents.splice(0));
            expect(events).toEqual(group ? [['CHAT_CHANGED', file]] : [['CHAT_CHANGED', file], ['CHAT_LOADED', file]]);
            expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chapter)).toBe(file);
            if (group) {
                const pathName = path.join(dataRoot, 'default-user', 'groups', groupId + '.json');
                expect(JSON.parse(await readFile(pathName, 'utf8')).chat_id).toBe(file);
            } else {
                const saved = await page.evaluate(async () => {
                    const ctx = SillyTavern.getContext();
                    const r = await fetch('/api/characters/get', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ avatar_url: 'qa-card.png' }) });
                    return (await r.json()).chat;
                });
                expect(saved).toBe(file);
            }
            await page.evaluate(async () => (await import('/script.js')).closeCurrentChat());
        }
    });

    test('Recent chats leaves Home and the draft intact for a missing ' + kind + ' chapter', async ({ page }) => {
        const { files, folder } = await seedChapterPair(page, group);
        const reads = await observeChapterOpens(page);
        const target = path.join(folder, files[1] + '.jsonl');
        await rm(target);
        await page.locator('#send_textarea').evaluate(el => {
            el.value = 'An unfinished note';
            el.dispatchEvent(new Event('input', { bubbles: true }));
        });
        const done = page.waitForResponse(r => r.url().endsWith('/chats/' + (group ? 'group/' : '') + 'get'));
        await openRecent(page, files[1]);
        await done;
        await expect(page.locator('.chlo-transition')).toHaveCount(0, { timeout: 15000 });
        await expect(page.locator('.homeJournal')).toBeVisible();
        await expect(page.locator('#send_textarea')).toHaveValue('An unfinished note');
        expect(reads).toEqual([files[1]]);
        expect(await page.evaluate(() => window.chapterEvents)).toEqual([]);
        await expect(readFile(target)).rejects.toMatchObject({ code: 'ENOENT' });
        await openRecent(page, files[0]);
        await expect(page.locator('#chat > .mes .mes_text').last()).toHaveText('Ending ' + files[0], { timeout: 15000 });
        await expect(page.locator('#send_textarea')).toHaveValue('An unfinished note');
    });
}

test('Recent chats ignores superseded character and group reads even if the server replies late', async ({ page }) => {
    const solo = await seedChapterPair(page, false);
    const team = await seedChapterPair(page, true);
    await observeChapterOpens(page);
    for (const slowGroup of [false, true]) {
        const [slow, fast] = slowGroup ? [team, solo] : [solo, team];
        const file = fast.files[1];
        const result = await page.evaluate(async ({ slowGroup, slow, fast }) => {
            const app = await import('/script.js');
            const groups = await import('/scripts/group-chats.js');
            const id = app.characters.findIndex(c => c.avatar === 'qa-card.png');
            const select = (group, pair) => group
                ? groups.openGroupById(pair.groupId, { chatFile: pair.files[1] })
                : app.selectCharacterById(id, { chatFile: pair.files[1] });
            const original = window.fetch;
            let release, started, signal;
            const held = new Promise(resolve => { release = resolve; });
            const pending = new Promise(resolve => { started = resolve; });
            // Simulate a transport that ignores cancellation after receiving the body.
            window.fetch = async (input, init) => {
                if (input === (slowGroup ? '/api/chats/group/get' : '/api/chats/get')) {
                    signal = init.signal;
                    const response = await original(input, { ...init, signal: undefined });
                    started();
                    await held;
                    return response;
                }
                return original(input, init);
            };
            try {
                const earlier = select(slowGroup, slow);
                await pending;
                const winner = await select(!slowGroup, fast);
                release();
                const stale = await earlier;
                return {
                    winner, stale, cancelled: signal.aborted, file: app.getCurrentChatId(),
                    metadata: app.chat_metadata.chapter, events: window.chapterEvents.splice(0),
                };
            } finally {
                release();
                window.fetch = original;
            }
        }, { slowGroup, slow, fast });
        expect(result).toEqual({
            winner: true, stale: false, cancelled: true, file, metadata: file,
            events: slowGroup ? [['CHAT_CHANGED', file], ['CHAT_LOADED', file]] : [['CHAT_CHANGED', file]],
        });
        await expect(page.locator('#chat > .mes .mes_text').last()).toHaveText('Ending ' + file);
        await page.evaluate(async () => (await import('/script.js')).closeCurrentChat());
    }
});

test('A group library refresh during the file read keeps the requested chapter', async ({ page }) => {
    const { files, groupId } = await seedChapterPair(page, true);
    const reads = await observeChapterOpens(page);
    const result = await page.evaluate(async ({ file, groupId }) => {
        const api = await import('/scripts/group-chats.js');
        const original = window.fetch;
        window.fetch = async (input, init) => {
            const response = await original(input, init);
            if (input === '/api/chats/group/get') await api.getGroups();
            return response;
        };
        try {
            const opened = await api.openGroupById(groupId, { chatFile: file });
            await api.getGroups();
            return { opened, saved: api.groups.find(group => group.id === groupId).chat_id, events: window.chapterEvents };
        } finally {
            window.fetch = original;
        }
    }, { file: files[1], groupId });
    expect(result).toEqual({ opened: true, saved: files[1], events: [['CHAT_CHANGED', files[1]]] });
    expect(reads).toEqual([files[1]]);
    await expect(page.locator('#chat > .mes .mes_text').last()).toHaveText('Ending ' + files[1]);
});

test('Rapid chapter saves keep the newest selection and recover the composer after reload', async ({ page }) => {
    const { files } = await seedChapterPair(page, false);
    await openRecent(page, files[0]);
    const input = page.locator('#send_textarea');
    await expect(input).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.chlo-transition')).toHaveCount(0);
    await input.fill('My unfinished sentence');
    const order = await page.evaluate(async files => {
        const app = await import('/script.js');
        const original = window.fetch;
        let release, writing, switched;
        const held = new Promise(resolve => { release = resolve; });
        const saving = new Promise(resolve => { writing = resolve; });
        const loaded = new Promise(resolve => { switched = resolve; });
        const writes = [];
        window.fetch = async (input, init) => {
            if (input === '/api/chats/get' && JSON.parse(init.body).file_name === files[1]) {
                // A background library refresh is not a request to change chapters.
                await app.getCharacters();
            }
            if (input === '/api/characters/merge-attributes') {
                const { chat } = JSON.parse(init.body);
                if (chat === files[1]) { writing(true); await held; }
                writes.push(chat);
            }
            return original(input, init);
        };
        try {
            const older = app.openCharacterChat(files[1]);
            if (!await Promise.race([saving, older])) throw Error('Refresh cancelled the chapter switch');
            app.eventSource.once(app.event_types.CHAT_LOADED, switched);
            const newer = app.openCharacterChat(files[0]);
            await loaded;
            release();
            await Promise.all([older, newer]);
            const { power_user } = await import('/scripts/power-user.js');
            power_user.auto_load_chat = true;
            await app.saveSettings();
            return writes;
        } finally {
            release();
            window.fetch = original;
        }
    }, files);
    expect(order).toEqual([files[1], files[0]]);
    await page.reload();
    await waitReady(page);
    await expect(page.locator('#chat > .mes .mes_text').last()).toHaveText('Ending ' + files[0]);
    await expect(input).toHaveValue('My unfinished sentence');
});

test('Journal opens a selected saved conversation, follows renames and keeps pinning available', async ({ page }) => {
    test.setTimeout(60_000);
    const home = page.locator('#chat > .welcomePanel');
    const folder = path.join(dataRoot, 'default-user/chats/qa-card');
    const file = 'A foggy evening';
    const renamed = 'After the rain';
    await mkdir(folder, { recursive: true });
    const data = [
        { chat_metadata: {}, user_name: 'User', character_name: 'Seraphina' },
        { name: 'Seraphina', is_user: false, mes: 'I left the lantern on.', send_date: '2026-01-01T10:00:00Z' },
    ];
    await writeFile(path.join(folder, file + '.jsonl'), data.map(row => JSON.stringify(row)).join('\n'));
    await page.evaluate(async () => (await import('/scripts/welcome-screen.js')).openWelcomeScreen({ force: true }));
    const row = home.locator('.recentChat').filter({ hasText: file });
    await row.locator('.homeChatOptions').click();
    await row.locator('.pinChat').click();
    await expect(row.locator('.pinChat')).toHaveAttribute('aria-pressed', 'true');
    const card = home.locator('.homeCard').filter({ has: page.locator('img[src*="qa-card"]') });
    await card.locator('.homeEdit').click();
    const choice = home.getByLabel('Open conversation');
    await choice.selectOption({ label: file });
    // A pale accent can match the lettering. The fill must still include the panel tint.
    const textColor = await home.evaluate(el => getComputedStyle(el).color);
    await page.evaluate(color => document.documentElement.style.setProperty('--customThemeColor', color), textColor);
    const save = home.locator('.homeSave');
    await expect(save).toHaveCSS('color', textColor);
    await expect(save).not.toHaveCSS('background-color', textColor);
    await save.click();
    await page.evaluate(async ({ file, renamed }) => {
        const app = await import('/script.js');
        const id = app.characters.findIndex(c => c.avatar === 'qa-card.png');
        await app.renameGroupOrCharacterChat({ characterId: String(id), oldFileName: file, newFileName: renamed, loader: false });
        await (await import('/scripts/welcome-screen.js')).openWelcomeScreen({ force: true });
    }, { file, renamed });
    await expect(home.locator('.chatName').filter({ hasText: renamed })).toBeVisible();
    const reads = await observeChapterOpens(page);
    const lists = [];
    page.on('request', request => {
        if (request.url().endsWith('/api/characters/chats')) {
            lists.push({ afterRead: reads.length, simple: request.postDataJSON().simple });
        }
    });
    await card.locator('.homeOpen').click();
    await expect(home).toHaveCount(0);
    await expect(page.locator('#chat .mes_text').last()).toHaveText('I left the lantern on.');
    await expect(page.locator('.chlo-transition')).toHaveCount(0);
    expect(reads).toEqual([renamed]);
    // The toolbar still requests chapter names once the transcript is active.
    // The portrait must never fetch chat previews before opening its assignment.
    expect(lists).toEqual([{ afterRead: 1, simple: true }]);
    await page.evaluate(async () => (await import('/script.js')).closeCurrentChat());
    await rm(path.join(folder, renamed + '.jsonl'));
    await card.locator('.homeOpen').click();
    await expect(choice).toBeVisible();
    await expect(home).toBeVisible();
    expect(reads).toEqual([renamed, renamed]);
});

test('Home migrates the second bedroom and retains the saved Journal card', async ({ page }) => {
    const home = page.locator('#chat > .welcomePanel');
    await page.evaluate(async () => {
        const { accountStorage } = await import('/scripts/util/AccountStorage.js');
        accountStorage.setItem('ChloLirium_Home', JSON.stringify({
            scene: 'Moonlit-Tower-Quartz', layout: 'gallery', paused: true,
            cards: [{ avatar: 'qa-card.png', quote: 'A new day', positions: { journal: { width: 231 }, gallery: { width: 308 } } }],
        }));
        await (await import('/scripts/welcome-screen.js')).openWelcomeScreen({ force: true });
    });
    const scene = home.locator('.homeScene span');
    await expect(scene).toHaveText('The Writer’s Attic');
    await expect(home.locator('.homeArt img')).toHaveAttribute('src', /Writers-Attic-Champagne\.webp$/);
    await expect(home.locator('.homeJournal')).toBeVisible();
    await expect(home.locator('.homeCard')).toHaveCSS('width', '231px');
    await expect(home.locator('.homeQuote')).toContainText('A new day');
    await expect(home.locator('.homeRoute button')).toHaveCount(6);
    await home.locator('.homePrev').click();
    await expect(scene).toHaveText('Willow Promenade');
    await home.locator('.homeNext').click();
    await expect(scene).toHaveText('The Writer’s Attic');
    await home.locator('.homeBrand').click();
    await home.locator('.homeIndex').click();
    await expect(home.locator('.homeOption')).toHaveCount(22);
    await expect(home.getByText('Home by Moonlight')).toHaveCount(0);
});

async function drag(target, dx, dy) {
    const { mouse } = target.page();
    const box = await target.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x + dx, y + dy, { steps: 6 });
    await mouse.up();
}

async function expectBox(widget, expected) {
    const actual = await widget.boundingBox();
    for (const [key, value] of Object.entries(expected)) expect(actual[key], key).toBeCloseTo(value, 0);
}

test('The Recent chats button and its panel keep independent positions across reload and reset', async ({ page }) => {
    test.setTimeout(60_000);
    const home = page.locator('#chat > .welcomePanel');
    const panel = home.locator('.homeJournal');
    const book = home.locator('.showRecentChats');
    const hide = panel.locator('.hideRecentChats');
    await page.evaluate(() => document.fonts.ready);
    const original = await panel.boundingBox();
    await hide.click();
    const start = await book.boundingBox();
    await drag(book, 360, -80);
    await expect(panel).toBeHidden();
    await expectBox(book, { x: start.x + 360, y: start.y - 80 });
    await book.press('ArrowUp');
    const drop = { ...start, x: start.x + 360, y: start.y - 90 };
    await expectBox(book, drop);
    await book.click();
    await expectBox(panel, original);
    await drag(panel.locator('.recentChatsTitle'), 120, -40);
    await drag(panel.locator('.homeResize'), 40, 65);
    const moved = { x: original.x + 120, y: original.y - 40, width: original.width + 40, height: original.height + 65 };
    await expectBox(panel, moved);
    await hide.click();
    await expectBox(book, drop);

    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    await page.reload();
    await waitReady(page);
    await expectBox(book, drop);
    const stage = await home.locator('.homeStage').boundingBox();
    await drag(book, stage.width, stage.height);
    await expectBox(book, { x: stage.x + stage.width - drop.width, y: stage.y + stage.height - drop.height });
    await book.press('Enter');
    await expectBox(panel, moved);
    await hide.click();
    await home.locator('.homeBrand').click();
    await home.locator('.homeReset').click();
    await expectBox(book, start);
    await book.click();
    await expectBox(panel, original);
});

test('Recent chats and portraits move, resize and reset their own sizes independently', async ({ page }) => {
    test.setTimeout(60_000);
    const home = page.locator('#chat > .welcomePanel');
    const card = home.locator('.homeCard').first();
    const recent = home.locator('.homeJournal');
    await home.locator('.homePause').click();
    await page.evaluate(() => document.fonts.ready);
    const originalList = await recent.boundingBox();
    const originalCard = await card.boundingBox();
    await drag(recent.locator('.recentChatsTitle'), 84, -36);
    await drag(card.locator('.homeOpen'), -326, -43);
    await expectBox(recent, { x: originalList.x + 84, y: originalList.y - 36 });
    await expectBox(card, { x: originalCard.x - 326, y: originalCard.y - 43 });
    const movedList = await recent.boundingBox();
    const movedCard = await card.boundingBox();
    await drag(recent.locator('.homeResize'), 92, 63);
    await drag(card.locator('.homeResize'), -145, 172);
    const largeList = { ...movedList, width: movedList.width + 92, height: movedList.height + 63 };
    const largeCard = { ...movedCard, x: movedCard.x - 145, width: movedCard.width + 145, height: movedCard.height + 172 };
    await expectBox(recent, largeList);
    await expectBox(card, largeCard);
    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    await page.reload();
    await waitReady(page);
    await expect(card).toBeVisible();
    await expectBox(card, largeCard);
    await expectBox(recent, largeList);
    await card.locator('.homeResize').dblclick();
    await expectBox(card, movedCard);
    await expectBox(recent, largeList);
    await recent.locator('.homeResize').dblclick();
    await expectBox(recent, movedList);
    await expectBox(card, movedCard);
    await recent.locator('.homeResize').press('ArrowRight');
    await expectBox(recent, { width: movedList.width + 10 });
    await expect(home.locator('.homeScene span')).toHaveText('The Writer’s Attic');
    await recent.locator('.homeResize').press('Enter');
    await expectBox(recent, movedList);
});

test('Journal keeps both manager portraits operable and Hotswap scroll intact when the bars retract independently', async ({ page }) => {
    test.setTimeout(60_000);
    const top = page.locator('#rn-toggle-top');
    const left = page.locator('#rn-collapse');
    const managers = page.locator('.rn-manager-duplicate');
    const favorites = page.locator('#rn-hotswap-section');
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(async () => {
        const { characters } = await import('/script.js');
        for (const card of characters) card.fav = true;
        await (await import('/scripts/RossAscends-mods.js')).favsToHotswap();
    });
    await expect(favorites.locator('.rn-hotswap-item').nth(1)).toBeVisible();
    // Constrain the list just enough for the two fixture characters to overflow.
    const scroll = await favorites.evaluate(list => {
        list.style.maxHeight = '51px';
        list.scrollTop = list.scrollHeight;
        return list.scrollTop;
    });
    expect(scroll).toBeGreaterThan(0);
    // Moving through the hover strips also drives the Journal's parallax.
    await page.locator('.homePause').click();
    await expect(page.locator('.homePause')).toHaveAccessibleName('Resume motion');
    const wallpaper = await page.locator('.homeArt').boundingBox();
    await left.click();
    await expect(left).toHaveAttribute('aria-expanded', 'false');
    await expect(top).toHaveAttribute('aria-expanded', 'true');
    await expect(favorites).not.toBeInViewport();
    await top.click();
    await expect(page.locator('#rn-top-bar')).toBeHidden();
    await expect(page.locator('#persona-management-button > .drawer-toggle')).toBeHidden();
    await expect(managers).toHaveCount(2);
    await expect.poll(async () => (await managers.first().boundingBox()).y).toBeGreaterThan(550);
    await page.mouse.move(620, 340);
    await expect(left).toHaveCSS('opacity', '0');
    await expect(top).toHaveCSS('opacity', '0');
    const last = await managers.last().boundingBox();
    expect(720 - last.y - last.height).toBeCloseTo(6, 0);
    await page.mouse.move(300, 12);
    await expect(top).toHaveCSS('opacity', '1');
    const fixed = await top.boundingBox();
    await page.mouse.move(1200, 6);
    expect(await top.boundingBox()).toEqual(fixed);
    await page.mouse.move(28, 125);
    await expect(top).toHaveCSS('opacity', '0');
    await expect(left).toHaveCSS('opacity', '1');
    const arrow = await left.boundingBox();
    expect(arrow.y + arrow.height).toBeLessThan((await managers.first().boundingBox()).y);
    await page.mouse.move(12, 550);
    expect(await left.boundingBox()).toEqual(arrow);
    for (const [key, id] of [['personas', '#PersonaManagement'], ['characters', '#right-nav-panel']]) {
        const button = page.locator('[data-rn-manager-duplicate="' + key + '"]');
        await expect(button).toBeInViewport({ ratio: 1 });
        await button.click();
        await expect(page.locator(id)).toHaveClass(/openDrawer/);
        await button.click();
        await expect(page.locator(id)).not.toHaveClass(/openDrawer/);
    }
    await left.click();
    await expect(favorites).toBeInViewport({ ratio: .95 });
    await expect(favorites).toHaveJSProperty('scrollTop', scroll);
    await expect(top).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#rn-top-bar')).toBeHidden();
    expect(await page.locator('.homeArt').boundingBox()).toEqual(wallpaper);
    await favorites.locator('.rn-hotswap-item').nth(1).click();
    await expect(page.locator('#chat > .mes').first()).toBeVisible();
    await expect(page.locator('.chlo-transition')).toHaveCount(0);
    await expect(top).toHaveAttribute('aria-expanded', 'false');
    await top.press('Enter');
    await expect(page.locator('#rn-home')).toBeVisible();
    await expect(left).toHaveAttribute('aria-expanded', 'true');
});

for (const compact of [false, true]) {
    test(`opening covers every frame on ${compact ? 'compact with reduced motion' : 'desktop'}`, async ({ page }) => {
        test.setTimeout(75_000);
        if (compact) {
            await page.setViewportSize({ width: 390, height: 844 });
            await page.emulateMedia({ reducedMotion: 'reduce' });
        }
        await page.addInitScript(() => {
            const audit = window.openingAudit = { samples: 0, gap: null, artAtReveal: null };
            function sample() {
                const loader = document.getElementById('preloader');
                if (loader) {
                    const { x, y, width, height } = loader.getBoundingClientRect();
                    audit.samples++;
                    if (x > 1 || y > 1 || x + width < innerWidth - 1 || y + height < innerHeight - 1) {
                        audit.gap ??= { x, y, width, height, position: document.body.style.position };
                    }
                } else if (audit.samples) {
                    audit.artAtReveal = !!document.querySelector('.homeArt img')?.naturalWidth;
                    return;
                }
                requestAnimationFrame(sample);
            }
            requestAnimationFrame(sample);
        });
        await page.reload();
        await waitReady(page);
        await page.waitForFunction(() => window.openingAudit.artAtReveal !== null);
        const audit = await page.evaluate(() => window.openingAudit);
        expect(audit.samples).toBeGreaterThan(0);
        expect(audit.gap).toBeNull();
        expect(audit.artAtReveal).toBe(true);

        // Hold the read open through a resize, even when fades are disabled.
        let release;
        const held = new Promise(resolve => { release = resolve; });
        await page.route('**/api/chats/get', async route => {
            await held;
            await route.continue();
        });
        const cover = page.locator('.chlo-transition');
        try {
            await page.locator('.homeOpen').first().evaluate(button => button.click());
            await expect(cover).toHaveCSS('opacity', '1');
            const sizes = compact ? [[390, 844], [844, 390], [390, 410], [390, 844]] : [[1440, 900]];
            for (const [width, height] of sizes) {
                await page.setViewportSize({ width, height });
                await expect.poll(() => cover.boundingBox()).toEqual({ x: 0, y: 0, width, height });
                await expect.poll(async () => {
                    const image = await cover.locator('img').boundingBox();
                    return image && image.x <= 0 && image.y <= 0 && image.x + image.width >= width && image.y + image.height >= height;
                }).toBe(true);
            }
        } finally {
            release();
        }
        await expect(page.locator('#chat > .mes').first()).toBeVisible();
        await expect(cover).toHaveCount(0);
        await expect(page.locator('#send_textarea')).toBeVisible();
    });
}

test('first opening hands focus to setup and can finish without a covering layer', async ({ page }) => {
    await page.route('**/api/settings/get', async route => {
        const response = await route.fetch();
        const json = await response.json();
        json.settings = JSON.stringify({ ...JSON.parse(json.settings), firstRun: true });
        await route.fulfill({ response, json });
    });
    await page.reload();
    const setup = page.locator('dialog[open]').filter({ has: page.locator('.onboarding') });
    await expect(setup).toBeVisible({ timeout: 30000 });
    await expect(page.locator('#preloader')).toHaveCount(0);
    await expect.poll(() => setup.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await setup.locator('.popup-button-ok').click();
    await expect(setup).toHaveCount(0);
    await expect(page.locator('.homeArt img').first()).toBeVisible();
});

test('Journal covers slow chat loads and returns to fully rendered artwork without flashing the composer', async ({ page }) => {
    test.setTimeout(60_000);
    const form = page.locator('#form_sheld');
    const portrait = page.locator('.homeOpen').first();
    const cover = page.locator('.chlo-transition');
    await expect(form).toBeHidden();
    await showMessageBar(page);
    const draft = page.locator('#send_textarea');
    await draft.fill('Still here');
    await page.locator('.homeBrand').click();
    await page.locator('.homeComposer').click();
    await expect(form).toBeHidden();
    await expect(draft).toHaveValue('Still here');
    await draft.evaluate(field => { field.value = ''; });
    await page.locator('#rn-collapse').click();
    await page.route('**/api/chats/get', async route => {
        await delay(350);
        await route.continue();
    });
    await page.evaluate(() => {
        window.gaps = [];
        function sample() {
            const art = document.querySelector('.homeArt img:last-child');
            const screen = document.querySelector('.chlo-transition');
            if (!document.querySelector('#chat > .mes') && !art?.naturalWidth
                && (!screen || getComputedStyle(screen).opacity !== '1')) window.gaps.push(performance.now());
            window.sampling = requestAnimationFrame(sample);
        }
        sample();
    });
    await portrait.click();
    await expect(cover).toHaveCSS('opacity', '1');
    await expect(page.locator('#chat > .mes').first()).toBeVisible();
    await expect(cover).toHaveCount(0);
    await expect(form).toBeVisible();
    await draft.fill('Do not leave while typing');
    await draft.press('Escape');
    await expect(draft).toHaveValue('Do not leave while typing');
    await draft.fill('');
    await page.locator('#rn-home').click();
    await expect(portrait).toBeVisible();
    await expect(cover).toHaveCount(0);
    await expect(form).toBeHidden();
    await expect(page.locator('#rn-collapse')).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => {
        cancelAnimationFrame(window.sampling);
        return window.gaps;
    })).toEqual([]);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await portrait.click();
    await expect(page.locator('#chat > .mes').first()).toBeVisible();
    await expect(cover).toHaveCount(0);
    await draft.press('Escape');
    await expect(portrait).toBeVisible();
    await expect(cover).toHaveCount(0);
});

for (const compact of [false, true]) {
    test('Journal keeps the painting and camera aligned both ways on ' + (compact ? 'compact' : 'desktop'), async ({ page }) => {
        test.setTimeout(110_000);
        if (compact) await page.setViewportSize({ width: 390, height: 844 });
        await page.locator('.homeRoute button').nth(3).click();
        await expect(page.locator('.homeArt img:only-child')).toHaveAttribute('src', /Beyond-the-Gates/);
        const combinations = compact ? [null] : [null, '#rn-collapse', '#rn-toggle-top', '#rn-collapse'];
        for (const toggle of combinations) {
            if (toggle) {
                await page.mouse.move(14, 14);
                await page.locator(toggle).click();
            }
            await page.evaluate(() => {
                document.querySelector('.welcomePanel').dispatchEvent(new PointerEvent('pointermove', {
                    pointerType: 'mouse', clientX: 24, clientY: 32,
                }));
            });
            await page.waitForFunction(() => document.querySelector('.homeVista').getBoundingClientRect().x > -5);
            const result = await page.evaluate(async () => {
                const app = await import('/script.js');
                const home = () => document.querySelector('#chat .homeArt img:last-child');
                const rect = img => {
                    const { x, y, width, height } = img.getBoundingClientRect();
                    return [x, y, width, height];
                };
                const expected = rect(home());
                const src = home().src;
                const errors = new Set();
                const samples = [];
                const check = (img, where) => {
                    if (!img?.naturalWidth || img.src !== src) return errors.add('wrong or missing ' + where);
                    const box = rect(img);
                    if (box.some((value, i) => Math.abs(value - expected[i]) > .5)) errors.add('misaligned ' + where);
                    if (box[0] > 0 || box[1] > 0 || box[0] + box[2] < innerWidth || box[1] + box[3] < innerHeight) errors.add('uncovered edge');
                    if (getComputedStyle(img).objectFit !== 'cover') errors.add('incorrect crop');
                };
                for (const back of [false, true]) {
                    let opaque = 0;
                    let done = false;
                    const action = back ? app.closeCurrentChat() : app.selectCharacterById(app.characters.findIndex(c => c.avatar === 'qa-card.png'));
                    action.then(() => { done = true; });
                    do {
                        await new Promise(resolve => requestAnimationFrame(resolve));
                        const cover = document.querySelector('.chlo-transition');
                        if (cover) {
                            if (Number(getComputedStyle(cover).opacity) === 1) opaque++;
                            check(cover.querySelector('img'), 'cover');
                        }
                        if (home()) check(home(), 'Home');
                        if (!home() && !document.querySelector('#chat > .mes') && (!cover || getComputedStyle(cover).opacity !== '1')) {
                            errors.add('visible gap');
                        }
                    } while (!done);
                    samples.push(opaque);
                }
                check(home(), 'return');
                return { errors: [...errors], samples };
            });
            expect(result.errors).toEqual([]);
            for (const count of result.samples) expect(count).toBeGreaterThan(0);
            await expect(page.locator('.chlo-transition')).toHaveCount(0);
            await expect(page.locator('.homeScene span')).toHaveText('Beyond the Gates');
        }
    });
}

test('Journal keeps an opaque scene under fast successive steps and drops superseded destinations', async ({ page }) => {
    const home = page.locator('#chat > .welcomePanel');
    const scene = home.locator('.homeScene span');
    const art = home.locator('.homeArt');
    const next = home.locator('.homeNext');
    // Keep the first transition in flight while the remaining scenes decode.
    await art.evaluate(node => {
        const observer = new MutationObserver(() => {
            if (node.childElementCount > 2) window.extraLayers = true;
            if (node.childElementCount !== 2 || window.firstBlend) return;
            window.firstBlend = node.getAnimations({ subtree: true });
            for (const animation of window.firstBlend) animation.playbackRate = .01;
        });
        observer.observe(node, { childList: true });
    });
    await next.click();
    await expect(scene).toHaveText('Autumn Treetops');
    await expect(art.locator('img')).toHaveCount(2);
    await next.click();
    await next.click();
    await page.evaluate(async () => {
        const image = new Image();
        image.src = '/scripts/chlolirium/home/art/Lantern-Bridge.webp';
        await image.decode();
        for (const animation of window.firstBlend) animation.finish();
    });
    await expect(scene).toHaveText('Lantern Bridge');
    await expect(art.locator('img')).toHaveCount(1);
    expect(await page.evaluate(() => !!window.extraLayers)).toBe(false);
});

test('Hush aligns both speakers’ cards and content at desktop and phone widths', async ({ page }) => {
    await seedConversation(page, true);
    const drawer = await openAppearance(page);
    await drawer.getByRole('combobox', { name: 'Chat style', exact: true }).selectOption('Hush');
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    await expect(drawer).toBeHidden();

    for (const viewport of [{ width: 1920, height: 950 }, { width: 390, height: 844 }]) {
        await page.setViewportSize(viewport);
        await expect.poll(() => page.locator('#chat > .mes').evaluateAll(turns => {
            const edges = turn => {
                const { left, right } = turn.getBoundingClientRect();
                const starts = ['.avatar', '.name_text', '.mes_text'].map(selector => turn.querySelector(selector).getBoundingClientRect().left);
                return [left, right, ...starts];
            };
            const persona = edges(turns.at(-2));
            const character = edges(turns.at(-1));
            return Math.max(...persona.map((x, i) => Math.abs(x - character[i])));
        })).toBeLessThan(1);
    }
});

test('Shared glass and avatar decorations follow both speakers across style changes and reload', async ({ page }) => {
    test.slow();
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const turn = page.locator('#chat > .mes').last();
    const persona = page.locator('#chat > .mes[is_user="true"]').last();
    const dialog = page.getByRole('dialog', { name: 'Avatar decorations' });
    const btn = name => dialog.getByRole('button', { name, exact: true });
    await style.selectOption('Hush');
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expandAppearance(drawer, 'Glass');
    await drawer.locator('#atelier-tint').fill('#201e1e');
    await drawer.locator('#atelier-opacity').fill('68');
    await drawer.locator('#atelier-blur').fill('3');
    await expandAppearance(drawer, 'Background');
    await expect(turn).toHaveCSS('background-color', /(?:rgba\(32, 30, 30, 0.68\)|color\(srgb 0.12549 0.117647 0.117647 \/ 0.68\))/);
    await expect(turn).toHaveCSS('backdrop-filter', 'blur(3px)');
    await expect(drawer.getByRole('slider', { name: 'Dim scenery' })).toHaveValue('21');
    await expandAppearance(drawer, 'Artwork');
    await drawer.getByRole('button', { name: 'Avatar decorations' }).click();
    for (const motif of ['Moonlight', 'Rose garden', 'Butterfly', 'Wisteria', 'Golden thread', 'Black feathers', 'Stardust', 'Frost']) {
        await btn(motif).click();
        await expect(dialog.locator('.chlo-frame-preview .chlo-frame')).toHaveAttribute('data-design', motif);
    }
    await btn('On hover').click();
    const scale = dialog.getByRole('slider', { name: 'Frame size' });
    const originalScale = Number(await scale.inputValue());
    await scale.press('ArrowRight');
    await expect(scale).toHaveValue(String(originalScale + 1));
    await scale.press('ArrowLeft');
    await expect(scale).toHaveValue(String(originalScale));
    await expect(btn('Save')).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await btn('Apply to both').click();
    await btn('Persona').click();
    await btn('Still').click();
    await btn('Save').click();
    await expect(turn.locator('.chlo-frame')).toHaveAttribute('data-design', 'Frost');
    await expect(turn.locator('.chlo-frame .halo')).toHaveCSS('animation-play-state', 'paused');
    await expect(persona.locator('.chlo-frame .halo')).toHaveCSS('animation-name', 'none');
    await expect(drawer).toBeVisible();
    for (const name of ['Whisper', 'Veil', 'Tide', 'Bubbles']) {
        await style.selectOption(name);
        await expect(turn.locator('.chlo-frame')).toHaveCount(1);
    }
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    await expect(drawer).toBeHidden();
    const avatar = turn.locator('.avatar');
    await avatar.hover();
    const halo = turn.locator('.chlo-frame .halo');
    await expect(halo).toHaveCSS('animation-play-state', 'running');
    await expect.poll(() => halo.evaluate(el => el.getAnimations().some(animation => animation.playState === 'running'))).toBe(true);
    await page.mouse.move(1, 1);
    await expect(turn.locator('.chlo-frame .halo')).toHaveCSS('animation-play-state', 'paused');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(turn.locator('.chlo-frame .halo')).toHaveCSS('animation-name', 'none');
    const saved = await saveAppearance(page);
    expect(saved.chat_appearance.decorations.character.design).toBe('Frost');
    await page.reload();
    await waitReady(page);
    await seedConversation(page);
    await expect(turn.locator('.chlo-frame')).toHaveAttribute('data-design', 'Frost');
    await expect(persona.locator('.chlo-frame')).toHaveAttribute('data-play', 'still');
    await expect(turn.locator('.mes_text')).toHaveCSS('backdrop-filter', 'blur(3px)');

    // Scroll a long reply out of view. The frame host stays put while its
    // animation releases the SVG, then mounts exactly once on return.
    await turn.locator('.mes_text').evaluate(node => node.append(' A line of story.'.repeat(600)));
    const chat = page.locator('#chat');
    await chat.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect(halo).toHaveCount(0);
    await expect(turn.locator('.chlo-frame')).toHaveCount(1);
    await avatar.scrollIntoViewIfNeeded();
    await expect(halo).toHaveCount(1);
});

test('Veil and Whisper banners fade into the card on both speakers', async ({ page }) => {
    await seedConversation(page);
    // White artwork on black glass exposes a seam even where a dark photo hides it.
    await page.addStyleTag({ content: `
        body[data-chat-surface]:is(.veilstyle, .whisperstyle) #chat > .mes[is_user] {
            --customWhisperAvatarWidth: 50%;
            background: black !important;
        }
        #chat > .mes[is_user] > * { visibility: hidden; }
        #chat > .mes[is_user]::before { background-image: linear-gradient(white, white) !important; }
    ` });
    for (const style of ['Veil', 'Whisper']) {
        const drawer = await openAppearance(page);
        await drawer.getByRole('combobox', { name: 'Chat style', exact: true }).selectOption(style);
        await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
        await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
        await expect(drawer).toBeHidden();
        for (const user of [false, true]) {
            const turn = page.locator(`#chat > .mes[is_user="${user}"]`).last();
            const [width, height] = await turn.evaluate(node => {
                const art = getComputedStyle(node, '::before');
                return [Math.round(parseFloat(art.width)), Math.round(parseFloat(art.height))];
            });
            const png = await turn.screenshot();
            const [solid, side, bottom] = await page.evaluate(async ({ png, width, height, onLeft }) => {
                const image = await createImageBitmap(new Blob([png], { type: 'image/png' }));
                const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
                ctx.drawImage(image, 0, 0);
                const sample = (inset, y) => ctx.getImageData(onLeft ? inset : image.width - 1 - inset, y, 1, 1).data[0];
                return [sample(24, 20), sample(width - 3, 20), sample(24, height - 3)];
            }, { png: new Uint8Array(png), width, height, onLeft: style === 'Veil' && user });
            expect(solid).toBeGreaterThan(100);
            expect(side).toBeLessThan(5);
            expect(bottom).toBeLessThan(5);
        }
    }
});

test('Echo paints both portraits independently of the card text at desktop and phone widths', async ({ page }) => {
    const last = await seedConversation(page);
    const drawer = await openAppearance(page);
    await drawer.getByRole('group', { name: 'Chat surface' }).getByRole('button', { name: 'Cards' }).click();
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();

    // A settled screenshot misses the temporary blank tile during an image repaint.
    // Check where Chromium actually draws each portrait, independent of GPU speed.
    const session = await page.context().newCDPSession(page);
    let painted = new Map();
    session.on('LayerTree.layerTreeDidChange', ({ layers = [] }) => {
        painted = new Map(layers.filter(layer => layer.drawsContent).map(layer => [layer.backendNodeId, layer.width]));
    });
    await session.send('LayerTree.enable');
    const { root } = await session.send('DOM.getDocument');
    for (const [width, height] of [[1920, 952], [400, 865]]) {
        await page.setViewportSize({ width, height });
        for (const id of [last - 1, last]) {
            const selector = `#chat .mes[mesid="${id}"] .mes_text`;
            const text = page.locator(selector);
            await text.scrollIntoViewIfNeeded();
            const widthPx = await text.evaluate(el => parseFloat(getComputedStyle(el, '::before').width));
            const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector });
            const { node } = await session.send('DOM.describeNode', { nodeId });
            const portrait = node.pseudoElements.find(element => element.pseudoType === 'before');
            await expect.poll(() => painted.get(portrait.backendNodeId)).toBe(widthPx);
            expect(painted.get(node.backendNodeId)).toBeGreaterThan(widthPx);
        }
    }
    await session.detach();
});

test('Chat artwork has no inline edit buttons on desktop or phone', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await expandAppearance(drawer, 'Artwork');
    for (const [width, height] of [[1440, 900], [390, 844]]) {
        await page.setViewportSize({ width, height });
        for (const style of ['Echo', 'Whisper', 'Ripple', 'Veil']) {
            await drawer.locator('#chat_display').selectOption(style);
            const name = ['Echo', 'Ripple'].includes(style) ? 'Portraits' : 'Banners';
            await expect(drawer.getByRole('button', { name, exact: true })).toBeVisible();
            await expect(page.locator('#chat .chlo-art-adjust')).toHaveCount(0);
            await expect(page.locator('#chat > .mes').last().locator('.chlo-artwork')).toHaveCount(style === 'Ripple' ? 1 : 0);
        }
    }
});

test('Echo and Ripple keep the preview fade on both portrait edges after flipping and saving', async ({ page }) => {
    await seedConversation(page);
    const mask = art => art.evaluate(node => getComputedStyle(node, '::before').maskImage);
    const corners = (art, pseudo = '::before') => art.evaluate((node, pseudo) => {
        const css = getComputedStyle(node, pseudo);
        return [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomRightRadius, css.borderBottomLeftRadius];
    }, pseudo);
    const editor = page.getByRole('dialog', { name: 'Portraits' });
    const preview = editor.locator('.chlo-art-crop');
    for (const [style, speaker, selector] of [['Echo', 'character', '.mes_text'], ['Ripple', 'persona', '.chlo-artwork']]) {
        if (style === 'Ripple') await page.setViewportSize({ width: 390, height: 844 });
        const drawer = await openAppearance(page);
        await drawer.getByRole('combobox', { name: 'Chat style', exact: true }).selectOption(style);
        await expandAppearance(drawer, 'Artwork');
        const turn = page.locator(`#chat > .mes[is_user="${speaker === 'persona'}"]`).last();
        const portrait = turn.locator(selector);
        // A square portrait ends before the bottom of the editor grid.
        await turn.evaluate(node => node.style.setProperty('--mes-art-ratio', '1'));
        await drawer.getByRole('button', { name: 'Portraits', exact: true }).click();
        await expect(editor.getByRole('button', { name: 'Save' })).toHaveCSS('color', await editor.evaluate(el => getComputedStyle(el).color));
        if (speaker === 'persona') await editor.getByRole('button', { name: 'Persona', exact: true }).click();
        const outer = style === 'Echo' ? ['0px', '10px', '10px', '0px'] : ['16px', '0px', '0px', '16px'];
        expect(await corners(portrait)).toEqual(outer);
        expect(await corners(preview, null)).toEqual(outer);
        const original = await mask(portrait);
        expect(original.match(/linear-gradient/g)).toHaveLength(2);
        expect(await mask(preview)).toBe(original);
        expect(await preview.evaluate(node => {
            const image = getComputedStyle(node, '::before');
            return image.height === image.width;
        })).toBe(true);
        await editor.getByRole('slider', { name: 'Edge fade' }).press('ArrowRight');
        const adjusted = await mask(preview);
        expect(adjusted).not.toBe(original);
        await editor.getByRole('button', { name: 'Flip image' }).click();
        const flipped = await mask(preview);
        expect(flipped).not.toBe(adjusted);
        expect(await corners(preview, null)).toEqual(outer);
        await editor.getByRole('button', { name: 'Save' }).click();
        await expect.poll(() => mask(portrait)).toBe(flipped);
        // The image flips in chat, so its physical radii swap before the transform.
        expect(await corners(portrait)).toEqual([outer[1], outer[0], outer[3], outer[2]]);
        await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    }
});

test('The settings artwork editor keeps banners independent and portraits confined to the active turn', async ({ page }) => {
    test.slow();
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const turn = page.locator('#chat > .mes').last();
    const persona = page.locator('#chat > .mes[is_user="true"]').last();
    await style.selectOption('Veil');
    await expandAppearance(drawer, 'Artwork');
    const banners = drawer.getByRole('button', { name: 'Banners', exact: true });
    const banner = el => el.evaluate(node => getComputedStyle(node, '::before').backgroundImage);
    const before = await banner(persona);
    await banners.click();
    const editor = page.getByRole('dialog', { name: 'Banners' });
    await editor.getByRole('button', { name: 'Roses' }).click();
    await editor.getByRole('slider', { name: 'Zoom' }).press('End');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => banner(turn)).toContain('roses.webp');
    expect(await banner(persona)).toBe(before);
    await expect(turn.locator('.avatar img')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await banners.click();
    await expect(editor.getByRole('slider', { name: 'Zoom' })).toHaveValue('300');
    await editor.getByRole('button', { name: 'Reset' }).click();
    await editor.getByRole('button', { name: 'Cancel' }).click();
    expect(await banner(turn)).toContain('roses.webp');
    await style.selectOption('Ripple');
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    await expect(turn.locator('.avatar')).toBeHidden();
    await expect(turn.locator('.chlo-artwork')).toHaveCount(1);
    expect(await turn.evaluate(node => getComputedStyle(node.querySelector('.chlo-artwork'), '::before').position)).toBe('sticky');
    await turn.locator('.mes_text').evaluate(node => node.append(' A line of story.'.repeat(350)));
    const bounds = await turn.evaluate(node => {
        const chat = document.getElementById('chat');
        chat.scrollTop += node.getBoundingClientRect().top - chat.getBoundingClientRect().top + 200;
        const art = node.querySelector('.chlo-artwork').getBoundingClientRect();
        return { width: art.width, below: art.bottom - node.getBoundingClientRect().bottom, scroll: chat.scrollWidth - chat.clientWidth };
    });
    expect(bounds.width).toBeGreaterThan(40);
    expect(bounds.below).toBeLessThanOrEqual(1);
    expect(bounds.scroll).toBeLessThanOrEqual(1);
});

test('clean profile starts with Atelier glass and Echo reveals its original portrait during streaming', async ({ page }) => {
    test.slow();
    const defaults = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    defaults.firstRun = false;
    await writeFile(path.join(dataRoot, 'default-user/settings.json'), JSON.stringify(defaults));
    await page.reload();
    await waitReady(page);
    await seedConversation(page);
    await expect(page.locator('body')).toHaveClass(/echostyle/);
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'cards');
    const text = page.locator('#chat > .mes').last().locator('.mes_text');
    await expect(text).toHaveCSS('background-color', 'rgba(32, 30, 30, 0.68)');
    await expect(text).toHaveCSS('backdrop-filter', 'blur(3px)');
    await expect(page.locator('#bg1')).toHaveCSS('filter', /brightness\(0.79\)/);
    const sizes = await text.evaluate(async node => {
        const sample = () => {
            const css = getComputedStyle(node, '::before');
            return { height: parseFloat(css.height), position: css.backgroundPosition, width: css.width };
        };
        node.innerText = 'Good morning.';
        const short = sample();
        for (let i = 0; i < 10; i++) {
            node.append(' Clouds rolled over the lake, casting shadows across the water.'.repeat(3));
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
        return [short, sample()];
    });
    expect(sizes[1].height).toBeGreaterThan(sizes[0].height);
    expect(sizes[1].width).toBe(sizes[0].width);
    expect(sizes[1].position).toBe(sizes[0].position);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(text).toHaveCSS('backdrop-filter', 'blur(3px)');
});

test('Canvas clips short Echo portraits and reserves space for the Ripple portrait', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 950 });
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    await style.selectOption('Echo');
    await drawer.getByRole('group', { name: 'Chat surface' }).getByRole('button', { name: 'Canvas' }).click();
    const shell = page.locator('#sheld');
    await shell.evaluate(el => {
        el.style.setProperty('--custom-EchoAvatarWidth', '20%');
        el.style.setProperty('--customRippleAvatarWidth', '180px');
        el.style.setProperty('--chlo-chat-corners', '14px');
    });
    const turn = page.locator('#chat > .mes').last();
    const echo = await turn.evaluate(row => {
        const text = row.querySelector('.mes_text');
        const frame = row.closest('#sheld');
        const bounds = row.getBoundingClientRect();
        const art = () => getComputedStyle(text, '::before');
        const short = text.offsetHeight;
        const initialHeight = parseFloat(art().height);
        const gap = bounds.top - row.previousElementSibling.getBoundingClientRect().bottom;
        const extra = document.createTextNode(' Clouds rolled over the lake.'.repeat(120));
        text.append(extra);
        const tall = parseFloat(art().height);
        extra.remove();
        return {
            short, tall, initialHeight, gap, width: parseFloat(art().width), innerWidth: text.clientWidth,
            inset: frame.clientWidth - bounds.width, radius: getComputedStyle(frame, '::before').borderRadius,
        };
    });
    expect(echo.radius).toBe('0px');
    expect(echo.inset).toBeLessThanOrEqual(36);
    expect(echo.gap).toBe(0);
    expect(echo.width).toBe(Math.round(echo.innerWidth * 0.2));
    expect(echo.short).toBe(200);
    expect(echo.initialHeight).toBe(echo.tall);
    expect(echo.tall).toBeGreaterThan(echo.short);
    expect(echo.tall).toBeLessThanOrEqual(300);
    await style.selectOption('Ripple');
    const portrait = turn.locator('.chlo-artwork');
    await portrait.evaluate(el => el.style.setProperty('--chlo-art-ratio', '0.5'));
    await expect.poll(() => portrait.evaluate(el => {
        const art = getComputedStyle(el, '::before');
        const row = el.closest('.mes').getBoundingClientRect();
        const bounds = el.getBoundingClientRect();
        return [art.width, art.height, art.position, bounds.top - row.top, row.bottom - bounds.bottom];
    })).toEqual(['180px', '270px', 'sticky', 1, 1]);
    await turn.evaluate(row => {
        row.querySelector('.mes_text').append(' Clouds rolled over the lake.'.repeat(120));
    });
    await expect.poll(() => portrait.evaluate(el => getComputedStyle(el, '::before').height)).toBe('360px');
    await shell.evaluate(el => el.style.setProperty('--atelier-limit', '150px'));
    await expect.poll(() => portrait.evaluate(el => getComputedStyle(el, '::before').height)).toBe('150px');
});

test('Echo Canvas frames the portrait and prose below each speaker on desktop and phone', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await drawer.locator('#chat_display').selectOption('Echo');
    await drawer.getByRole('button', { name: 'Canvas', exact: true }).click();
    const chat = page.locator('#chat');
    await chat.evaluate(el => {
        el.style.setProperty('--SmartThemeUserMesBlurTintColor', 'rgba(42, 30, 36, 0.14)');
        el.style.setProperty('--SmartThemeBotMesBlurTintColor', 'rgba(28, 32, 38, 0.12)');
    });
    const turns = chat.locator(':scope > .mes');
    for (const width of [1920, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const [user, character] = (await turns.all()).slice(-2);
        await expect(user.locator('.mes_text')).toHaveCSS('background-color', 'rgba(42, 30, 36, 0.14)');
        await expect(character.locator('.mes_text')).toHaveCSS('background-color', 'rgba(28, 32, 38, 0.12)');
        for (const turn of [user, character]) {
            await expect(turn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
            const frame = turn.locator('.mes_text');
            await expect(frame).toHaveCSS('border-radius', '10px');
            await expect(frame).toHaveCSS('border-width', '1px');
            await expect(frame).toHaveCSS('overflow', 'clip');
            const portrait = await frame.evaluate(text => {
                const left = text.closest('.mes').getAttribute('is_user') === 'true';
                const header = text.closest('.mes').querySelector('.ch_name').getBoundingClientRect();
                const image = getComputedStyle(text, '::before');
                const css = getComputedStyle(text);
                return {
                    above: header.bottom < text.getBoundingClientRect().top,
                    top: image.top, side: left ? image.left : image.right,
                    inset: Math.round(parseFloat(left ? css.paddingLeft : css.paddingRight) - parseFloat(image.width)),
                };
            });
            expect(portrait).toMatchObject({ above: true, top: '0px', side: '0px' });
            expect(Math.abs(portrait.inset)).toBeLessThanOrEqual(1);
        }
        await expect(user).toHaveCSS('padding-bottom', '16px');
        await expect(character).toHaveCSS('padding-top', '16px');
    }
    await expandAppearance(drawer, 'Layout');
    await drawer.getByRole('slider', { name: 'Message spacing', exact: true }).fill('24');
    await expect(turns.last()).toHaveCSS('padding-top', '20px');
    await expect(turns.last()).toHaveCSS('margin-top', '0px');
});

test('Menu blur can clear both bars while No Blur Effect also clears the chat', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    await drawer.getByRole('button', { name: 'Theme & Colors', exact: true }).click();
    await drawer.getByText('Interface effects', { exact: true }).click();
    const global = drawer.locator('#fast_ui_mode');
    const menu = drawer.locator('#blur_strength');
    const value = drawer.locator('#blur_strength_counter');
    const card = page.locator('#chat > .mes:last-child .mes_text');
    const bars = ['#rn-top-bar', '#rn-left-rail'];
    await value.fill('8');
    await value.press('Tab');
    for (const id of bars) await expect(page.locator(id)).toHaveCSS('backdrop-filter', 'blur(8px)');
    await expect(card).toHaveCSS('backdrop-filter', 'blur(12px)');
    await expect(global).toHaveAccessibleDescription(/Menu blur to 0/);
    await global.check();
    await expect(menu).toBeDisabled();
    await expect(value).toBeDisabled();
    for (const id of bars) await expect(page.locator(id)).toHaveCSS('backdrop-filter', 'none');
    await expect(card).toHaveCSS('backdrop-filter', 'none');
    const tab = name => drawer.getByRole('button', { name, exact: true }).click();
    await tab('Chat Interface');
    await expandAppearance(drawer, 'Glass');
    await expect(drawer.getByText(/To restore chat blur/)).toBeVisible();
    await tab('Theme & Colors');
    await global.uncheck();
    await expect(value).toHaveValue('8');
    await value.fill('0');
    await value.press('Tab');
    await expect(menu).toHaveValue('0');
    for (const id of bars) await expect(page.locator(id)).toHaveCSS('backdrop-filter', /^(?:none|blur\(0px\))$/);
    await expect(card).toHaveCSS('backdrop-filter', 'blur(12px)');
});

test('Bottom fade follows the card background without masking the text on desktop and phone', async ({ page }) => {
    test.setTimeout(90_000);
    await seedConversation(page, true, false, 44);
    const drawer = await openAppearance(page);
    const chat = page.locator('#chat');
    const style = drawer.locator('#chat_display');
    const fade = drawer.locator('#atelier-fade');
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    for (const [name, selector, width] of [
        ['Echo', '.mes_text', 1440], ['Hush', '', 1440], ['Bubbles', '.mes_text', 1440],
        ['Tide', '.mes_text > p', 390], ['Muse', '.mes_text', 390],
    ]) {
        await page.setViewportSize({ width, height: 844 });
        await style.selectOption(name);
        await expandAppearance(drawer, 'Details');
        await fade.check();
        const surface = chat.locator(':scope > .mes:last-child ' + selector).first();
        await expect(surface).toHaveCSS('backdrop-filter', /blur/);
        for (const offset of [86, 167]) {
            await surface.evaluate((el, offset) => {
                const chat = document.getElementById('chat');
                chat.scrollTop += el.getBoundingClientRect().top - chat.getBoundingClientRect().bottom + offset;
            }, offset);
            await expect(surface, name).toHaveCSS('background-image', /linear-gradient/);
            // The first gradient stop tracks the bottom of the viewport
            // even when a single paragraph is taller than the entire chat.
            await expect.poll(() => surface.evaluate(el => {
                const box = el.getBoundingClientRect();
                const stop = CSSNumericValue.parse(getComputedStyle(el).getPropertyValue('--chlo-fade-start'));
                const y = [...stop.toSum('percent', 'px').values].reduce((top, term) =>
                    top + term.value * (term.unit === 'percent' ? box.height / 100 : 1), box.top);
                return Math.abs(document.getElementById('chat').getBoundingClientRect().bottom - y - 12);
            }), { message: name }).toBeLessThan(1.5);
            const text = chat.locator(':scope > .mes:last-child .mes_text > p').first();
            expect(await text.evaluate(el => {
                for (let node = el; node.id !== 'sheld'; node = node.parentElement) {
                    const css = getComputedStyle(node);
                    if (css.maskImage !== 'none' || css.filter !== 'none' || css.opacity !== '1') return node.className;
                }
                return null;
            }), name).toBeNull();
        }
        // A card which has scrolled past the band keeps its ordinary fill.
        await chat.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await expect(surface).toHaveCSS('background-image', 'none');
        await surface.evaluate(el => el.scrollIntoView({ block: 'center' }));
        await expect(surface).toHaveCSS('background-image', /linear-gradient/);
        await fade.uncheck();
        await expect(surface).toHaveCSS('background-image', 'none');
    }
    await fade.check();
    const reduce = await reducedTransparency(page);
    await reduce(true);
    await expect(fade).toBeHidden();
    await expect(chat.locator('.mes:last-child .mes_text')).toHaveCSS('background-image', 'none');
    await reduce(false);
    await expect(fade).toBeChecked();
    await drawer.getByRole('button', { name: 'Air', exact: true }).click();
    await expandAppearance(drawer, 'Details');
    await expect(fade).toBeHidden();
    await expect(page.locator('#sheld')).not.toHaveClass(/atelier-fade/);
    await expect(chat.locator('.mes:last-child .mes_text')).toHaveCSS('mask-image', 'none');
});

test('Canvas keeps blur inside messages and saves area blur and fading for Cards', async ({ page }) => {
    await seedConversation(page, true);
    const drawer = await openAppearance(page);
    const shell = page.locator('#sheld');
    const choose = name => drawer.getByRole('button', { name, exact: true }).click();
    const area = drawer.locator('#atelier-areaOn');
    const fade = drawer.locator('#atelier-fade');
    const blur = drawer.locator('#atelier-blur');
    await expandAppearance(drawer, 'Glass');
    await choose('Cards');
    await area.check();
    await blur.fill('8');
    await expandAppearance(drawer, 'Details');
    await fade.check();
    await choose('Canvas');
    await expect(fade).toBeHidden();
    await expandAppearance(drawer, 'Glass');
    await expect(area).toBeHidden();
    await expect(blur).toBeVisible();
    await expect(blur).toHaveValue('12');
    const message = page.locator('#chat > .mes:last-child .mes_text');
    await expect(message).toHaveCSS('backdrop-filter', 'blur(12px)');
    await blur.fill('0');
    await expect(message).toHaveCSS('backdrop-filter', /^(?:none|blur\(0px\))$/);
    await blur.fill('8');
    await expect(drawer.locator('#atelier-opacity')).toBeVisible();
    await page.locator('#chat').evaluate(chat => { chat.scrollTop = (chat.scrollHeight - chat.clientHeight) / 2; });
    await expect.poll(() => shell.evaluate(el => [
        getComputedStyle(el, '::before').backdropFilter, getComputedStyle(el, '::after').content,
        getComputedStyle(el.querySelector('#chat')).maskImage,
    ])).toEqual(['none', 'none', 'none']);
    await choose('Cards');
    await expect(area).toBeChecked();
    await expect(blur).toHaveValue('8');
    await expect(page.locator('#chat')).toHaveCSS('mask-image', 'none');
    await expect(shell).toHaveClass(/atelier-fade/);
    await expect(shell).toHaveClass(/atelier-focus/);
    await expandAppearance(drawer, 'Details');
    await expect(fade).toBeChecked();
});

test('Veil Canvas lines up with the preset drawer below the top bar without moving the first message', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 950 });
    await seedConversation(page, true);
    await page.evaluate(async () => (await import('/scripts/chlolirium/chat-toolbar/placement.js')).setToolbarPlacement('top'));
    const drawer = await openAppearance(page);
    await drawer.locator('#chat_display').selectOption('Veil');
    await drawer.getByRole('button', { name: 'Canvas', exact: true }).click();
    await drawer.getByRole('button', { name: 'Close chat appearance', exact: true }).click();
    const chat = page.locator('#chat');
    await chat.evaluate(el => { el.scrollTop = 0; });
    const first = chat.locator(':scope > .mes').first();
    const before = await first.boundingBox();
    await page.locator('#rn-left-rail [data-rn-key="aiconfig"]').click();
    await expect(page.locator('#left-nav-panel')).toHaveClass(/openDrawer/);
    await expect.poll(() => page.locator('#sheld').evaluate(el => {
        const glassTop = el.getBoundingClientRect().top + parseFloat(getComputedStyle(el, '::before').top);
        const drawerTop = document.getElementById('left-nav-panel').getBoundingClientRect().top;
        const barEnd = document.getElementById('rn-top-bar').getBoundingClientRect().bottom;
        return [glassTop - drawerTop, glassTop - barEnd].map(x => Math.round(Math.abs(x)));
    })).toEqual([0, 0]);
    expect(await first.boundingBox()).toEqual(before);
});

test('Ripple Canvas keeps a single gap below the name when the thought control is hidden', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 950 });
    await seedConversation(page, false, true);
    const drawer = await openAppearance(page);
    await drawer.locator('#chat_display').selectOption('Ripple');
    await drawer.getByRole('button', { name: 'Canvas', exact: true }).click();
    await expandAppearance(drawer, 'Details');
    await drawer.getByText('Message badges & buttons', { exact: true }).click();
    await drawer.getByRole('checkbox', { name: 'Reveal on hover' }).check();
    await drawer.getByRole('button', { name: 'Close chat appearance' }).click();
    const turns = page.locator('#chat > .mes');
    const thought = turns.last().locator('.mes_reasoning_details');
    const chip = thought.locator('.mes_reasoning_header');
    await page.mouse.move(1, 1);
    await expect(thought).toHaveCSS('opacity', '0');
    const gaps = () => turns.evaluateAll(rows => rows.slice(-2).map(row =>
        row.querySelector('.mes_text').getBoundingClientRect().top - row.querySelector('.ch_name').getBoundingClientRect().bottom));
    await expect.poll(gaps).toEqual([16, 16]);
    await turns.last().locator('.name_text').hover();
    await expect(thought).toHaveCSS('opacity', '1');
    await expect.poll(gaps).toEqual([16, 16]);
    await chip.click();
    await expect(thought.locator('.mes_reasoning')).toBeVisible();
    await chip.click();
    await expect.poll(gaps).toEqual([16, 16]);
});

test('Ripple Canvas uses the full scroll area and respects the adjustable composer gap', async ({ page }) => {
    await seedConversation(page, true);
    await page.evaluate(async () => (await import('/scripts/chlolirium/chat-toolbar/placement.js')).setToolbarPlacement('top'));
    const drawer = await openAppearance(page);
    await drawer.locator('#chat_display').selectOption('Ripple');
    await drawer.getByRole('button', { name: 'Canvas', exact: true }).click();
    await expandAppearance(drawer, 'Layout');
    const shell = page.locator('#sheld');
    const gaps = () => shell.evaluate(el => {
        const chat = el.querySelector('#chat');
        const glass = getComputedStyle(el, '::before');
        const frame = el.getBoundingClientRect();
        const top = Math.max(frame.top, document.getElementById('chlo-toolbar-native-slot').getBoundingClientRect().bottom);
        const form = el.querySelector('#form_sheld').getBoundingClientRect();
        const box = chat.getBoundingClientRect();
        chat.scrollTop = 0;
        const first = chat.querySelector('.mes').getBoundingClientRect().top - box.top;
        chat.scrollTop = chat.scrollHeight;
        const last = box.bottom - chat.querySelector('.mes:last-child').getBoundingClientRect().bottom;
        return [frame.top + parseFloat(glass.top) - top, box.top - top, form.top - box.bottom, first, last, window.innerHeight - frame.bottom + parseFloat(glass.bottom)]
            .map(distance => Math.abs(distance) < 0.5 ? 0 : Math.round(distance));
    });
    for (const [width, tail] of [[1920, 5], [390, 0]]) {
        await page.setViewportSize({ width, height: 900 });
        const height = drawer.getByRole('slider', { name: 'Composer height', exact: true });
        const gap = drawer.getByRole('slider', { name: 'Composer gap', exact: true });
        await height.press('Home');
        await gap.fill('16');
        await expect.poll(gaps).toEqual([0, 0, 16, 8, tail + 8, 0]);
        await height.press('End');
        await gap.fill('24');
        await expect.poll(gaps).toEqual([0, 0, 24, 8, tail + 8, 0]);
    }
    const spacing = drawer.getByRole('slider', { name: 'Message spacing', exact: true });
    const cardGap = () => page.locator('#chat > .mes').last().evaluate(row =>
        row.getBoundingClientRect().top - row.previousElementSibling.getBoundingClientRect().bottom);
    await expect(spacing).toHaveValue('16');
    for (const style of ['Whisper', 'Veil', 'Hush', 'Ripple']) {
        await drawer.locator('#chat_display').selectOption(style);
        await drawer.getByRole('button', { name: 'Canvas', exact: true }).click();
        await expect(spacing).toHaveValue(style === 'Ripple' ? '16' : '10');
        await expect.poll(cardGap).toBe(style === 'Ripple' ? 16 : 10);
    }
    for (const value of [0, 24]) {
        await spacing.fill(String(value));
        await expect.poll(cardGap).toBe(value);
    }
});

test('Canvas applies the base tint once and shades Tide and Bubbles with the panel color', async ({ page }) => {
    test.setTimeout(120_000);
    await seedConversation(page, true);
    // Fine stripes expose missing blur. A blank sample inside a real paragraph
    // also catches stacked panels or an unintended speaker overlay.
    await page.addStyleTag({ content: `
        #bg1 {
            background: repeating-linear-gradient(90deg, black 0 4px, white 4px 8px) !important;
            opacity: 1 !important;
            filter: none !important;
        }
        #chat > .mes:last-child .mes_text, #chat > .mes:last-child .mes_text > p:last-child {
            color: rgb(220 220 210) !important;
        }
        #chat > .mes:last-child .mes_text > p:last-child {
            min-height: 100px;
            min-width: 90px;
            font-size: 0 !important;
            text-shadow: none !important;
        }
    ` });
    const target = page.locator('#chat > .mes:last-child .mes_text > p').last();
    const sample = async surface => {
        await page.evaluate(async surface => {
            const { changeLook } = await import('/scripts/chlolirium/user-settings/atelier-state.js');
            changeLook({ surface, opacity: 75, blur: 8, glass: true, tint: '#201e1e', sceneBlur: 0, dim: 0, wallOpacity: 100, areaOn: false });
        }, surface);
        await expect(page.locator('body')).toHaveAttribute('data-chat-surface', surface);
        await target.evaluate(p => p.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const box = await target.boundingBox();
        const x = Math.floor(box.x + box.width / 2) - 8;
        const y = Math.floor(box.y + box.height / 2) - 2;
        // A 16 × 4 capture can truncate the blur kernel in headless Chromium.
        // Composite the full viewport first, then sample the same 64 pixels.
        const png = await page.screenshot();
        return page.evaluate(async ({ png, x, y }) => {
            const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
            const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }), x, y, 16, 4);
            const ctx = new OffscreenCanvas(16, 4).getContext('2d');
            ctx.drawImage(image, 0, 0);
            image.close();
            const red = ctx.getImageData(0, 0, 16, 4).data.filter((_, i) => i % 4 === 0);
            return {
                mean: red.reduce((sum, value) => sum + value, 0) / red.length,
                contrast: Math.max(...red) - Math.min(...red),
            };
        }, { png: png.toString('base64'), x, y });
    };
    // Only the two bubble layouts add local shading to the continuous page.
    // With no theme tints both bubbles inherit #201e1e at 30% and 33% opacity.
    const expectedHighlight = { Echo: 0, Ripple: 0, Whisper: 0, Veil: 0, Hush: 0, Tide: -7, Bubbles: -8 };
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        for (const [name, highlight] of Object.entries(expectedHighlight)) {
            // Keep the drawer closed so it never covers the sample on phones.
            await page.locator('#chat_display').evaluate((select, name) => {
                select.value = Array.from(select.options).find(option => option.label === name).value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
            }, name);
            const cards = await sample('cards');
            const sheet = await sample('canvas');
            const label = name + ' at ' + width + ' ' + JSON.stringify({ cards, sheet });
            // Average red after blur and a single 75% #201e1e fill is about 56.
            expect.soft(Math.abs(cards.mean - 56), label).toBeLessThanOrEqual(3);
            expect.soft(Math.abs(sheet.mean - cards.mean - highlight), label).toBeLessThanOrEqual(2);
            expect.soft(Math.max(cards.contrast, sheet.contrast), label).toBeLessThan(14);
        }
    }
});

test('Atelier preview handles all seven styles on every surface', async ({ page }) => {
    test.setTimeout(120000);
    await seedConversation(page, true);
    const drawer = await openAppearance(page);
    const surface = drawer.getByRole('group', { name: 'Chat surface' });
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const shell = page.locator('#sheld');
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expandAppearance(drawer, 'Glass');
    await drawer.locator('#atelier-blur').fill('3');
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        for (const name of ['Echo', 'Ripple', 'Whisper', 'Veil', 'Hush', 'Tide', 'Bubbles']) {
            await style.selectOption(name);
            for (const value of ['Canvas', 'Cards', 'Air']) {
                await surface.getByRole('button', { name: value, exact: true }).click();
                await expect(page.locator('body')).toHaveAttribute('data-chat-surface', value.toLowerCase());
                const look = await shell.evaluate(el => {
                    const cs = pseudo => getComputedStyle(el, pseudo);
                    const row = el.querySelector('#chat .mes:last-child');
                    const panel = document.body.matches('.echostyle, .bubblechat') ? row.querySelector('.mes_text')
                        : document.body.matches('.tidestyle') ? row.querySelector('.mes_text > p') : row;
                    return [cs('::before').content, cs('::after').backdropFilter, getComputedStyle(panel).backdropFilter];
                });
                expect(look, name + ' ' + value).toEqual([value === 'Canvas' ? '""' : 'none', value === 'Air' ? 'blur(6px)' : 'none', value === 'Air' ? 'none' : 'blur(3px)']);
                if (value === 'Canvas') {
                    await checkCanvasEdges(page, name, width);
                    if (['Tide', 'Bubbles'].includes(name)) continue;
                    await expect.poll(() => shell.evaluate(el => {
                        const chat = el.querySelector('#chat');
                        const inner = chat.getBoundingClientRect();
                        const composer = el.querySelector('#form_sheld').getBoundingClientRect();
                        const turns = [...el.querySelectorAll('#chat > .mes')].slice(-2);
                        return {
                            topGap: getComputedStyle(chat).marginTop,
                            composerGap: Math.round(composer.top - inner.bottom),
                            cardGap: turns[1].getBoundingClientRect().top - turns[0].getBoundingClientRect().bottom,
                            aligned: turns.every(row => {
                                const css = getComputedStyle(row);
                                if (css.backgroundColor !== 'rgba(0, 0, 0, 0)' || css.boxShadow !== 'none') return false;
                                if (document.body.matches('.echostyle, .ripplestyle')) return true;
                                const text = row.querySelector('.mes_text').getBoundingClientRect();
                                const header = row.querySelector('.ch_name').getBoundingClientRect();
                                const avatar = row.querySelector('.mesAvatarWrapper').getBoundingClientRect();
                                const mirrored = document.body.matches('.veilstyle') && row.matches('[is_user="true"]');
                                const besideAvatar = mirrored ? text.right <= avatar.left : text.left >= avatar.right;
                                const banner = getComputedStyle(row, '::before');
                                return besideAvatar && Math.abs(text.left - header.left) < 1 && Math.abs(text.right - header.right) < 1
                                    && parseFloat(css.borderRadius) > 0 && parseFloat(css.paddingLeft) > 0
                                    && (document.body.matches('.hushstyle') || banner.top === '0px');
                            }),
                            underlines: turns.map(row => {
                                const header = row.querySelector('.ch_name');
                                const line = getComputedStyle(header);
                                if (line.borderBottomWidth === '0px') return null;
                                const bounds = header.getBoundingClientRect();
                                const column = row.querySelector('.mes_text').getBoundingClientRect();
                                const fits = Math.abs(bounds.left - column.left) < 1 && Math.abs(bounds.right - column.right) < 1;
                                const pixel = new OffscreenCanvas(1, 1).getContext('2d');
                                pixel.fillStyle = line.borderBottomColor;
                                pixel.fillRect(0, 0, 1, 1);
                                const opacity = Math.round(pixel.getImageData(0, 0, 1, 1).data[3] * 100 / 255);
                                return [line.borderBottomWidth, line.borderBottomStyle, opacity, fits];
                            }),
                        };
                    }), { message: name + ' Canvas at ' + width }).toEqual({
                        topGap: name === 'Echo' ? (width === 390 ? '5px' : '10px') : '0px', composerGap: 16,
                        cardGap: name === 'Echo' ? 0 : name === 'Ripple' ? 16 : 10,
                        aligned: true,
                        underlines: name === 'Ripple' ? Array(2).fill(['1px', 'solid', 45, true]) : [null, null],
                    });
                }
            }
        }
    }
});

test('Atelier controls align on desktop and phone and manual colors leave the background alone', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const background = () => page.locator('#bg1').evaluate(node => getComputedStyle(node).backgroundImage);
    const before = await background();
    await expect(drawer.locator('.atelier-tints, .atelier-presets')).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: /Atelier|Bookshop|Midnight|Paper|Rosewater/ })).toHaveCount(0);
    await expandAppearance(drawer, 'Glass');
    await drawer.locator('#atelier-tint').fill('#492631');
    await expect(drawer.locator('#atelier-tint')).toHaveValue('#492631');
    expect(await background()).toBe(before);
    await expandAppearance(drawer, 'Reading');
    await drawer.locator('#atelier-ink').fill('#e8effe');
    await drawer.locator('#atelier-quoteInk').fill('#ffc0cb');
    await expandAppearance(drawer, 'Artwork');
    await expect(drawer.locator('.atelier-theme-defaults:visible')).toHaveCount(0);
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const summaries = drawer.locator('.atelier-section:not([hidden]) > summary');
        expect(await summaries.allTextContents()).toEqual(['Size & Spacing', 'Chat colors & glass', 'Artwork', 'Typography', 'Background', 'Message Details']);
        expect(await summaries.evaluateAll(items => items.every(s => s.scrollWidth <= s.clientWidth))).toBe(true);
        for (const key of ['ink', 'quoteInk', 'italic', 'bold']) {
            const control = drawer.locator('#atelier-' + key);
            const checkbox = ['italic', 'bold'].includes(key);
            const geometry = await control.evaluate(input => {
                const row = input.parentElement.getBoundingClientRect();
                const rect = input.getBoundingClientRect();
                const thumb = getComputedStyle(input, '::before');
                return [Math.round(row.right - rect.right), Math.round(rect.top + rect.height / 2 - row.top - row.height / 2),
                    rect.width, rect.height, getComputedStyle(input).borderRadius,
                    input.type === 'checkbox' ? [thumb.width, thumb.height] : input.parentElement.querySelectorAll('button:not([hidden])').length];
            });
            expect(geometry, key + ' at ' + width).toEqual(checkbox ? [0, 0, 36, 20, '10px', ['14px', '14px']] : [0, 0, 42, 26, '7px', 1]);
        }
    }
    await expect(drawer.locator('#atelier-ink')).toHaveValue('#e8effe');
    await expect(drawer.locator('#atelier-quoteInk')).toHaveValue('#ffc0cb');
    await drawer.locator('#chat_display').selectOption({ label: 'Tide' });
    await drawer.getByRole('button', { name: 'Canvas', exact: true }).click();
    await drawer.getByText('Message backgrounds', { exact: true }).click();
    await drawer.locator('#atelier-personaTint').fill('#545761');
    for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const layout = await drawer.locator('.atelier').evaluate(root => {
            const boxes = selectors => selectors.map(selector => root.querySelector(selector).getBoundingClientRect());
            const spread = values => Math.round(Math.max(...values) - Math.min(...values));
            const right = boxes(['#avatar_style', '#hideChatAvatarsEnabled', '#atelier-font', '#atelier-ink', '#atelier-personaTint']);
            const left = boxes(['label[for="avatar_style"]', '#hideChatAvatarsEnabled + small', '.atelier-art-link:not([hidden]) button',
                'label[for="atelier-font"]', 'label[for="atelier-quoteInk"]', 'label[for="atelier-personaTint"]']);
            return {
                left: spread(left.map(box => box.left)), right: spread(right.map(box => box.right)),
                overflow: [...root.querySelectorAll('.atelier-section, .atelier-row, .chlo-appearance-choice')].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.innerText.slice(0, 50)),
            };
        });
        expect.soft(layout, 'Drawer at ' + width).toEqual({ left: 0, right: 0, overflow: [] });
    }
    await drawer.getByRole('button', { name: 'Edit shared defaults' }).click();
    await expect(drawer.getByText('Theme typography', { exact: true })).toBeVisible();
    await expect(drawer.getByText('Theme artwork dimensions', { exact: true })).toBeVisible();
});

test('Atelier scopes follow styles across conversations, preserve drafts and keep saved looks out of theme exports', async ({ page }) => {
    page.setDefaultTimeout(7500);
    test.setTimeout(120000);
    const { files, folder } = await seedChapterPair(page, false);
    const source = await readFile(path.join(folder, files[1] + '.jsonl'), 'utf8');
    const open = file => page.evaluate(async file => {
        const app = await import('/script.js');
        await app.selectCharacterById(app.characters.findIndex(c => c.avatar === 'qa-card.png'), { chatFile: file, switchMenu: false });
    }, file);
    await open(files[0]);
    const draft = page.locator('#send_textarea');
    await draft.fill('An unsent thought');
    const drawer = await openAppearance(page);
    const action = name => drawer.getByRole('button', { name, exact: true }).click();
    const slider = name => drawer.getByRole('slider', { name, exact: true });
    const check = name => drawer.getByRole('checkbox', { name, exact: true });
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    await action('Cards');
    await expandAppearance(drawer, 'Glass');
    await action('Edit shared defaults');
    await slider('Panel opacity').fill('64');
    await action('Back to Echo · Cards');
    await expect(drawer.locator('.atelier-target')).toHaveCount(0);
    await slider('Panel opacity').fill('43');
    await slider('Panel opacity').fill('0');
    await action('Undo appearance change');
    await expect(slider('Panel opacity')).toHaveValue('43');
    await action('Redo appearance change');
    await expect(slider('Panel opacity')).toHaveValue('0');
    await action('Reset Panel opacity');
    await expect(slider('Panel opacity')).toHaveValue('64');
    await slider('Panel opacity').fill('43');
    await style.selectOption('Tide');
    await expect(slider('Panel opacity')).toHaveValue('64');
    await action('Air');
    await slider('Blur strength').fill('11');
    await check('Include composer').check();
    await expect(page.locator('#sheld')).toHaveClass(/atelier-include/);
    await drawer.getByText('My saved looks', { exact: true }).click();
    await action('Save as');
    await page.getByRole('textbox', { name: 'Preset name' }).fill('Quiet reader');
    await page.getByRole('button', { name: 'Save preset' }).click();
    const saved = drawer.locator('.atelier-personal').getByRole('button', { name: 'Quiet reader' });
    await expect(saved).toHaveText('Quiet reader');
    await expect(saved.locator('img')).toHaveCount(0);
    await slider('Blur strength').fill('2');
    await action('Quiet reader');
    await expect(slider('Blur strength')).toHaveValue('11');
    await action('Close chat appearance');
    await expect(page.locator('body')).toHaveClass(/tidestyle/);
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'air');
    expect(await page.evaluate(async () => (await import('/script.js')).getCurrentChatId())).toEqual(files[0]);
    await expect(draft).toHaveValue('An unsent thought');
    expect(await readFile(path.join(folder, files[1] + '.jsonl'), 'utf8')).toBe(source);
    await saveAppearance(page);
    await page.reload();
    await waitReady(page);
    await open(files[1]);
    await expect(page.locator('body')).toHaveClass(/tidestyle/);
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'air');
    await expect(page.locator('#sheld')).toHaveCSS('--atelier-area-blur', '11px');
    const theme = await page.evaluate(async () => (await import('/scripts/power-user.js')).getThemeObject('Export'));
    expect(theme.chat_display).toBe(7);
    expect(theme.chat_appearance.surface[3]).toBe('cards');
    expect(JSON.stringify(theme)).not.toContain('Quiet reader');
    expect(JSON.stringify(theme)).not.toContain(files[1]);
    await open(files[0]);
    await expect(page.locator('body')).toHaveClass(/tidestyle/);
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'air');
    await openAppearance(page);
    await style.selectOption('Echo');
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'air');
    await action('Cards');
    await expandAppearance(drawer, 'Glass');
    await expect(slider('Panel opacity')).toHaveValue('43');
    await drawer.getByText('My saved looks', { exact: true }).click();
    await expect(drawer.getByRole('button', { name: 'Quiet reader' })).toBeVisible();
    await action('Edit shared defaults');
    await slider('Panel opacity').fill('70');
    await slider('Panel blur').fill('6');
    await style.selectOption('Hush');
    await expect(slider('Panel opacity')).toHaveValue('70');
    await expect(slider('Panel blur')).toHaveValue('6');
    await style.selectOption('Echo');
    await expect(slider('Panel opacity')).toHaveValue('43');
    await expect(slider('Panel blur')).toHaveValue('6');
    await action('Reset Panel opacity');
    await expect(slider('Panel opacity')).toHaveValue('70');
});

test('Atelier keeps desktop and phone glass local, resizes with the composer and edits avatars from settings', async ({ page }) => {
    test.setTimeout(120000);
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const action = name => drawer.getByRole('button', { name, exact: true }).click({ timeout: 8000 });
    const slider = name => drawer.getByRole('slider', { name, exact: true });
    const shell = page.locator('#sheld');
    await action('Preview chat styles');
    await page.getByRole('dialog', { name: 'Choose a chat style' }).getByRole('button', { name: 'Hush' }).click();
    await action('Cards');
    await expandAppearance(drawer, 'Glass');
    await drawer.locator('#atelier-tint').fill('#283630');
    // Sample the actual panel paint. Changing the tint alone must preserve
    // the theme's opacity, even when the underlying theme changes again.
    const pixel = () => shell.evaluate(el => {
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.fillStyle = getComputedStyle(el.querySelector('#chat .mes:last-child')).backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    });
    await shell.evaluate(el => el.style.setProperty('--sheldBackgroundColor', 'rgba(0, 0, 0, 0.6)'));
    await expect.poll(async () => (await pixel())[3]).toBe(153);
    await slider('Panel opacity').fill('100');
    await expect.poll(pixel).toEqual([40, 54, 48, 255]);
    await shell.evaluate(el => el.style.removeProperty('--sheldBackgroundColor'));
    await action('Air');
    await slider('Blur strength').fill('13');
    await slider('Edge softness').fill('124');
    await slider('Extra width per side').fill('80');
    await slider('Dim chat area').fill('22');
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await expect.poll(() => shell.evaluate(el => {
            const focus = getComputedStyle(el, '::after');
            const bottom = el.getBoundingClientRect().bottom - document.querySelector('#chat').getBoundingClientRect().bottom;
            return [focus.backdropFilter, focus.left, focus.maskImage.includes('linear-gradient'), Math.abs(parseFloat(focus.bottom) - bottom) < 1,
                getComputedStyle(document.getElementById('bg1')).filter.includes('blur(13px)')];
        })).toEqual(['blur(13px)', '-80px', true, true, false]);
    }
    await drawer.getByRole('checkbox', { name: 'Include composer' }).check();
    await expect.poll(() => shell.evaluate(el => getComputedStyle(el, '::after').bottom)).toBe('0px');
    const reduce = await reducedTransparency(page);
    await reduce(true);
    await expect.poll(() => shell.evaluate(el => getComputedStyle(el, '::after').backdropFilter)).toBe('none');
    await reduce(false);
    await expandAppearance(drawer, 'Artwork');
    await action('Avatar framing');
    const editor = page.getByRole('dialog', { name: 'Avatar framing' });
    await editor.getByRole('slider', { name: 'Zoom' }).fill('160');
    await editor.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(shell).toHaveCSS('--atelier-character-zoom', '1.6');
    await expandAppearance(drawer, 'Reading');
    await slider('Text size').fill('19');
    await expect(page.locator('#chat .mes_text').last()).toHaveCSS('font-size', '19px');
    await expandAppearance(drawer, 'Layout');
    await action('Left');
    await expect(page.locator('body')).toHaveAttribute('data-chat-position', 'left');
    await drawer.getByText('My saved looks', { exact: true }).click();
    await action('Save as');
    await page.getByRole('textbox', { name: 'Preset name' }).fill('My first look');
    await page.getByRole('button', { name: 'Save preset' }).click();
    await action('Manage presets');
    const manager = page.getByRole('dialog', { name: 'Manage presets' });
    await manager.getByRole('button', { name: 'Duplicate My first look' }).click();
    await page.getByRole('button', { name: 'Save preset' }).click();
    await manager.getByRole('button', { name: 'Rename My first look copy' }).click();
    await page.getByRole('textbox', { name: 'Preset name' }).fill('Custom rose');
    await page.getByRole('button', { name: 'Save preset' }).click();
    await manager.getByRole('button', { name: 'Update Custom rose' }).click();
    await page.getByRole('button', { name: 'Update', exact: true }).click();
    await manager.getByRole('button', { name: 'Delete Custom rose' }).click();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(manager.getByText('Custom rose')).toHaveCount(0);
});

test('Canvas reading controls stay with their own layout across surface switches, undo and reload', async ({ page }) => {
    test.setTimeout(110_000);
    page.setDefaultTimeout(10_000);
    await seedConversation(page, true, false, 24);
    const drawer = await openAppearance(page);
    const style = drawer.getByRole('combobox', { name: 'Chat style', exact: true });
    const action = name => drawer.getByRole('button', { name, exact: true }).click();
    const slider = async (name, value) => {
        const input = drawer.locator('#atelier-' + name);
        await expect(input).toBeVisible();
        await input.evaluate((el, n) => {
            el.valueAsNumber = n;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        }, value);
        await expect(input).toHaveValue(String(value));
    };
    const shared = () => page.evaluate(async () => (await import('/scripts/power-user.js')).power_user.chat_appearance);
    const base = await shared();
    const shell = page.locator('#sheld');
    await style.selectOption('Tide');
    await action('Canvas');
    await expect(drawer.getByText('Editing Tide · Canvas')).toBeVisible();
    await expandAppearance(drawer, 'Glass');
    await expandAppearance(drawer, 'Features');
    await slider('opacity', 43);
    await slider('wash', 55);
    await slider('outline', 0);
    await slider('blur', 25);
    await expandAppearance(drawer, 'Reading');
    await slider('stack', 13);
    await drawer.locator('#atelier-showNames').uncheck();
    await expect(page.locator('#chat .name_text').last()).toBeHidden();
    const bubble = page.locator('#chat .mes:last-child .mes_text p').first();
    await expect(bubble).toHaveCSS('margin-bottom', '13px');
    await expect(bubble).toHaveCSS('backdrop-filter', 'blur(25px)');
    await expandAppearance(drawer, 'Layout');
    await slider('measure', 78);
    await expect(page.locator('#chat .mes_block').last()).toHaveCSS('max-width', '78%');
    await expandAppearance(drawer, 'Glass');
    for (const detached of ['Cards', 'Air']) {
        await action(detached);
        await expect(shell).toHaveCSS('--atelier-measure', '');
        await expect(drawer.locator('#atelier-wash')).toBeHidden();
        await expect(drawer.locator('#atelier-opacity')).toHaveValue('94');
    }
    await action('Canvas');
    await expect(drawer.locator('#atelier-opacity')).toHaveValue('43');
    await style.selectOption('Bubbles');
    await action('Canvas');
    await expect(drawer.locator('#atelier-opacity')).toHaveValue('94');
    await slider('opacity', 72);
    await expect(drawer.locator('#atelier-opacity')).toHaveValue('72');
    await expect(drawer.locator('#atelier-wash')).toHaveValue('33');
    await action('Undo appearance change');
    await expect(drawer.locator('#atelier-opacity')).toHaveValue('94');
    await action('Redo appearance change');
    await drawer.locator('#atelier-tint').fill('#311e21');
    await style.selectOption('Document');
    await expect(drawer.locator('#atelier-wash')).toBeHidden();
    await slider('opacity', 80);
    await drawer.locator('#atelier-tint').fill('#201916');
    await slider('pageBlur', 9);
    await expect.poll(async () => (await canvas(page)).filter).toBe('blur(9px)');
    expect(await shell.evaluate(el => {
        const ctx = new OffscreenCanvas(1, 1).getContext('2d');
        ctx.fillStyle = getComputedStyle(el, '::before').backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
    })).toEqual([32, 25, 22, 204]);
    await expandAppearance(drawer, 'Details');
    await expect(shell).toHaveClass(/atelier-drop/);
    await expect(shell).toHaveClass(/atelier-divided/);
    await drawer.locator('#atelier-dropCap').uncheck();
    await drawer.locator('#atelier-dividers').uncheck();
    await drawer.locator('#atelier-showTitle').uncheck();
    await expect(shell).not.toHaveClass(/atelier-drop|atelier-divided/);
    await expect(page.locator('#chat')).not.toHaveAttribute('data-atelier-title');
    await expandAppearance(drawer, 'Reading');
    await slider('fontSize', 21);
    await expect(bubble).toHaveCSS('font-size', '21px');
    await drawer.locator('#atelier-showNames').check();
    await expect(page.locator('#chat .name_text').last()).toBeVisible();
    await expandAppearance(drawer, 'Glass');
    await style.selectOption('Echo');
    await expect(shell).toHaveCSS('--atelier-page-blur', '');
    await expect(drawer.locator('#atelier-opacity')).toHaveValue('94');
    expect(await shared()).toEqual({ ...base, surface: { ...base.surface, 7: 'canvas', 1: 'canvas' } });
    await style.selectOption('Document');
    await saveAppearance(page);
    await page.reload();
    await waitReady(page);
    await seedConversation(page, true, false, 24);
    expect(await shared()).toEqual({ ...base, surface: { ...base.surface, 7: 'canvas', 1: 'canvas' } });
    const saved = await page.evaluate(async () => {
        const { overrides } = (await import('/scripts/power-user.js')).power_user.chat_atelier;
        return Object.fromEntries(Object.entries(overrides).map(([id, pair]) => [id, pair.canvas]));
    });
    expect(saved).toMatchObject({
        1: { opacity: 72, tint: '#311e21' },
        2: { opacity: 80, pageBlur: 9, dividers: false, dropCap: false, showTitle: false, showNames: true },
        7: { opacity: 43, wash: 55, blur: 25, outline: 0, stack: 13, measure: 78, showNames: false },
    });
    await page.setViewportSize({ width: 390, height: 844 });
    const ribbon = page.locator('.atelier-reading-ribbon > button');
    const thread = page.locator('#chat');
    await expect(ribbon).toBeVisible();
    await expect(bubble).toHaveCSS('font-size', '20px');
    await expect.poll(() => shell.evaluate(el => {
        const bounds = selector => el.querySelector(selector).getBoundingClientRect();
        const lore = bounds('#form_sheld > .chlo-lore-trigger');
        return lore.top >= bounds('#chat').bottom && lore.bottom <= bounds('#send_form').top;
    })).toBe(true);
    await thread.evaluate(el => { el.scrollTop = 320; });
    await ribbon.click();
    await expect(ribbon).toHaveAttribute('aria-label', 'Bookmark options');
    await thread.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await ribbon.click();
    await page.getByRole('button', { name: 'Go to bookmark' }).click();
    await expect.poll(() => thread.evaluate(el => Math.abs(el.scrollTop - 320))).toBeLessThan(3);
    await ribbon.click();
    await page.getByRole('button', { name: 'Remove bookmark' }).click();
    await expect(ribbon).toHaveAttribute('aria-label', 'Bookmark this passage');
});

test('Surface editor keeps Echo overrides independent and restores shared fields on desktop and phone', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const action = name => drawer.getByRole('button', { name, exact: true }).click();
    const field = key => drawer.locator('#atelier-' + key);
    const shell = page.locator('#sheld');
    await expect(drawer.locator('.atelier-section[open]')).toHaveCount(0);
    await expandAppearance(drawer, 'Layout');
    await expandAppearance(drawer, 'Glass');
    await action('Cards');
    await field('portraitWidth').fill('22');
    await field('opacity').fill('0');
    await field('height').fill('78');
    await expect(shell).toHaveCSS('--atelier-portrait', '22%');
    await action('Air');
    await field('spacing').fill('31');
    await action('Canvas');
    await action('Edit shared defaults');
    await field('opacity').fill('65');
    await field('portraitWidth').fill('18');
    await action('Back to Echo · Canvas');
    await expect(field('portraitWidth')).toHaveValue('18');
    await expect(field('height')).toHaveValue('100');
    await expect(field('opacity')).toHaveValue('65');
    await action('Cards');
    await expect(field('portraitWidth')).toHaveValue('22');
    await expect(field('height')).toHaveValue('78');
    await expect(field('opacity')).toHaveValue('0');
    await action('Reset Portrait width');
    await expect(field('portraitWidth')).toHaveValue('18');
    await expect(field('opacity')).toHaveValue('0');
    await saveAppearance(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await waitReady(page);
    await seedConversation(page);
    await openAppearance(page);
    await expandAppearance(drawer, 'Glass');
    await expect(field('opacity')).toHaveValue('0');
    page.once('dialog', dialog => dialog.accept());
    await action('Reset Echo · Cards to shared defaults');
    await expect(field('opacity')).toHaveValue('65');
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'cards');
    await expandAppearance(drawer, 'Layout');
    await expect(field('height')).toHaveValue('100');
    await action('Air');
    await expect(field('spacing')).toHaveValue('31');
    await expect(field('portraitWidth')).toHaveValue('18');
    await drawer.locator('#chat_display').selectOption('Whisper');
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'air');
    await action('Canvas');
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'canvas');
    await expect(field('opacity')).toHaveValue('65');
});

test('a failed phone save keeps the preview available without changing the saved theme', async ({ page }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const drawer = await openInterfaceSettings(page, /^Theme & Colors/);
    const save = drawer.getByRole('button', { name: 'Save changes' });
    const active = drawer.getByLabel('Theme preset', { exact: true });
    const themeFile = path.join(dataRoot, 'default-user/themes/QA initial.json');
    const edit = () => page.evaluate(async () => {
        const { power_user } = await import('/scripts/power-user.js');
        const { setSpeakerStyle } = await import('/scripts/chlolirium/speaker-styles/index.js');
        const { getSettings } = await import('/scripts/chlolirium/moonlit-echoes/src/services/settings-service.js');
        const { setToolbarPlacement } = await import('/scripts/chlolirium/chat-toolbar/placement.js');
        const { changeTrackerAppearance } = await import('/scripts/chlolirium/story-tracker/appearance.js');
        setSpeakerStyle('character', 'qa-card.png', { nameColor: '#123456' });
        setSpeakerStyle('persona', '', { textColor: '#987654' });
        setToolbarPlacement('floating');
        changeTrackerAppearance({ opacity: 57 });
        power_user.custom_css = 'body { --example: 1; }';
        power_user.chat_atelier.overrides[3] = { canvas: { opacity: 0 } };
        getSettings().sheldBlurStrength = '7';
        power_user.chat_appearance.height = 63;
        power_user.confirm_message_delete = !power_user.confirm_message_delete;
        await (await import('/script.js')).saveSettings();
        return power_user.confirm_message_delete;
    });
    const read = () => page.evaluate(async () => {
        const { getThemeObject, power_user } = await import('/scripts/power-user.js');
        return { appearance: getThemeObject('QA initial'), confirmDelete: power_user.confirm_message_delete };
    });
    const initial = await read();
    initial.confirmDelete = await edit();
    await page.route('**/api/themes/save', route => route.fulfill({ status: 500 }), { times: 1 });
    await save.click();
    await expect(page.getByText('Theme could not be saved', { exact: true })).toBeVisible();
    await expect(save).toBeEnabled();
    expect((await read()).appearance.chat_appearance.height).toBe(63);
    await active.selectOption('Dark Lite');
    await active.selectOption('QA initial');
    expect(await read()).toEqual(initial);
    initial.confirmDelete = await edit();
    await page.reload();
    await waitReady(page);
    expect(await read()).toEqual(initial);
    expect(JSON.parse(await readFile(themeFile, 'utf8'))).toEqual({ name: 'QA initial' });

    await openInterfaceSettings(page, /^Theme & Colors/);
    await edit();
    const expected = await read();
    await save.click();
    await expect(save).toBeEnabled();
    expect(JSON.parse(await readFile(themeFile, 'utf8'))).toEqual(expected.appearance);
    await page.reload();
    await waitReady(page);
    expect(await read()).toEqual(expected);
});

test('only Save commits appearance across theme switches, account saves and reloads', async ({ page }) => {
    test.setTimeout(180_000);
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const themeFile = path.join(dataRoot, 'default-user/themes/QA initial.json');
    const readTheme = async () => JSON.parse(await readFile(themeFile, 'utf8'));
    const accountSave = () => page.evaluate(async () => (await import('/script.js')).saveSettings());
    const height = drawer.locator('#atelier-height');
    const action = name => drawer.getByRole('button', { name, exact: true }).click();
    const switchBack = async () => {
        await action('Theme & Colors');
        const active = drawer.getByLabel('Theme preset', { exact: true });
        await active.selectOption('QA alternate');
        await expect(height).toHaveValue('74');
        await active.selectOption('QA initial');
        await action('Chat Interface');
    };
    await importAppearanceTheme(page, { name: 'QA alternate', chat_appearance: { height: 74 } });
    await expandAppearance(drawer, 'Layout');
    await height.fill('87');
    await accountSave();
    expect(await readTheme()).toEqual({ name: 'QA initial' });
    await switchBack();
    await expect(height).toHaveValue('100');
    await expandAppearance(drawer, 'Layout');
    await action('Edit shared defaults');
    await height.fill('83');
    await action('Cards');
    const saved = page.waitForResponse('**/api/themes/save');
    await action('Save changes');
    expect((await saved).ok()).toBe(true);
    await expect(drawer.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    const snapshot = await readTheme();
    expect(snapshot.chat_appearance).toMatchObject({ height: 83, surface: { 3: 'cards' } });
    await height.fill('71');
    await action('Air');
    await switchBack();
    await expect(height).toHaveValue('83');
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'cards');
    await expandAppearance(drawer, 'Layout');
    await height.fill('78');
    await action('Canvas');
    await accountSave();
    expect(await readTheme()).toEqual(snapshot);
    const profile = JSON.parse(await readFile(path.join(dataRoot, 'default-user/settings.json'), 'utf8'));
    expect(profile.power_user.chat_appearance.height).toBe(100);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await waitReady(page);
    await expect(page.locator('body')).toHaveAttribute('data-chat-surface', 'cards');
    await expect(height).toHaveValue('83');
});

test('Chat colors resolve one fill per role, preserve shared text and reset independently on phones', async ({ page }) => {
    test.setTimeout(200_000);
    await seedConversation(page);
    const drawer = await openAppearance(page);
    const action = name => drawer.getByRole('button', { name, exact: true }).click();
    const field = key => drawer.locator('#atelier-' + key);
    const mine = page.locator('#chat > .mes[is_user="true"] .mes_text').last();
    const other = page.locator('#chat > .mes[is_user="false"] .mes_text').last();
    await expandAppearance(drawer, 'Glass');
    await action('Cards');
    await action('Edit shared defaults');
    await drawer.getByText('Theme color defaults', { exact: true }).click();
    for (const id of ['user-mes-blur-tint-color-picker', 'bot-mes-blur-tint-color-picker']) {
        await expect(drawer.locator('#' + id)).toHaveCount(1);
        await drawer.locator('#' + id).evaluate(el => el.dispatchEvent(new CustomEvent('change', { detail: { rgba: 'rgba(0, 0, 0, 0.2)' } })));
    }
    await field('opacity').fill('75');
    await field('ink').fill('#e1e2e3');
    await field('quoteInk').fill('#afcdef');
    await action('Back to Echo · Cards');
    await expect.poll(async () => (await glassSamples(page, ['#chat > .mes:last-child .mes_text']))['#chat > .mes:last-child .mes_text'].tint[3]).toBe(191);
    await expect(other).toHaveCSS('background-image', 'none');
    await drawer.getByText('Message backgrounds', { exact: true }).click();
    await field('personaTint').fill('#112233');
    await field('personaOpacity').fill('48');
    await field('characterTint').fill('#443322');
    await field('characterOpacity').fill('70');
    await expect(mine).toHaveCSS('background-color', 'rgba(17, 34, 51, 0.48)');
    await expect(other).toHaveCSS('background-color', 'rgba(68, 51, 34, 0.7)');
    await field('opacity').fill('0');
    for (const message of [mine, other]) await expect(message).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await action('Reset Panel opacity');
    await field('ink').fill('#fedcba');
    await field('nameInk').fill('#beadcf');
    await field('italicInk').fill('#c0c1c2');
    await expect(other).toHaveCSS('color', 'rgb(254, 220, 186)');
    await expect(other.locator('q')).toHaveCSS('color', 'rgb(175, 205, 239)');
    await expect(other.locator('em')).toHaveCSS('color', 'rgb(192, 193, 194)');
    await expect(page.locator('#chat .name_text').last()).toHaveCSS('color', 'rgb(190, 173, 207)');
    await action('Air');
    await expect(field('tint')).toBeHidden();
    await expect(other).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(other).toHaveCSS('color', 'rgb(225, 226, 227)');
    await action('Cards');
    await saveAppearance(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await waitReady(page);
    await seedConversation(page);
    await openAppearance(page);
    await expandAppearance(drawer, 'Glass');
    await expect(mine).toHaveCSS('background-color', 'rgba(17, 34, 51, 0.48)');
    await expect(other).toHaveCSS('color', 'rgb(254, 220, 186)');
    await action('Reset text colors');
    await expect(other).toHaveCSS('color', 'rgb(225, 226, 227)');
    await expect(mine).toHaveCSS('background-color', 'rgba(17, 34, 51, 0.48)');
    await action('Undo appearance change');
    await expect(other).toHaveCSS('color', 'rgb(254, 220, 186)');
    await action('Reset background colors and opacity');
    await expect(other).toHaveCSS('color', 'rgb(254, 220, 186)');
    await expect(field('opacity')).toHaveValue('75');
    await expect(field('personaOpacity')).toHaveValue('75');
});

test('Chat colors handle old dark lettering and preserve speaker priority and typography', async ({ page }) => {
    await seedConversation(page);
    const drawer = await openAppearance(page);
    await drawer.locator('#chat_display').selectOption('Bubbles');
    await drawer.getByRole('button', { name: 'Cards', exact: true }).click();
    await expandAppearance(drawer, 'Glass');
    const message = page.locator('#chat > .mes:last-child .mes_text');
    const themeText = await message.evaluate(node => getComputedStyle(node).color);
    await page.evaluate(async () => {
        const { power_user } = await import('/scripts/power-user.js');
        power_user.chat_atelier = { styles: { 1: { ink: '#36291f', accent: '#733f31', fontSize: 21, pad: 18 } } };
        (await import('/scripts/chlolirium/moonlit-echoes/src/services/chat-controls.js')).applyChatAppearance(power_user);
    });
    await expect(message).toHaveCSS('color', themeText);
    await expect(drawer.getByText(/Using theme text/)).toBeVisible();
    await drawer.getByRole('button', { name: 'Reset text colors' }).click();
    await expect(message).toHaveCSS('font-size', '21px');
    await expect(drawer.getByText(/Using theme text/)).toBeHidden();
    await drawer.locator('#atelier-ink').fill('#e2e5e6');
    await drawer.locator('#atelier-quoteInk').fill('#ffeecc');
    const speakers = drawer.locator('.chlo-speaker-settings');
    const back = drawer.getByRole('button', { name: 'Back', exact: true });
    const links = drawer.locator('.chlo-speaker-links');
    const open = links.getByRole('button', { name: 'Speaker Styles', exact: true });
    await open.scrollIntoViewIfNeeded();
    const position = await drawer.locator('.chlo-settings-scroll').evaluate(el => el.scrollTop);
    await open.click();
    await expect(speakers.getByLabel('Text color', { exact: true })).toHaveValue('#e2e5e6');
    await speakers.getByLabel('Text color', { exact: true }).fill('#aaccee');
    await speakers.getByLabel('Dialogue color', { exact: true }).fill('#ffccee');
    await expect(message).toHaveCSS('color', 'rgb(170, 204, 238)');
    await expect(message.locator('q')).toHaveCSS('color', 'rgb(255, 204, 238)');
    await back.click();
    await expect(speakers).toBeHidden();
    await expect(open).toBeInViewport();
    expect(await drawer.locator('.chlo-settings-scroll').evaluate(el => el.scrollTop)).toBeCloseTo(position, 0);
    await expect(drawer.locator('#atelier-quoteInk')).toHaveValue('#ffeecc');
    await links.locator('.chlo-speaker-exceptions button').filter({ hasText: 'Dialogue color' }).click();
    await expect(speakers.getByLabel('Dialogue color', { exact: true })).toHaveValue('#ffccee');
    await expect(speakers.locator('input[type=color]:visible')).toHaveCount(3);
    await speakers.getByRole('button', { name: 'Reset Text color', exact: true }).click();
    await expect(message).toHaveCSS('color', 'rgb(226, 229, 230)');
    await expect(speakers.locator('.chlo-speaker-source').first()).toHaveText('Chat');
    await speakers.getByRole('button', { name: 'Reset speaker colors' }).click();
    await expect(message.locator('q')).toHaveCSS('color', 'rgb(255, 238, 204)');
    await expect(message).toHaveCSS('font-size', '21px');

    // A personal dialogue color is easy to miss. Follow the shortcut from
    // Chat on a narrow phone and reset just this color, keeping the name.
    await page.setViewportSize({ width: 320, height: 844 });
    const avatar = await page.evaluate(async () => {
        const { user_avatar } = await import('/scripts/personas.js');
        const { power_user } = await import('/scripts/power-user.js');
        delete power_user.personas[user_avatar];
        return user_avatar;
    });
    await speakers.getByRole('button', { name: 'Persona', exact: true }).click();
    await expect(speakers.getByLabel('Speaker', { exact: true })).toHaveValue(avatar);
    await speakers.getByLabel('Name color', { exact: true }).fill('#eeeeff');
    await speakers.getByLabel('Dialogue color', { exact: true }).fill('#98634a');
    await back.click();
    const shortcut = links.locator('.chlo-speaker-exceptions button').filter({ hasText: 'Dialogue color' });
    await expect(shortcut).toContainText(avatar);
    expect(await links.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await shortcut.click();
    await expect(speakers.getByLabel('Speaker', { exact: true })).toHaveValue(avatar);
    await speakers.getByRole('button', { name: 'Reset Dialogue color', exact: true }).click();
    await expect(speakers.getByLabel('Dialogue color', { exact: true })).toHaveValue('#ffeecc');
    await expect(speakers.getByLabel('Name color', { exact: true })).toHaveValue('#eeeeff');
    await back.click();
    await expect(shortcut).toHaveCount(0);
});

test('Chat colors use only one message fill on every desktop and phone surface', async ({ page }) => {
    test.setTimeout(180_000);
    await seedConversation(page);
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const errors = await page.evaluate(async () => {
            const { changeLook } = await import('/scripts/chlolirium/user-settings/atelier-state.js');
            const select = document.querySelector('#chat_display');
            const errors = [];
            const clear = 'rgba(0, 0, 0, 0)';
            const sheet = document.querySelector('#sheld');
            const pixel = document.createElement('canvas').getContext('2d');
            for (const name of ['Echo', 'Ripple', 'Whisper', 'Veil', 'Hush', 'Tide', 'Bubbles', 'Document']) {
                select.value = [...select.options].find(option => option.label === name).value;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                const novel = name === 'Document';
                for (const surface of novel ? ['canvas'] : ['cards', 'canvas', 'air']) {
                    for (const opacity of [72, 0]) {
                        changeLook({ surface, opacity, glass: true, tint: '#14283c', ink: '#d8e0ef', personaTint: '#aabbcc',
                            personaOpacity: 25, characterTint: '#354251', characterOpacity: 50 });
                        const label = name + ' ' + surface + ' ' + opacity;
                        if (surface === 'canvas') {
                            pixel.clearRect(0, 0, 1, 1);
                            pixel.fillStyle = getComputedStyle(sheet, '::before').backgroundColor;
                            pixel.fillRect(0, 0, 1, 1);
                            const alpha = pixel.getImageData(0, 0, 1, 1).data[3];
                            if (Math.round(alpha * 100 / 255) !== opacity) errors.push([label, 'sheet', alpha]);
                        }
                        for (const turn of [...document.querySelectorAll('#chat > .mes')].slice(-2)) {
                            const mine = turn.getAttribute('is_user') === 'true';
                            const body = turn.querySelector('.mes_text');
                            const panel = ['Echo', 'Bubbles'].includes(name) ? body : name === 'Tide' ? body.querySelector('p') ?? body : turn;
                            const expected = surface === 'air' || novel || !opacity ? clear
                                : mine ? 'rgba(170, 187, 204, 0.25)' : 'rgba(53, 66, 81, 0.5)';
                            const actual = getComputedStyle(panel);
                            if (actual.backgroundImage !== 'none' || actual.backgroundColor !== expected) {
                                errors.push([label, mine, actual.backgroundImage, actual.backgroundColor, expected]);
                            }
                            if (getComputedStyle(body).color !== 'rgb(216, 224, 239)') errors.push([label, 'text', getComputedStyle(body).color]);
                        }
                    }
                }
            }
            return errors;
        });
        expect(errors, 'Colors at ' + width).toEqual([]);
    }
});

test('connection parameters stay with their source and the preset owns the output limit', async ({ page }) => {
    const data = await page.evaluate(async () => {
        const { getAdditionalParameters, setAdditionalParameters, applyOpenAITokenLimit, oai_settings } = await import('/scripts/openai.js');
        const { SlashCommandParser } = await import('/scripts/slash-commands/SlashCommandParser.js');
        const command = SlashCommandParser.commands['additional-parameters'];
        const source = oai_settings.chat_completion_source;
        const old = getAdditionalParameters();
        const other = source === 'openai' ? 'claude' : 'openai';
        const before = getAdditionalParameters(oai_settings, other);
        await command.callback({ include_body: 'temperature: 0.21' }, '');
        const saved = await command.callback({}, '');
        await command.callback({ force: 'true' }, '');
        const cleared = await command.callback({}, '');
        await command.callback({}, saved);
        const same = JSON.stringify(before) === JSON.stringify(getAdditionalParameters(oai_settings, other));
        const active = getAdditionalParameters().include_body;
        setAdditionalParameters(old);
        const requests = [['openai', 'gpt-6.1-sol'], ['openai', 'gpt-4o'], ['openrouter', 'openai/gpt-6.1-terra']].map(([chat_completion_source, model]) => {
            const payload = { model, chat_completion_source, max_tokens: 1749 };
            applyOpenAITokenLimit(payload, 1749);
            return [payload.max_tokens ?? null, payload.max_completion_tokens ?? null];
        });
        return { requests, active, same, cleared, buttons: document.querySelectorAll('#customize_additional_parameters').length };
    });
    expect(data).toEqual({ requests: [[null, 1749], [1749, null], [1749, null]], active: 'temperature: 0.21', same: true, cleared: '', buttons: 1 });
});
