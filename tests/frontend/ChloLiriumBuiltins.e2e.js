import { dismissTool, openDefaultChat, openTool, showMessageBar } from './frontent-test-utils.js';
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, copyFile, appendFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const pageErrors = new WeakMap();
let dataRoot, server, url, initialSettings;
let serverLog = '';
test.use({ video: 'off' });

test.beforeAll(async () => {
    test.setTimeout(60000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlolirium-native-'));
    const user = path.join(dataRoot, 'default-user');
    await mkdir(user, { recursive: true });
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.main_api = 'textgenerationwebui';
    settings.power_user.smooth_streaming = true;
    settings.extension_settings.connectionManager = {
        selectedProfile: 'legacy',
        profiles: [{ id: 'legacy', mode: 'tc', name: 'Legacy Local', api: 'koboldcpp' }],
    };
    settings.firstRun = false;
    const { integratedFeatures } = await import('../../public/scripts/chlolirium/legacy-extensions.js');
    settings.extension_settings.disabledExtensions = integratedFeatures.flatMap(f => [f.id, `third-party/${f.folders[0]}`]);
    settings.extension_settings.chloliriumBuiltinsMigrated = integratedFeatures.map(f => f.id);
    settings.extension_settings.SillyTavernMoonlitEchoesTheme = {
        enabled: true,
        activePreset: 'Courtyard QA',
        chloTopBarBlur: '0',
        chloLeftRailBlur: '20',
        chloLeftRailTint: 'rgba(26, 23, 22, 0.58)',
        presets: { 'Courtyard QA': { customThemeColor: 'rgba(174, 149, 149, 1)', customTopBarColor: 'rgba(30, 30, 30, 0.5)', rawCustomCss: ':root { --qa-preserved-css: 1; }' } },
    };
    initialSettings = JSON.stringify(settings);
    await writeFile(path.join(user, 'settings.json'), initialSettings);
    await mkdir(path.join(user, 'worlds'), { recursive: true });
    const harborEntry = { uid: 0, comment: 'Harbor district', key: ['harbor'], content: 'Ships dock beneath the lanterns.', position: 4, role: 1, depth: 2, order: 87, probability: 40, useProbability: true, extensions: { preserveMe: true } };
    await writeFile(path.join(user, 'worlds', 'City notes.json'), JSON.stringify({
        entries: {
            0: harborEntry,
            1: { uid: 1, comment: 'Bell tower', key: ['bell'], content: 'The bell rings once an hour.', order: 40, disable: true },
        },
        originalData: { entries: [{ uid: 0, comment: harborEntry.comment, content: harborEntry.content, extensions: { preserveMe: true } }] },
    }));
    await writeFile(path.join(user, 'worlds', 'Travel notes.json'), JSON.stringify({ entries: {} }));
    await writeFile(path.join(user, 'worlds', 'QA Ledger.json'), JSON.stringify({
        entries: { 0: { uid: 0, comment: 'Blue hinge', key: ['blue hinge'], keysecondary: [], content: 'The blue hinge locks at dusk.', order: 100, position: 0 } },
    }));
    await mkdir(path.join(user, 'User Avatars'), { recursive: true });
    await copyFile(path.join(root, 'default/content/user-default.png'), path.join(user, 'User Avatars/qa-second.png'));
    // Installed originals remain untouched; none may execute alongside core.
    for (const feature of integratedFeatures) {
        const legacy = path.join(user, 'extensions', feature.folders[0]);
        await mkdir(legacy, { recursive: true });
        await writeFile(path.join(legacy, 'manifest.json'), JSON.stringify({ display_name: feature.titles[0], js: 'index.js', loading_order: 65 }));
        await writeFile(path.join(legacy, 'index.js'), 'throw new Error("Duplicate standalone copy executed");');
    }
    const fixture = path.join(user, 'extensions', 'drawer-fixture');
    await mkdir(fixture, { recursive: true });
    await writeFile(path.join(fixture, 'manifest.json'), JSON.stringify({ display_name: 'Drawer Fixture', js: 'index.js', loading_order: 90, version: '1.0.0' }));
    await writeFile(path.join(fixture, 'index.js'), 'export {};');
    const port = 19000 + Math.floor(Math.random() * 10000);
    url = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, ['server.js', '--dataRoot', dataRoot, '--port', String(port), '--browserLaunchEnabled', 'false', '--listen', 'false'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', chunk => serverLog += chunk);
    server.stderr.on('data', chunk => serverLog += chunk);
    for (let i = 0; i < 400; i++) {
        try { if ((await fetch(url)).ok) return; } catch { /* Server is starting. */ }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`Server did not start: ${serverLog.slice(-2000)}`);
});

test.afterAll(async () => {
    if (server && server.exitCode === null) {
        const stopped = new Promise(resolve => server.once('exit', resolve));
        server.kill('SIGTERM');
        await stopped;
    }
    if (dataRoot) await rm(dataRoot, { recursive: true, force: true });
});

test.beforeEach(async ({ page }) => {
    pageErrors.set(page, []);
    page.on('pageerror', error => pageErrors.get(page).push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => !document.getElementById('preloader'), { timeout: 30000 });
    await page.waitForFunction(async () => (await import('/script.js')).settingsReady);
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.evaluate(() => document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click()));
    await page.locator('#rn-left-rail').waitFor({ state: 'attached' });
    await page.locator('#cts-customTopBarColor-text').waitFor({ state: 'attached' });
});

test.afterEach(async ({ page }) => {
    expect(pageErrors.get(page), 'Unexpected browser errors').toEqual([]);
});

test('phone links and secondary controls share the desktop navigation artwork', async ({ page }) => {
    const artwork = {
        aiconfig: 'ai-response-configuration', api: 'api-connection', formatting: 'ai-response-formatting',
        worldinfo: 'world-info', usersettings: 'user-settings', backgrounds: 'backgrounds', regex: 'regex',
        extensions: 'extensions', memory: 'memory', damon: 'damon', quickreplies: 'quick-replies',
    };
    const check = async (selector, file, pseudo = '::before') => {
        const icon = page.locator(selector);
        await expect(icon, selector).toHaveCount(1);
        const mask = await icon.evaluate((el, part) => getComputedStyle(el, part).maskImage, pseudo);
        expect(mask, selector).toContain('/courtyard/assets/icons/' + file + '.svg');
    };
    for (const [key, file] of Object.entries(artwork)) {
        await check(`[data-rn-key="${key}"] .rn-native-visual`, file);
    }
    await check('#chlo-memory-button .drawer-icon', 'memory');
    await check('#chlo-damon-button .drawer-icon', 'damon');
    await check('.homePrivate > i', 'damon');
    await check('#extensionTopBarToggleConnectionProfiles > i', 'api-connection');
    await check('#world_button', 'world-info');
    await check('#avatar_controls .chat_lorebook_button', 'world-info');
    await check('#persona_lore_button .rpp-action-icon', 'world-info');
    await check('#char_connections_button', 'persona-management');
    await check('#onboarding_template .onboarding code > .fa-face-smile', 'persona-management');
    await check('#regex-drawer-button .chlo-regex-icon', 'regex');
    await check('#addEmojiButton .chlo-emoji-icon', 'emoji-picker', null);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.cm-menu').click();
    for (const [key, file] of Object.entries(artwork)) {
        await check(`.cm-links [data-tool="${key}"] > i`, file);
    }
    await check('.cm-links [data-manager="characters"] > i', 'character-management');
    await check('.cm-links [data-manager="personas"] > i', 'persona-management');
    await check('#addEmojiButton .chlo-emoji-icon', 'emoji-picker', null);
});

test('core features load with all old extension boxes unchecked and retain settings without extension entries', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const result = await page.evaluate(async () => {
        const { extensionNames } = await import('/scripts/extensions.js');
        const s = SillyTavern.getContext().extensionSettings.SillyTavernMoonlitEchoesTheme;
        return {
            names: extensionNames.filter(name => name.startsWith('chlo-')),
            duplicate: extensionNames.includes('third-party/SillyTavern-MoonlitCourtyardSuit'),
            activePreset: s.activePreset,
            color: getComputedStyle(document.documentElement).getPropertyValue('--customThemeColor').trim(),
            rawCss: getComputedStyle(document.documentElement).getPropertyValue('--qa-preserved-css').trim(),
        };
    });
    expect(result.names).toHaveLength(0);
    expect(result.duplicate).toBe(false);
    expect(result.activePreset).toBe('Courtyard QA');
    expect(result.color).toBe('rgba(174, 149, 149, 1)');
    expect(result.rawCss).toBe('1');
    await expect(page.locator('#quickPersona')).toHaveCount(1);
    await expect(page.locator('#addEmojiButton')).toHaveCount(1);
    await expect(page.locator('#user-settings-block #cts-customTopBarColor-text')).toHaveCount(1);
    await expect(page.locator('#openai_api-presets #ChatCompletionTabs-enabled')).toHaveCount(1);
    await expect(page.locator('#extensions_settings2 #cts-customTopBarColor-text')).toHaveCount(0);
    const native = await page.evaluate(async () => {
        const { initChloLirium } = await import('/scripts/chlolirium/index.js');
        await initChloLirium();
        await initChloLirium();
        const settings = SillyTavern.getContext().extensionSettings;
        return {
            obsoleteFlags: settings.disabledExtensions.filter(name => name.startsWith('chlo-')),
            marker: settings.chloliriumBuiltinsMigrated,
            extensionResources: performance.getEntriesByType('resource').map(r => r.name).filter(name => /\/scripts\/extensions\/chlo-/.test(name)),
        };
    });
    expect(native.obsoleteFlags).toEqual([]);
    expect(native.marker).toBeUndefined();
    expect(native.extensionResources).toEqual([]);
    await expect(page.locator('#quickPersona')).toHaveCount(1);
    for (const name of ['SillyTavern-MoonlitEchoesTheme', 'SillyTavern-MoonlitCourtyardSuit', 'SillyTavern-ChatCompletionTabs', 'SillyTavern-IdentitySwitch', 'Extension-EmojiPicker', 'Extension-QuickPersona']) {
        expect(await readFile(path.join(dataRoot, 'default-user/extensions', name, 'index.js'), 'utf8')).toContain('Duplicate standalone copy executed');
    }
    expect(errors).toEqual([]);
});

test('all native interface features work when the entire extension system is disabled', async ({ page }) => {
    await page.route('**/api/settings/get', async route => {
        const response = await route.fetch();
        const data = await response.json();
        data.enable_extensions = false;
        await route.fulfill({ response, json: data });
    });
    await page.reload();
    await page.waitForFunction(() => !document.getElementById('preloader'));
    await page.locator('#rn-left-rail').waitFor();
    await expect(page.locator('#quickPersona')).toHaveCount(1);
    await expect(page.locator('#openai-tab-btn-prompts')).toBeAttached();
    await expect(page.locator('#user-settings-block #cts-customTopBarColor-text')).toBeAttached();
    await expect(page.locator('#persona-management-button > .stis--identity-toggle')).toHaveCount(1);
    await expect(page.locator('#chlo-quick-replies-drawer')).toBeAttached();
    await expect(page.locator('#extensionTopBar')).toHaveCount(1);
    await expect(page.locator('#rn-top-worldinfo .chlo-lore-trigger')).toBeVisible();
    expect(await page.evaluate(async () => (await import('/scripts/extensions.js')).extensionNames)).toEqual([]);
    await showMessageBar(page);
    await page.locator('#quickPersona').click();
    await expect(page.locator('#quickPersonaMenu')).toBeVisible();
    await page.locator('#addEmojiButton').click();
    await expect(page.locator('#chlo-emoji-panel').getByRole('searchbox')).toBeVisible();
    await page.locator('[data-rn-key="api"]').click();
    const connections = page.getByRole('region', { name: 'API Connections' });
    await expect(connections.getByLabel('Chat Completion Source')).toBeVisible();
    await expect(connections.locator('#chlo-connection-profiles')).toBeHidden();
});

test('native settings stay inside the left drawer and extensions omit integrated features', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-rn-key="usersettings"]').click();
    const drawer = page.locator('#user-settings-block');
    await expect(drawer).toHaveClass(/openDrawer/);
    await drawer.getByRole('button', { name: /^Interface Theme/ }).click();
    await drawer.getByRole('button', { name: /^Theme & Colors/ }).click();
    await drawer.getByText('Top bar', { exact: true }).click();
    await expect(drawer.locator('#cts-customTopBarColor-text')).toBeVisible();
    const rail = await page.locator('#rn-left-rail').boundingBox();
    const box = await drawer.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(rail.x + rail.width);
    await page.locator('[data-rn-key="extensions"]').click();
    await page.locator('#chlo-extensions-manage').click();
    const manager = page.locator('.extensions_info');
    await expect(manager).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    const installed = manager.getByRole('checkbox', { name: 'Drawer Fixture' });
    await expect(installed).toBeChecked();
    await installed.uncheck();
    await expect(manager.getByRole('button', { name: 'Apply and reload' })).toBeVisible();
    await page.getByRole('button', { name: 'Built-in', exact: true }).click();
    await expect(installed).toBeHidden();
    await expect(manager.getByRole('checkbox', { name: 'Summarize' })).toBeChecked();
    await expect(manager.getByRole('checkbox', { name: 'Quick Replies', exact: true })).toHaveCount(0);
    await manager.getByRole('button', { name: 'Discard changes' }).click();
    await page.getByRole('button', { name: 'Installed', exact: true }).click();
    await expect(installed).toBeChecked();
    const names = await manager.locator('.extension_block').allTextContents();
    expect(names.length).toBeGreaterThan(0);
    expect(names.some(name => /Moonlit|Identity Switch|Chat Completion Tabs|Emoji Picker|Quick Persona/.test(name))).toBe(false);
});

test('Extensions turns off Vector Storage once and honors a later opt-in across reloads', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const drawer = page.locator('#rm_extensions_block');
    const toggle = drawer.getByRole('checkbox', { name: 'Vector Storage', exact: true });
    const configure = drawer.getByRole('button', { name: 'Settings for Vector Storage' });
    async function openBuiltins() {
        await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
        await page.locator('#rn-left-rail [data-rn-key="extensions"]').click();
        await expect(drawer.locator('.chlo-extensions-main').getByText('Vector Storage')).toHaveCount(0);
        await drawer.getByRole('button', { name: 'Manage extensions' }).click();
        await drawer.getByRole('button', { name: 'Built-in', exact: true }).click();
    }

    // Simulate an upgraded profile with file retrieval previously turned on.
    await page.evaluate(async () => {
        const { extension_settings } = await import('/scripts/extensions.js');
        delete extension_settings.chloVectorStorageMigrated;
        extension_settings.disabledExtensions = extension_settings.disabledExtensions.filter(name => name !== 'vectors');
        extension_settings.vectors = { enabled_files: true, chunk_size_db: 3200 };
        await (await import('/script.js')).saveSettings();
    });
    await page.reload();
    await openBuiltins();
    await expect(toggle).not.toBeChecked();
    await expect(configure).toHaveCount(0);
    expect(await page.evaluate(() => typeof window.vectors_rearrangeChat)).toBe('undefined');
    const filePrompt = () => page.evaluate(async () => {
        const { SlashCommandParser } = await import('/scripts/slash-commands/SlashCommandParser.js');
        return Boolean(SlashCommandParser.commands['vector-files-prompt']);
    });
    expect(await filePrompt()).toBe(false);
    await toggle.check();
    await Promise.all([page.waitForEvent('load'), drawer.getByRole('button', { name: 'Apply and reload' }).click()]);
    await openBuiltins();
    await expect(toggle).toBeChecked();
    expect(await filePrompt()).toBe(true);
    await configure.click();
    await expect(drawer.locator('#vectors_source')).toBeVisible();
    await expect(drawer.locator('#vectors_enabled_files')).toBeChecked();
    await expect(drawer.locator('#vectors_chunk_size_db')).toHaveValue('3200');
    await drawer.getByRole('button', { name: 'Back to extensions' }).click();
    await expect(toggle).toBeVisible();
});

test('Extensions keeps working settings in one drawer and discovers late extension panels', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    const drawer = page.locator('#rm_extensions_block');
    const rail = page.locator('#rn-left-rail');
    const launcher = rail.locator('[data-rn-key="extensions"]');
    const detail = drawer.locator('#chlo-extensions-inspector');
    const back = detail.getByRole('button', { name: 'Back to extensions' });
    const chat = page.locator('#sheld');
    const centeredChat = await chat.boundingBox();
    await rail.locator('[data-rn-key="api"]').click();
    const apiDrawer = page.locator('#rm_api_block');
    await expect(apiDrawer).toHaveClass(/openDrawer/);
    const normalWidth = (await apiDrawer.boundingBox()).width;
    await launcher.click();
    await expect(launcher).toHaveAttribute('aria-expanded', 'true');
    await expect(detail).toBeHidden();
    expect((await chat.boundingBox()).x).toBeCloseTo(centeredChat.x, 0);
    expect((await chat.boundingBox()).width).toBeCloseTo(centeredChat.width, 0);
    expect((await drawer.boundingBox()).width).toBeCloseTo(normalWidth, 0);
    await expect(drawer.getByRole('button', { name: 'Image Generation', exact: true })).toBeHidden();

    await page.evaluate(() => {
        const lazy = document.createElement('div');
        lazy.id = 'extension_settings_GuidedGenerations-Extension';
        document.getElementById('extensions_settings').append(lazy);
        requestAnimationFrame(() => {
            lazy.innerHTML = `<div class="GuidedGenerations-Extension-settingslist"><div class="inline-drawer">
                <div class="inline-drawer-header inline-drawer-toggle"><b>Guided Generations Settings</b><span>v1.7.8</span></div>
                <div class="inline-drawer-content"><label>Draft hint <input value="Original"></label></div>
            </div></div>`;
        });
    });
    const guided = drawer.getByRole('button', { name: 'Guided Generations Settings' });
    await expect(drawer.locator('#chlo-extensions-list button').first()).toHaveText('Guided Generations Settings');
    const search = drawer.getByRole('searchbox');
    for (const query of ['memory', 'story memory', 'recall']) {
        await search.fill(query);
        await expect(drawer.getByText('No matching extensions.')).toBeVisible();
    }
    await search.fill('vector');
    await expect(guided).toBeHidden();
    await expect(drawer.getByText('No matching extensions.')).toBeVisible();
    await search.clear();
    await guided.click();
    const hint = drawer.getByRole('textbox', { name: 'Draft hint' });
    await hint.fill('Kept while switching');
    await back.click();
    await expect(guided).toBeFocused();
    await drawer.getByRole('button', { name: 'Manage extensions' }).click();
    await detail.getByRole('button', { name: 'Built-in', exact: true }).click();
    const summarize = detail.getByRole('button', { name: 'Settings for Summarize', exact: true });
    await summarize.click();
    await expect(hint).toBeHidden();
    const railEdge = await rail.evaluate(el => el.getBoundingClientRect().right);
    await expect(drawer.locator('.chlo-extensions-main')).toBeHidden();
    const drawerBounds = await drawer.boundingBox();
    expect(drawerBounds.width).toBeCloseTo(normalWidth, 0);
    expect(drawerBounds.x).toBeGreaterThanOrEqual(railEdge - 1);
    expect((await chat.boundingBox()).x).toBeCloseTo(centeredChat.x, 0);

    await expect(detail.getByRole('heading', { name: 'Summarize' })).toBeVisible();
    await expect(detail.locator('#memory_settings > .inline-drawer > .inline-drawer-header')).toBeHidden();
    await expect(detail.locator('#summary_source')).toBeVisible();
    await detail.getByRole('button', { name: 'Open summary in a floating window' }).click();
    await expect(page.locator('#summaryExtensionPopout #memory_contents')).toBeVisible();
    await page.locator('#summaryExtensionPopoutClose').click();
    await expect(page.locator('#summaryExtensionPopout')).toHaveCount(0);
    // The floating window is outside the drawer. Clicking it dismisses the drawer as usual.
    await expect(launcher).toHaveAttribute('aria-expanded', 'false');
    await launcher.click();
    await drawer.getByRole('button', { name: 'Manage extensions' }).click();
    await summarize.click();
    await expect(detail.locator('#memory_contents')).toBeVisible();

    await back.click();
    await expect(summarize).toBeVisible();
    await back.click();
    await guided.click();
    await expect(hint).toHaveValue('Kept while switching');
    await page.evaluate(() => document.getElementById('extension_settings_GuidedGenerations-Extension').remove());
    await expect(detail).toBeHidden();
    await expect(search).toBeHidden();
    expect((await chat.boundingBox()).x).toBeCloseTo(centeredChat.x, 0);
    await page.keyboard.press('Escape');
    await expect(launcher).toBeFocused();
    await expect(launcher).toHaveAttribute('aria-expanded', 'false');
});

for (const width of [1920, 390]) {
    test(`Drawer switches slide one at a time and the last click wins at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        const panels = {
            extensions: 'rm_extensions_block', memory: 'chlo-workspace', damon: 'damon-settings',
            quickreplies: 'chlo-quick-replies-drawer', api: 'rm_api_block',
        };
        const compact = {
            extensions: '#extensions-settings-button > .drawer-toggle', memory: '#chlo-memory-button > button',
            damon: '#chlo-damon-button > button', quickreplies: '#chlo-quick-replies-button > .drawer-toggle',
            api: '#sys-settings-button > .drawer-toggle',
        };
        // Exercise rapid programmatic switches even while the phone tray is retracted.
        const launch = key => width === 390
            ? page.locator(compact[key]).evaluate(toggle => toggle.click())
            : page.locator(`#rn-left-rail [data-rn-key="${key}"]`).click();
        const open = page.locator('.drawer-content.openDrawer, #chlo-workspace.open, #damon-settings.open');
        await page.evaluate(() => {
            document.body.classList.remove('reduced-motion');
            document.body.style.setProperty('--animation-duration', '120ms');
            window.slides = [];
            document.addEventListener('transitionrun', event => {
                if (event.propertyName !== 'transform' || !event.target.matches('.drawer-content, #chlo-workspace, #damon-settings')) return;
                const visible = [...document.querySelectorAll('.drawer-content, #chlo-workspace, #damon-settings')].filter(el => el.getClientRects().length);
                window.slides.push([event.target.id, visible.map(el => el.id)]);
            });
        });
        let previous;
        for (const key of ['extensions', 'memory', 'extensions', 'damon', 'quickreplies', 'damon', 'memory', 'api']) {
            await launch(key);
            await expect(open).toHaveCount(1);
            await expect(open).toHaveId(panels[key]);
            const expected = [...(previous ? [previous] : []), panels[key]].map(id => [id, [id]]);
            await expect.poll(() => page.evaluate(() => window.slides)).toEqual(expected);
            await open.evaluate(el => Promise.all(el.getAnimations().map(anim => anim.finished)));
            await page.evaluate(() => { window.slides = []; });
            previous = panels[key];
        }

        // All three requests land before the outgoing API drawer finishes sliding.
        await page.evaluate(() => {
            document.querySelector('#extensions-settings-button > .drawer-toggle').click();
            document.querySelector('#chlo-memory-button > button').click();
            document.querySelector('#chlo-quick-replies-button > .drawer-toggle').click();
        });
        await expect(open).toHaveId(panels.quickreplies);
        await expect.poll(() => page.evaluate(() => window.slides)).toEqual([
            [panels.api, [panels.api]], [panels.quickreplies, [panels.quickreplies]],
        ]);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await launch('memory');
        await expect(open).toHaveId(panels.memory);
        await launch('memory');
        await expect(open).toHaveCount(0);
    });

    test(`Extensions opens core tools in place and Memory has a dedicated icon at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const drawer = page.locator('#rm_extensions_block');
        const main = drawer.locator('.chlo-extensions-main');
        const detail = drawer.locator('#chlo-extensions-inspector');
        const back = detail.getByRole('button', { name: 'Back to extensions' });
        await openTool(page, 'extensions');
        await expect(main).toBeVisible();
        const initialWidth = (await drawer.boundingBox()).width;
        await expect(main.locator('.chlo-extension-row:visible')).toHaveText([
            'Edit with instructions', 'Guided Generations', 'Story Tracker', 'Manage extensions',
        ]);
        await expect(main.getByRole('searchbox')).toBeHidden();
        const memory = page.locator(width === 390 ? '#chlo-memory-button > button' : '#rn-left-rail [data-rn-key="memory"]');
        const tools = [
            ['Edit with instructions', '#chlo-chat-editor[open] [data-part="unavailable"]'],
            ['Guided Generations', '#chlo-guided-generations[open] .chlo-gg-settings summary'],
            ['Story Tracker', '#story_tracker_container input[type="checkbox"]'],
        ];
        for (const [name, content] of tools) {
            const row = main.getByRole('button', { name, exact: true });
            await row.click();
            await expect(main).toBeHidden();
            await expect(detail.getByRole('heading', { name, exact: true })).toBeVisible();
            await expect(detail.locator(content).first()).toBeVisible();
            await expect(page.locator('dialog:modal')).toHaveCount(0);
            expect((await drawer.boundingBox()).width).toBeCloseTo(initialWidth, 0);
            if (name === 'Edit with instructions') {
                // A tool can veto leaving while it saves a review.
                await detail.locator('#chlo-chat-editor').evaluate(dialog => {
                    dialog.addEventListener('cancel', event => event.preventDefault(), { once: true });
                });
                if (width === 390) await page.mouse.click(375, 420);
                else await memory.click();
                await expect(drawer).toHaveClass(/openDrawer/);
                await expect(page.locator('#chlo-workspace')).toBeHidden();
            }
            if (name === 'Guided Generations') {
                const tabs = detail.locator('.chlo-gg-tabs button');
                await expect(tabs).toHaveText(['Generation', 'Persistent guides', 'Tools', 'Settings']);
                await expect(tabs.last()).toHaveAttribute('aria-pressed', 'true');
                await detail.getByText('Connections and presets', { exact: true }).click();
                const tokens = detail.getByRole('spinbutton', { name: 'Helper response tokens' });
                await expect(tokens).toBeVisible();
                await expect(tokens).not.toHaveCSS('background-color', 'rgb(255, 255, 255)');
                await expect(tokens).toHaveCSS('text-shadow', 'none');
                await expect(tokens).toHaveCSS('box-shadow', 'none');
                await expect(tokens).toBeInViewport({ ratio: 1 });
                await tokens.fill('2048');
                await detail.getByText('Prompt templates', { exact: true }).click();
                const templates = detail.locator('details').filter({ has: page.getByText('Prompt templates', { exact: true }) });
                await templates.getByText('Clothes', { exact: true }).click();
                const depth = templates.getByRole('spinbutton', { name: 'Injection depth' }).first();
                await expect(depth).toBeVisible();
                await expect(depth).toHaveCSS('background-color', await tokens.evaluate(input => getComputedStyle(input).backgroundColor));
                await expect(depth).toHaveCSS('text-shadow', 'none');
                await tabs.first().click();
                await expect(detail.getByRole('button', { name: 'Guided Swipe', exact: true })).toBeVisible();
                await tabs.last().click();
                await expect(tokens).toHaveValue('2048');
                await page.keyboard.press('Escape');
            } else {
                await back.click();
            }
            await expect(row).toBeFocused();
            await expect(detail).toBeHidden();
        }
        await expect(memory).toHaveCount(1);
        await openTool(page, 'memory');
        await expect(drawer).toBeHidden();
        const workspace = page.locator('#chlo-workspace');
        await workspace.getByRole('button', { name: 'Library', exact: true }).click();
        for (const name of ['Search history', 'Story Memory']) {
            await workspace.getByRole('button', { name, exact: true }).click();
            await expect(workspace.getByRole('dialog', { name, exact: true })).toBeVisible();
            await expect(page.locator('dialog:modal')).toHaveCount(0);
            await workspace.locator('[data-mw=library]').click();
        }
        await workspace.locator('[data-mw=close]').click();
        await expect(workspace).toBeHidden();
        await expect(memory).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#chlo-guided-generations')).toHaveCount(1);
    });
}

test('Extensions hides optional tools and legacy connections on narrow screens until requested', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const drawer = page.locator('#rm_extensions_block');
    await openTool(page, 'extensions');
    const main = drawer.locator('.chlo-extensions-main');
    const inspector = drawer.locator('#chlo-extensions-inspector');
    const back = inspector.getByRole('button', { name: 'Back to extensions' });
    await main.getByRole('button', { name: 'Manage extensions' }).click();
    await expect(main).toBeHidden();
    await expect(inspector.getByRole('heading', { name: 'Manage extensions' })).toBeVisible();
    await expect(inspector.getByRole('button', { name: 'Install extension' })).toBeVisible();
    const extras = inspector.locator('.chlo-extensions-legacy');
    await expect(extras.locator('#extensions_api_key')).toBeHidden();
    await inspector.getByRole('button', { name: 'Legacy', exact: true }).click();
    await expect(extras.getByLabel('Extras API URL')).toHaveValue(/localhost:5100/);
    await expect(extras.getByLabel('Extras API key (optional)')).toBeVisible();
    await inspector.getByRole('button', { name: 'Built-in', exact: true }).click();

    await inspector.getByRole('button', { name: 'Settings for Image Generation', exact: true }).click();
    await expect(inspector.getByRole('heading', { name: 'Image Generation', exact: true })).toBeVisible();
    await expect(inspector.getByText('Image Prompt Templates', { exact: true })).toBeVisible();
    await expect(inspector.locator('#sd_prompt_templates')).toBeHidden();
    await expect(inspector.locator('#sd_refine_mode')).toBeVisible();
    await back.click();
    await inspector.getByRole('button', { name: 'Settings for Character Expressions', exact: true }).click();
    await expect(inspector.locator('#expressions_container .expression_settings')).toBeVisible();
    await back.click();
    await back.click();
    await expect(main).toBeVisible();
    await expect(inspector).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('API Connections docks beside chat and keeps profiles and provider controls working', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await openDefaultChat(page);
    let fakeKeySaved = false;
    await page.route('**/api/settings/save', route => route.fulfill({ status: 200 }));
    await page.route('**/api/secrets/write', async route => {
        fakeKeySaved = true;
        await route.fulfill({ json: { id: 'qa-openrouter-key' } });
    });
    await page.route('**/api/secrets/read', route => route.fulfill({
        json: fakeKeySaved ? { api_key_openrouter: [{ id: 'qa-openrouter-key', label: 'QA key', active: true }] } : {},
    }));
    await page.route('**/api/backends/chat-completions/status', route => route.fulfill({
        json: { data: [{ id: 'qa/test-model', name: 'Test model' }] },
    }));
    const launcher = page.locator('[data-rn-key="api"]');
    const drawer = page.locator('#rm_api_block');
    await launcher.click();
    await expect(launcher).toHaveAttribute('aria-expanded', 'true');

    const rail = await page.locator('#rn-left-rail').boundingBox();
    const chat = await page.locator('#sheld').boundingBox();
    await expect.poll(async () => (await drawer.boundingBox())?.x).toBeGreaterThanOrEqual(rail.x + rail.width - 1);
    const box = await drawer.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(chat.x + 1);

    const profiles = drawer.getByLabel('Connection Profile', { exact: true });
    await expect(profiles).toBeVisible();
    await drawer.getByLabel('Chat Completion Source').selectOption('openrouter');
    const key = drawer.locator('#api_key_openrouter');
    await expect(key).toBeVisible();
    await expect(drawer.locator('#model_openrouter_select + .select2-container, #model_openrouter_select:not(.select2-hidden-accessible)')).toBeVisible();

    const routing = drawer.getByText('Model routing', { exact: true });
    const fallbacks = drawer.locator('#openrouter_allow_fallbacks');
    await expect(fallbacks).toBeHidden();
    await routing.click();
    const useFallbacks = !(await fallbacks.isChecked());
    await fallbacks.setChecked(useFallbacks);
    expect(await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.openrouter_allow_fallbacks)).toBe(useFallbacks);

    await drawer.getByText('Prompt formatting', { exact: true }).click();
    await drawer.locator('#custom_prompt_post_processing').selectOption('strict');
    expect(await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.custom_prompt_post_processing)).toBe('strict');

    await key.fill('fake-local-qa-key');
    const statusRequest = page.waitForRequest('**/api/backends/chat-completions/status');
    await drawer.getByRole('button', { name: 'Connect', exact: true }).click();
    expect((await statusRequest).postDataJSON().chat_completion_source).toBe('openrouter');
    await expect(key).toHaveValue('');
    await expect(drawer.locator('#openai_api .online_status_indicator')).toHaveClass(/success/);

    await drawer.getByText('Manage profiles', { exact: true }).click();
    await expect(drawer.getByRole('button', { name: 'Update', exact: true })).toBeDisabled();
    await drawer.getByRole('button', { name: 'New', exact: true }).click();
    const createDialog = page.locator('dialog[open]');
    await createDialog.locator('.popup-input').fill('Drawer QA');
    await createDialog.locator('.popup-button-ok').click();
    await expect(profiles.locator('option:checked')).toHaveText('Drawer QA');
    await expect(drawer.getByRole('button', { name: 'Update', exact: true })).toBeEnabled();
    await profiles.selectOption('');
    await drawer.getByLabel('Chat Completion Source').selectOption('claude');
    await expect(drawer.locator('#api_key_claude')).toBeVisible();
    await expect(routing).toBeHidden();
    await profiles.selectOption({ label: 'Drawer QA' });
    await expect(drawer.getByLabel('Chat Completion Source')).toHaveValue('openrouter');
    await expect(key).toBeVisible();

    await drawer.getByRole('button', { name: 'Close API Connections' }).click();
    await expect(drawer).toBeHidden();
    await expect(launcher).toBeFocused();
});

// Both viewports use the same test server. Start each with the original profile
// before the shared navigation hook runs, then exercise the actual save/reload.
const profileTest = test.extend({
    page: async ({ page }, use) => {
        await page.route('**/api/settings/get', async route => {
            const response = await route.fetch();
            await route.fulfill({ response, json: { ...await response.json(), settings: initialSettings } });
        }, { times: 1 });
        await use(page);
    },
});

for (const width of [1920, 390]) {
    profileTest(`OpenRouter connection profiles restore provider routing at ${width}px`, async ({ page }) => {
        test.setTimeout(90000);
        await page.setViewportSize({ width, height: 900 });
        let savedSettings;
        await page.route('**/api/settings/save', async route => {
            savedSettings = route.request().postDataJSON();
            await route.fulfill({ status: 200 });
        });
        await page.route('**/api/settings/get', async route => {
            const response = await route.fetch();
            await route.fulfill({ response, json: { ...await response.json(), settings: JSON.stringify(savedSettings) } });
        });
        await page.route('**/api/secrets/write', route => route.fulfill({ json: { id: 'routing-qa-key' } }));
        await page.route('**/api/secrets/read', route => route.fulfill({
            json: { api_key_openrouter: [{ id: 'routing-qa-key', label: 'QA key', active: true }] },
        }));
        await page.route('**/api/backends/chat-completions/status', route => route.fulfill({
            json: { data: [{ id: 'qa/google', name: 'Google QA' }, { id: 'qa/automatic', name: 'Automatic QA' }] },
        }));
        const preferred = ['Google AI Studio', 'Google'];
        await page.route('**/api/openrouter/models/providers', route => route.fulfill({
            json: route.request().postDataJSON().model === 'qa/google' ? preferred : ['OpenAI'],
        }));
        const requests = [];
        await page.route('**/api/backends/chat-completions/generate', async route => {
            requests.push(route.request().postDataJSON());
            await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'OK' } }] } });
        });

        const drawer = page.getByRole('region', { name: 'API Connections' });
        const profiles = drawer.getByLabel('Connection Profile', { exact: true });
        const model = drawer.locator('#model_openrouter_select');
        const providers = drawer.locator('#openrouter_providers_chat');
        const fallbacks = drawer.locator('#openrouter_allow_fallbacks');
        const manage = drawer.getByText('Manage profiles', { exact: true });
        const routing = drawer.getByText('Model routing', { exact: true });
        const createProfile = async name => {
            await drawer.getByRole('button', { name: 'New', exact: true }).click();
            const dialog = page.locator('dialog[open]');
            await dialog.locator('.popup-input').fill(name);
            await dialog.locator('.popup-button-ok').click();
            await expect(profiles.locator('option:checked')).toHaveText(name);
        };

        await openTool(page, 'api');
        await drawer.getByLabel('Chat Completion Source').selectOption('openrouter');
        await drawer.locator('#api_key_openrouter').fill('fake-routing-qa-key');
        await drawer.getByRole('button', { name: 'Connect', exact: true }).click();
        await expect(drawer.locator('#openai_api .online_status_indicator')).toHaveClass(/success/);
        await model.selectOption('qa/google', { force: true });
        await routing.click();
        const menu = page.locator('.select2-container--open > .select2-dropdown');
        await drawer.locator('#openrouter_providers_chat + .select2-container .select2-search__field').click();
        for (const name of preferred) {
            await menu.getByRole('option', { name, exact: true }).click();
        }
        await providers.evaluate(select => { $(select).select2('close'); });
        await expect(providers).toHaveValues(preferred);
        await fallbacks.uncheck();
        await manage.click();
        await createProfile('Preferred providers');

        await model.selectOption('qa/automatic', { force: true });
        await providers.selectOption([], { force: true });
        await fallbacks.check();
        await createProfile('Automatic providers');
        await profiles.selectOption({ label: 'Preferred providers' });
        await expect(providers).toHaveValues(preferred);
        await expect(fallbacks).not.toBeChecked();

        await drawer.getByRole('button', { name: 'Test Message', exact: true }).click();
        await expect.poll(() => requests.at(-1)).toMatchObject({ model: 'qa/google', provider: preferred, allow_fallbacks: false });
        const sendWithProfile = name => page.evaluate(async name => {
            const { ConnectionManagerRequestService } = await import('/scripts/extensions/shared.js');
            const profile = SillyTavern.getContext().extensionSettings.connectionManager.profiles.find(p => p.name === name);
            await ConnectionManagerRequestService.sendRequest(profile.id, 'Reply OK.', 16, { includePreset: false });
        }, name);
        await sendWithProfile('Automatic providers');
        expect(requests.at(-1)).toMatchObject({ model: 'qa/automatic', provider: [], allow_fallbacks: true });
        await expect(providers).toHaveValues(preferred);
        await profiles.selectOption({ label: 'Automatic providers' });
        await expect(providers).toHaveValues([]);
        await expect(fallbacks).toBeChecked();
        await sendWithProfile('Preferred providers');
        expect(requests.at(-1)).toMatchObject({ model: 'qa/google', provider: preferred, allow_fallbacks: false });
        await expect(providers).toHaveValues([]);

        await profiles.selectOption({ label: 'Preferred providers' });
        await expect(providers).toHaveValues(preferred);
        await fallbacks.check();
        const updated = page.waitForResponse(response => {
            if (!response.url().endsWith('/api/settings/save') || !response.ok()) return false;
            const profiles = response.request().postDataJSON().extension_settings.connectionManager.profiles;
            return profiles.some(profile => profile.name === 'Preferred providers' && profile.openrouter?.allowFallbacks);
        });
        if (width === 390) {
            await drawer.getByRole('button', { name: 'Update', exact: true }).click();
        } else {
            await drawer.getByRole('button', { name: 'Edit', exact: true }).click();
            await page.getByRole('button', { name: 'Save and Update', exact: true }).click();
        }
        await updated;
        await page.reload();
        await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
        await openTool(page, 'api');
        await expect(profiles.locator('option:checked')).toHaveText('Preferred providers');
        await routing.click();
        await expect(providers).toHaveValues(preferred);
        await manage.click();
        await profiles.selectOption({ label: 'Automatic providers' });
        await expect(providers).toHaveValues([]);
        await profiles.selectOption({ label: 'Preferred providers' });
        await expect(providers).toHaveValues(preferred);
        await expect(fallbacks).toBeChecked();
    });
}

test('Glass dialogs keep compact inputs, focus and blur in sync with the theme', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.evaluate(() => {
        document.documentElement.style.setProperty('--blurStrength', '8');
        document.body.classList.remove('no-blur');
    });
    const settings = page.locator('.recentChatsSettings');
    await settings.click();
    const dialog = page.locator('dialog.popup-compact[open]');
    await expect(dialog).toHaveCSS('backdrop-filter', 'blur(14px)');
    const backdrop = () => dialog.evaluate(el => {
        const style = getComputedStyle(el, '::backdrop');
        return [style.backdropFilter, style.backgroundColor];
    });
    await expect.poll(backdrop).toEqual(['none', 'rgba(0, 0, 0, 0.25)']);
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeFocused();
    const fill = () => save.evaluate(el => getComputedStyle(el).backgroundColor);
    const focused = await fill();
    const number = dialog.getByLabel('Max recent chats', { exact: true });
    await number.fill('999');
    await dialog.getByRole('button', { name: 'Increase Max recent chats' }).click({ clickCount: 2 });
    await expect(number).toHaveValue('1000');
    await expect.poll(fill).toBe(focused);
    await dialog.getByRole('button', { name: 'Decrease Max recent chats' }).click();
    await expect(number).toHaveValue('999');
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(save).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => document.body.classList.add('no-blur'));
    await expect(dialog).toHaveCSS('backdrop-filter', 'none');
    await expect.poll(backdrop).toEqual(['none', 'rgba(0, 0, 0, 0.25)']);
    await dialog.locator('.popup-button-close').click();
    await expect(dialog).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await settings.click();
    await expect(number).not.toHaveValue('999');
    await page.keyboard.press('Escape');
});

test('compact prompts leave space for editors and keep long confirmations readable on phones', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const dialog = page.locator('dialog.popup[open]');
    const close = async () => {
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
    };
    for (const options of [{ rows: 6 }, { compact: false }, { wide: true }]) {
        await page.evaluate(async opts => {
            const { Popup } = await import('/scripts/popup.js');
            void Popup.show.input('Edit notes', null, '', opts);
        }, options);
        await expect(dialog).toBeVisible();
        await expect(dialog).not.toHaveClass(/popup-compact/);
        expect((await dialog.boundingBox()).width).toBeGreaterThanOrEqual(500);
        await close();
    }
    await page.evaluate(async () => {
        const { Popup } = await import('/scripts/popup.js');
        void Popup.show.confirm('Edit notes', '<label>Notes<textarea></textarea></label>');
    });
    await expect(dialog.locator('label textarea')).toBeVisible();
    await expect(dialog).not.toHaveClass(/popup-compact/);
    await close();
    await page.setViewportSize({ width: 320, height: 568 });
    await page.evaluate(async () => {
        const { Popup } = await import('/scripts/popup.js');
        void Popup.show.input('Rename lorebook', null, 'Notes');
    });
    const input = dialog.getByRole('textbox', { name: 'Rename lorebook' });
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS('font-size', '16px');
    expect((await input.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await expect(dialog).toBeInViewport({ ratio: .99 });
    await close();
    await page.evaluate(async () => {
        const { Popup } = await import('/scripts/popup.js');
        void Popup.show.confirm('Remove entries?', 'A long description of each selected entry. '.repeat(60), { destructive: true });
    });
    await expect(dialog).toHaveClass(/popup-compact/);
    await expect(dialog.locator('h3')).toBeInViewport();
    await expect(dialog.locator('.popup-button-cancel')).toBeFocused();
    await expect(dialog.locator('.popup-button-ok')).toBeInViewport({ ratio: .99 });
    expect(await dialog.locator('.popup-content').evaluate(el => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
    await close();
});

test('stacked confirmations soften the chat once and leave Damon and dialog text sharp', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 950 });
    await openDefaultChat(page);
    await page.evaluate(async () => {
        document.documentElement.style.setProperty('--blurStrength', '10');
        document.body.classList.remove('no-blur');
        await (await import('/scripts/chlolirium/memory/index.js')).openDamon();
    });
    const damon = page.locator('#chlo-damon .widget');
    await expect(damon).toBeVisible();
    const glass = await damon.evaluate(el => getComputedStyle(el).backdropFilter);
    const layer = () => page.locator('#chat').evaluate(el => {
        const style = getComputedStyle(el, '::after');
        if (style.content === 'none' || style.backdropFilter === 'none') return null;
        return [style.backdropFilter, style.opacity, style.pointerEvents];
    });
    const confirm = () => page.evaluate(async () => {
        const { Popup } = await import('/scripts/popup.js');
        void Popup.show.confirm('Confirm changes', 'Continue?');
    });
    const dialogs = page.locator('dialog.popup:modal');
    const soft = ['blur(1px)', '0.55', 'none'];
    expect(await layer()).toBeNull();
    await confirm();
    await expect.poll(layer).toEqual(soft);
    await confirm();
    await expect(dialogs).toHaveCount(2);
    await expect.poll(layer).toEqual(soft);
    await expect(damon).toHaveCSS('backdrop-filter', glass);
    expect(await dialogs.evaluateAll(nodes => nodes.map(el => getComputedStyle(el, '::backdrop').backdropFilter))).toEqual(['none', 'none']);
    await page.keyboard.press('Escape');
    await expect(dialogs).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(layer).toEqual(soft);
    await page.evaluate(() => document.body.classList.add('no-blur'));
    await expect.poll(layer).toBeNull();
    await page.keyboard.press('Escape');
    await expect(dialogs).toHaveCount(0);
    await page.evaluate(async () => {
        document.body.classList.remove('no-blur');
        const { callPopup } = await import('/script.js');
        void callPopup('Continue?', 'confirm');
    });
    await expect.poll(layer).toEqual(soft);
    await expect(page.locator('#dialogue_popup')).toHaveClass(/popup-compact/);
    await page.locator('#dialogue_popup_cancel').click();
    await expect(page.locator('#shadow_popup')).toBeHidden();
    await expect.poll(layer).toBeNull();
});

test('model menus share the current theme and the connection status sits beside Test Message', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.route('**/api/settings/save', route => route.fulfill({ status: 200 }));
    const tint = 'rgba(48, 37, 45, 0.4)';
    const uiBackground = page.locator('#blur-tint-color-picker');
    const setTint = rgba => uiBackground.evaluate((node, color) => node.dispatchEvent(new CustomEvent('change', { detail: { rgba: color } })), rgba);
    await setTint(tint);
    await page.evaluate(() => {
        document.body.classList.remove('no-blur');
        document.documentElement.style.setProperty('--blurStrength', '7');
    });
    await expect(page.locator('#options')).toHaveCSS('background-color', tint);
    await expect(page.locator('#extensionsMenu')).toHaveCSS('background-color', tint);
    await page.locator('[data-rn-key="api"]').click();
    const drawer = page.getByRole('region', { name: 'API Connections' });
    const source = drawer.getByLabel('Chat Completion Source');
    await source.selectOption('openrouter');
    const menu = page.locator('.select2-container--open > .select2-dropdown');
    await drawer.locator('#model_openrouter_select + .select2-container .select2-selection').click();
    await expect(menu).toBeVisible();
    await expect(menu).toHaveCSS('background-color', tint);
    await expect(menu).toHaveCSS('backdrop-filter', 'blur(7px)');
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(drawer).toBeVisible();

    await source.selectOption('custom');
    const testMessage = drawer.getByText('Test Message', { exact: true });
    const status = drawer.locator('#openai_api .online_status');
    const preferences = drawer.getByText('Connection preferences', { exact: true });
    await page.evaluate(async () => {
        const select = document.getElementById('model_custom_select');
        select.replaceChildren(new Option('Aster QA', 'aster-qa'), new Option('Bramble QA', 'bramble-qa'));
        $(select).trigger('change.select2');
        const script = await import('/script.js');
        script.setOnlineStatus('Valid');
    });
    await expect(status).toHaveText('Valid');
    await testMessage.scrollIntoViewIfNeeded();
    const [action, valid, section] = await Promise.all([testMessage.boundingBox(), status.boundingBox(), preferences.boundingBox()]);
    expect(valid.x).toBeGreaterThanOrEqual(action.x + action.width);
    expect(Math.abs(valid.y + valid.height / 2 - action.y - action.height / 2)).toBeLessThan(3);
    expect(section.y - (action.y + action.height)).toBeLessThan(25);
    await drawer.locator('#model_custom_select + .select2-container .select2-selection').click();
    await expect(menu).toHaveCSS('background-color', tint);
    const updatedTint = 'rgba(68, 51, 82, 0.22)';
    await setTint(updatedTint);
    await expect(menu).toHaveCSS('background-color', updatedTint);
    await menu.locator('.select2-search__field').fill('Bramble');
    await menu.getByRole('option', { name: 'Bramble QA' }).click();
    await expect(drawer.locator('#custom_model_id')).toHaveValue('bramble-qa');

    // Regular settings and the chat switcher still use their original selects.
    await source.click();
    await expect.poll(() => source.evaluate(node => node.matches(':open'))).toBe(true);
    const pickerStyle = property => source.evaluate((node, propertyName) => getComputedStyle(node, '::picker(select)').getPropertyValue(propertyName), property);
    expect(await pickerStyle('background-color')).toBe(updatedTint);
    expect(await pickerStyle('backdrop-filter')).toBe('blur(7px)');
    await page.evaluate(() => document.body.classList.add('no-blur'));
    expect(await pickerStyle('backdrop-filter')).toBe('none');
    expect(await pickerStyle('background-color')).toBe(updatedTint);
    await page.keyboard.press('Escape');
    await expect.poll(() => source.evaluate(node => node.matches(':open'))).toBe(false);
    await expect(drawer).toBeVisible();
});

test('legacy settings load in Chat Completion and Advanced Formatting only shows chat controls', async ({ page }) => {
    const effective = await page.evaluate(async () => {
        const script = await import('/script.js');
        const { CONNECT_API_MAP } = await import('/scripts/slash-commands.js');
        const ctx = SillyTavern.getContext();
        return {
            api: script.main_api,
            legacyApiOffered: Object.hasOwn(CONNECT_API_MAP, 'openrouter-text'),
            selected: ctx.extensionSettings.connectionManager.selectedProfile,
            profiles: ctx.extensionSettings.connectionManager.profiles.map(profile => profile.id),
            smoothing: Object.hasOwn(ctx.powerUserSettings, 'smooth_streaming'),
        };
    });
    expect(effective).toEqual({ api: 'openai', legacyApiOffered: false, selected: '', profiles: ['legacy'], smoothing: false });
    const launcher = page.locator('[data-rn-key="formatting"]');
    const drawer = page.getByRole('region', { name: 'Advanced Formatting' });
    await launcher.click();
    await expect(launcher).toHaveAttribute('aria-expanded', 'true');
    await expect(drawer.getByText('Reply cleanup', { exact: true })).toBeVisible();
    await expect(drawer.getByText('Reasoning', { exact: true })).toBeVisible();
    await expect(drawer.locator('#instruct_select')).toBeHidden();
    await expect(drawer.locator('#tokenizer')).toBeHidden();
    await drawer.getByRole('button', { name: 'Close Advanced Formatting' }).click();
    await expect(drawer).toBeHidden();
});

test('Character drawer uses local avatar shapes, quiet pagination, and a single group builder', async ({ page }) => {
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const { accountStorage } = await import('/scripts/util/AccountStorage.js');
        accountStorage.setItem('Characters_PerPage', 10);
        for (let index = 1; index <= 12; index++) {
            const form = new FormData();
            form.set('ch_name', `Drawer QA ${String(index).padStart(2, '0')}`);
            form.set('description', 'Keeps a collection of painted maps.');
            form.set('tags', 'drawer-tag');
            const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
            if (!response.ok) throw new Error(`Character creation returned ${response.status}`);
        }
        await ctx.getCharacters();
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('#rightNavHolder > .drawer-toggle').click();
    const drawer = page.locator('#right-nav-panel');
    await expect(drawer.getByRole('heading', { name: 'Characters' })).toBeVisible();
    const pin = drawer.locator('#rm_button_panel_pin');
    const wasPinned = await pin.isChecked();
    const pinLabel = drawer.locator('label[for="rm_button_panel_pin"]');
    const lockBox = await pinLabel.boundingBox();
    const closeBox = await drawer.getByRole('button', { name: 'Close characters' }).boundingBox();
    expect(lockBox.height).toBe(closeBox.height);
    expect(Math.abs((lockBox.y + lockBox.height / 2) - (closeBox.y + closeBox.height / 2))).toBeLessThan(2);
    await expect(pinLabel.locator('span:visible')).toHaveCount(1);
    await pinLabel.click();
    await expect.poll(() => pin.isChecked()).toBe(!wasPinned);
    await expect.poll(() => drawer.evaluate(node => node.classList.contains('pinnedOpen'))).toBe(!wasPinned);
    await pin.focus();
    await expect(pin).toBeFocused();
    await page.keyboard.press('Space');
    await expect.poll(() => pin.isChecked()).toBe(wasPinned);
    await drawer.getByRole('searchbox', { name: 'Find a character' }).fill('Drawer QA');
    const list = drawer.locator('#rm_print_characters_block');
    const pager = drawer.locator('#rm_print_characters_pagination');
    await expect(pager.getByRole('status')).toHaveText('1–10 of 12');
    const sort = drawer.locator('#character_sort_order');
    await sort.selectOption({ label: 'Z-A' });
    await expect(list.locator('.character_select .ch_name').first()).toHaveText('Drawer QA 12');
    await sort.selectOption({ label: 'A-Z' });
    await expect(list.locator('.character_select .ch_name').first()).toHaveText('Drawer QA 01');
    await pager.getByRole('button', { name: 'Next page' }).click();
    await expect(pager.getByRole('status')).toHaveText('11–12 of 12');
    await expect(list.locator('.character_select')).toHaveCount(2);
    await pager.getByRole('button', { name: 'Previous page' }).click();

    const shape = drawer.getByRole('group', { name: 'Avatar shape' });
    const avatar = list.locator('.character_select .avatar').first();
    const avatarStyle = await page.locator('body').getAttribute('class');
    await shape.getByRole('button', { name: 'Rectangle' }).click();
    const artwork = avatar.locator('img');
    await expect(artwork).toHaveAttribute('src', /^\/characters\//);
    await expect.poll(() => artwork.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    const portrait = await avatar.boundingBox();
    expect(portrait.height).toBeGreaterThan(portrait.width);
    // A redraw retains the reading position; an explicit full refresh starts at the top.
    await page.setViewportSize({ width: 1440, height: 480 });
    const retained = await list.evaluate(async node => {
        const { printCharacters } = await import('/script.js');
        node.scrollTop = 90;
        const before = node.scrollTop;
        await printCharacters();
        return { before, after: node.scrollTop };
    });
    expect(retained.before).toBeGreaterThan(0);
    expect(retained.after).toBe(retained.before);
    await page.evaluate(async () => (await import('/script.js')).printCharacters(true));
    await expect.poll(() => list.evaluate(node => node.scrollTop)).toBe(0);
    await page.setViewportSize({ width: 1440, height: 900 });

    await shape.getByRole('button', { name: 'Square' }).click();
    await expect(shape.getByRole('button', { name: 'Square' })).toHaveAttribute('aria-pressed', 'true');
    const square = await avatar.boundingBox();
    expect(Math.abs(square.width - square.height)).toBeLessThan(1);
    await expect(page.locator('body')).toHaveAttribute('class', avatarStyle);
    await expect(list.getByText('drawer-tag')).toHaveCount(0);

    await list.getByText('Drawer QA 01', { exact: true }).click();
    await expect(drawer.locator('#rcp-character-name')).toHaveText('Drawer QA 01');
    await expect(drawer.getByRole('button', { name: 'Creator Notes' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Tags', exact: true })).toHaveCount(0);
    await drawer.locator('#rcp-detail-menu > summary').click();
    await expect(drawer.getByRole('button', { name: 'Duplicate character' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer.locator('#rcp-detail-menu')).not.toHaveAttribute('open', '');
    await drawer.getByRole('button', { name: 'Back to characters' }).click();

    await drawer.locator('#rcp-create-menu > summary').click();
    await drawer.getByRole('button', { name: 'New group chat' }).click();
    const group = drawer.locator('#rm_group_chats_block');
    await expect(group.getByRole('heading', { name: 'Create group chat' })).toBeVisible();
    const submit = group.getByRole('button', { name: 'Create group', exact: true });
    await expect(submit).toBeDisabled();
    await group.getByLabel('Group name').fill('Map Room');
    await group.getByRole('searchbox', { name: 'Find a character' }).fill('Drawer QA 01');
    await expect(group.locator('#rm_group_add_members_pagination .chlo-page-count')).toHaveText('1 available character');
    await group.getByRole('button', { name: 'Add to group' }).click();
    const members = group.locator('#rm_group_members');
    await expect(members.getByText('Drawer QA 01')).toBeVisible();
    await members.getByRole('button', { name: 'Remove from group' }).click();
    await expect(submit).toBeDisabled();

    for (const name of ['Drawer QA 01', 'Drawer QA 02']) {
        await group.getByRole('searchbox', { name: 'Find a character' }).fill(name);
        await group.locator('#rm_group_add_members .group_member').filter({ hasText: name }).getByRole('button', { name: 'Add to group' }).click();
    }
    await group.locator('#chlo-group-reply-settings > summary').click();
    const strategy = group.locator('#rm_group_activation_strategy');
    const prefix = group.locator('#rm_group_generation_mode_join_prefix');
    await group.locator('#rm_group_generation_mode').selectOption('1');
    await expect(prefix).toBeVisible();
    await prefix.fill('Cast: {{char}}');
    await strategy.selectOption({ label: 'Scene reply' });
    await expect(prefix).toBeHidden();
    await strategy.selectOption({ label: 'Natural order' });
    await expect(prefix).toBeVisible();
    await expect(prefix).toHaveValue('Cast: {{char}}');
    await strategy.selectOption({ label: 'Scene reply' });
    const created = page.waitForResponse(response => response.url().endsWith('/api/groups/create') && response.ok());
    await submit.click();
    expect((await created).request().postDataJSON()).toMatchObject({
        name: 'Map Room', members: ['Drawer QA 01.png', 'Drawer QA 02.png'], activation_strategy: 4,
        generation_mode: 1, generation_mode_join_prefix: 'Cast: {{char}}',
    });

    await expect(drawer.getByRole('heading', { name: 'Characters' })).toBeVisible();
    await drawer.locator('#rcp-create-menu > summary').click();
    await drawer.getByRole('button', { name: 'New character', exact: true }).click();
    await drawer.getByPlaceholder('Name this character').fill('Drawer QA 13');
    const cardCreated = page.waitForResponse(response => response.url().endsWith('/api/characters/create') && response.ok());
    await drawer.locator('#create_button_label').click();
    expect((await cardCreated).request().postData()).toContain('Drawer QA 13');
});

test('Scene reply generates one cast-wide message and preserves it through Continue and swipes', async ({ page }) => {
    const groupId = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const { openGroupById } = await import('/scripts/group-chats.js');
        const { getCharaFilename } = await import('/scripts/utils.js');
        const { world_info } = await import('/scripts/world-info.js');
        const names = ['Scene QA Amy', 'Scene QA Cas', 'Scene QA Muted'];
        for (const [index, name] of names.entries()) {
            const form = new FormData();
            form.set('ch_name', name);
            form.set('description', ['Amy keeps the station ledger.', 'Cas repairs the station clocks.', 'The muted keeper guards a silver key.'][index]);
            const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
            if (!response.ok) throw new Error(`Could not create scene character: ${response.status}`);
        }
        await ctx.getCharacters();
        const ids = names.map(name => ctx.characters.findIndex(character => character.name === name));
        const members = ids.map(id => ctx.characters[id].avatar);
        const response = await fetch('/api/groups/create', {
            method: 'POST',
            headers: ctx.getRequestHeaders(),
            body: JSON.stringify({ name: 'Station at Dusk', members, disabled_members: [members[2]], activation_strategy: 1 }),
        });
        if (!response.ok) throw new Error(`Could not create scene group: ${response.status}`);
        const { id } = await response.json();
        await ctx.getCharacters();
        await openGroupById(id);
        world_info.charLore = [{ name: getCharaFilename(ids[1]), extraBooks: ['QA Ledger'] }];
        return id;
    });

    await page.locator('#rightNavHolder > .drawer-toggle').click();
    await page.locator('#chlo-group-reply-settings > summary').click();
    const strategy = page.locator('#rm_group_activation_strategy');
    await expect(strategy.locator('option[value="4"]')).toHaveText('Scene reply');
    const groupSaved = page.waitForResponse(response => response.url().endsWith('/api/groups/edit') && response.ok());
    await strategy.selectOption({ label: 'Scene reply' });
    const saved = await groupSaved;
    expect(saved.request().postDataJSON()).toMatchObject({ id: groupId, activation_strategy: 4 });

    const reply = 'Scene QA Amy: The clock just stopped.\n\nScene QA Cas: I’ll fetch my tools.';
    const extension = 'Scene QA Cas: The gears are still warm.';
    const alternative = 'Scene QA Cas: The station has lost power.\n\nScene QA Amy: Let’s check the signal box.';
    const requests = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const payload = route.request().postDataJSON();
        requests.push(payload);
        const content = payload.type === 'continue' ? '\n\n' + extension
            : payload.type === 'swipe' ? alternative : reply;
        if (payload.stream) {
            await route.fulfill({
                contentType: 'text/event-stream',
                body: `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\ndata: [DONE]\n\n`,
            });
        } else {
            await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content } }] } });
        }
    });

    const turn = async type => page.evaluate(async type => {
        const script = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        const { power_user } = await import('/scripts/power-user.js');
        oai_settings.stream_openai = type === 'normal';
        oai_settings.chat_completion_source = 'openrouter';
        power_user.play_message_sound = false;
        script.setOnlineStatus('Connected');
        if (type === 'normal') document.getElementById('send_textarea').value = 'Is that a blue hinge by the station clock?';
        if (type === 'swipe') {
            const { SWIPE_DIRECTION, SWIPE_SOURCE } = await import('/scripts/constants.js');
            await script.swipe(null, SWIPE_DIRECTION.RIGHT, { source: SWIPE_SOURCE.SLASH_COMMAND, forceDuration: 0 });
        } else if (type === 'regenerate') {
            const { regenerateGroup } = await import('/scripts/group-chats.js');
            await regenerateGroup();
        } else {
            await script.Generate(type);
        }
        const { chat } = script;
        const result = chat.at(-1);
        return { count: chat.filter(message => !message.is_user && !message.is_system).length, name: result.name, avatar: result.original_avatar, isScene: result.extra?.scene_reply, text: result.mes, swipes: result.swipes };
    }, type);

    const first = await turn('normal');
    expect(requests).toHaveLength(1);
    expect(first).toMatchObject({ name: 'Station at Dusk', isScene: true, text: reply });
    expect(first.avatar).toBeUndefined();
    const prompt = requests[0].messages.map(message => message.content).join('\n');
    expect(prompt).toContain('[Scene QA Amy — Description]');
    expect(prompt).toContain('[Scene QA Cas — Description]');
    expect(prompt).toContain('The blue hinge locks at dusk.');
    expect(prompt).toContain('one continuous prose reply');
    expect(prompt).toContain('Do not invent their dialogue, actions, decisions, or thoughts.');
    expect(prompt).not.toContain('The muted keeper guards a silver key.');
    expect(prompt).not.toContain('Write the next reply only as');

    const groupSwitched = page.waitForResponse(response => response.url().endsWith('/api/groups/edit') && response.ok());
    await strategy.selectOption({ label: 'List order' });
    await groupSwitched;

    const next = await turn('continue');
    expect(requests).toHaveLength(2);
    expect(next).toMatchObject({ count: first.count, name: first.name, isScene: true, text: reply + '\n\n' + extension });
    expect(requests[1].messages.map(message => message.content).join('\n')).toContain('Continue the same scene from where it stopped');
    expect(requests[1].messages.map(message => message.content).join('\n')).not.toContain('Station at Dusk: Scene QA Amy:');

    const swiped = await turn('swipe');
    expect(requests).toHaveLength(3);
    expect(swiped).toMatchObject({ count: first.count, name: first.name, isScene: true, text: alternative, swipes: [reply + '\n\n' + extension, alternative] });

    const regenerated = await turn('regenerate');
    expect(requests).toHaveLength(4);
    expect(regenerated).toMatchObject({ count: first.count, name: first.name, isScene: true, text: reply });
});

test('character list remains available while reading, and a late list cannot undo a newer refresh', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext(), originalArray = ctx.characters;
        const fetchReal = window.fetch, count = originalArray.length;
        const items = await (await fetchReal('/api/characters/all', { method: 'POST', headers: ctx.getRequestHeaders(), body: '{}' })).json();
        let release, enter, reads = 0;
        const entered = new Promise(resolve => { enter = resolve; });
        const delayed = new Promise(resolve => { release = resolve; });
        window.fetch = (input, options) => {
            if (input !== '/api/characters/all') return fetchReal(input, options);
            const first = ++reads === 1;
            return Promise.resolve({ ok: true, json: async () => {
                if (first) { enter(); await delayed; }
                return items.map(card => ({ ...card, qaRevision: first ? 'older' : 'newer' }));
            } });
        };
        try {
            const older = ctx.getCharacters();
            await entered;
            const duringRead = originalArray.length;
            await ctx.getCharacters();
            release();
            await older;
            return { hadCards: count > 0, stayedPopulated: count === duringRead, sameReference: originalArray === ctx.characters, revision: originalArray[0].qaRevision };
        } finally { release(); window.fetch = fetchReal; }
    });
    expect(result).toEqual({ hadCards: true, stayedPopulated: true, sameReference: true, revision: 'newer' });
});

test('a revalidated list restores fresh card objects and publishes fresh rows for extensions', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext(), rows = ctx.characters;
        await ctx.getCharacters();
        const original = rows[0], savedName = original.name, savedCreator = original.data.creator;
        original.name = 'Unsaved library edit';
        original.data.creator = 'Unsaved nested edit';
        const before = document.querySelector('#rm_print_characters_block .character_select');
        const loaded = new Promise(resolve => ctx.eventSource.once(ctx.eventTypes.CHARACTER_PAGE_LOADED, resolve));
        await ctx.getCharacters();
        await loaded;
        const fresh = rows.find(card => card.avatar === original.avatar);
        const after = document.querySelector('#rm_print_characters_block .character_select');
        return rows === ctx.characters && original !== fresh && original.data !== fresh.data
            && fresh.name === savedName && fresh.data.creator === savedCreator && after !== before
            && after.querySelector('.ch_name').textContent === rows[Number(after.dataset.chid)].name;
    });
    expect(result).toBe(true);
});

test('warm character rows reflect external card replacements, appended transcripts and removals', async ({ page }) => {
    const { read, write } = await import('../../src/character-card-parser.js');
    const avatar = 'QA Cache Row.png';
    const user = path.join(dataRoot, 'default-user');
    const file = path.join(user, 'characters', avatar);
    const chats = path.join(user, 'chats', 'QA Cache Row');
    const image = await readFile(path.join(root, 'default/content/default_Seraphina.png'));
    const card = JSON.parse(read(image));
    const selected = () => page.evaluate(async avatar => {
        const api = async (method, body) => (await fetch('/api/characters/' + method, { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(), body: JSON.stringify(body) })).json();
        const all = await api('all', {}), listed = all.find(c => c.avatar === avatar);
        if (!listed) return null;
        const detail = await api('get', { avatar_url: avatar });
        return { name: listed.name, size: listed.chat_size, latest: listed.date_last_chat, agrees: listed.shallow
            ? listed.name === detail.name && listed.data_size === detail.data_size && listed.chat === detail.chat
            : JSON.stringify(listed) === JSON.stringify(detail), preserved: JSON.parse(detail.json_data).data.extensions.qaFlag };
    }, avatar);
    try {
        card.data.extensions.qaFlag = 'kept on export';
        card.chat = 'Local story';
        card.name = card.data.name = 'Row "A"';
        await writeFile(file, write(image, JSON.stringify(card)));
        const thumbnail = () => page.request.get(url + '/thumbnail?type=avatar&file=' + encodeURIComponent(avatar));
        const beforePortrait = await (await thumbnail()).body();
        const cold = await selected();
        expect(cold).toMatchObject({ name: 'Row "A"', size: 0, latest: 0, agrees: true, preserved: 'kept on export' });
        expect(await selected()).toEqual(cold);
        const firstGet = await page.request.get(url + '/api/characters/all');
        expect(firstGet.status()).toBe(200);
        expect(firstGet.headers()['cache-control']).toContain('private, no-cache');
        const headers = { 'If-None-Match': firstGet.headers().etag };
        const same = await page.request.get(url + '/api/characters/all', { headers });
        expect(same.status()).toBe(304);
        expect((await same.body()).length).toBe(0);
        await mkdir(chats, { recursive: true });
        const transcript = path.join(chats, 'Story.jsonl');
        await writeFile(transcript, 'one\n');
        expect(await selected()).toMatchObject({ size: 4, agrees: true });
        await appendFile(transcript, 'two\n');
        expect(await selected()).toMatchObject({ size: 8, agrees: true });
        const changed = await page.request.get(url + '/api/characters/all', { headers });
        expect(changed.status()).toBe(200);
        expect((await changed.json()).find(c => c.avatar === avatar).chat_size).toBe(8);
        card.name = card.data.name = 'Row "B"';
        const newArt = await readFile(path.join(root, 'default/content/user-default.png'));
        await writeFile(file + '.new', write(newArt, JSON.stringify(card)));
        await rename(file + '.new', file);
        expect(await selected()).toMatchObject({ name: 'Row "B"', size: 8, agrees: true });
        const afterPortrait = await thumbnail();
        expect(afterPortrait.status()).toBe(200);
        expect((await afterPortrait.body()).equals(beforePortrait)).toBe(false);
        await rm(file);
        expect((await thumbnail()).status()).toBe(404);
        expect(await selected()).toBeNull();
    } finally { await rm(chats, { recursive: true, force: true }); await rm(file, { force: true }); await rm(file + '.new', { force: true }); }
});

test('editing reply text leaves other portraits alone and the composer follows its actual height', async ({ page }) => {
    await page.evaluate(() => {
        const chat = document.getElementById('chat');
        for (const id of ['one', 'two']) {
            const el = document.querySelector('#message_template .mes').cloneNode(true);
            el.id = 'qa-avatar-' + id;
            el.querySelector('.avatar img').src = '/thumbnail?type=avatar&file=Portrait%25%20' + id + '.png';
            chat.append(el);
        }
    });
    const first = page.locator('#qa-avatar-one'), other = page.locator('#qa-avatar-two');
    await expect(first).toHaveAttribute('data-avatar-original', '/characters/Portrait%25%20one.png');
    await expect(other).toHaveAttribute('data-avatar-original', '/characters/Portrait%25%20two.png');
    await first.evaluate(el => {
        window.qaPortraitWrites = 0;
        new MutationObserver(records => { window.qaPortraitWrites += records.length; }).observe(el, { attributes: true, attributeFilter: ['data-avatar'] });
        const other = document.getElementById('qa-avatar-two');
        other.querySelector('.mes_text').append(document.createElement('p'), document.createTextNode('another paragraph'));
        other.querySelector('.avatar img').src = '/thumbnail?type=avatar&file=New%20portrait.png';
    });
    await expect(other).toHaveAttribute('data-avatar-original', '/characters/New%20portrait.png');
    expect(await page.evaluate(() => window.qaPortraitWrites)).toBe(0);
    await page.setViewportSize({ width: 390, height: 844 });
    const form = page.locator('#form_sheld');
    await form.evaluate(el => { el.style.setProperty('min-height', '123px', 'important'); });
    await expect.poll(() => form.evaluate(el => {
        const seen = parseFloat(document.documentElement.style.getPropertyValue('--formSheldHeight'));
        return el.getBoundingClientRect().height >= 123 && Math.abs(el.getBoundingClientRect().height - seen) < 1;
    })).toBe(true);
});

test('a busy preview skips superseded snapshots and closing waits only for the paint already in progress', async ({ page }) => {
    const painted = await page.evaluate(async () => {
        const { ChatStreamRenderQueue } = await import('/scripts/util/chat-stream-render.js');
        let begin, release, last;
        const firstStarted = new Promise(resolve => { begin = resolve; });
        const blocked = new Promise(resolve => { release = resolve; });
        const latestStarted = new Promise(resolve => { last = resolve; });
        const seen = [];
        const queue = new ChatStreamRenderQueue(async snapshot => {
            seen.push(snapshot.text);
            if (snapshot.text === 'one') { begin(); await blocked; }
            if (snapshot.text === 'three') last();
        }, error => { throw error; });
        queue.push({ text: 'one' });
        await firstStarted;
        queue.push({ text: 'two' });
        queue.push({ text: 'three' });
        release();
        await latestStarted;
        queue.push({ text: 'not for this turn' });
        await queue.close();
        queue.push({ text: 'after close' });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return seen;
    });
    expect(painted).toEqual(['one', 'three']);
});

async function startFixtureStream(page) {
    await page.evaluate(async () => {
        const script = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        const { power_user } = await import('/scripts/power-user.js');
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        // Each case needs its own chapter, even when a worker reuses its profile.
        const name = 'Stream QA ' + crypto.randomUUID().slice(0, 8);
        form.set('ch_name', name);
        form.set('first_mes', 'Welcome to the archive.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error(`Could not create streaming fixture: ${response.status}`);
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === name));
        oai_settings.stream_openai = true;
        oai_settings.chat_completion_source = 'openrouter';
        oai_settings.show_thoughts = true;
        power_user.auto_scroll_chat_to_bottom = true;
        power_user.waifuMode = false;
        power_user.play_message_sound = false;
        script.setOnlineStatus('Connected');

        const mockBody = new ReadableStream({ start(controller) { window.qaStream = controller; } });
        const originalFetch = window.fetch;
        window.fetch = (input, options) => {
            if (String(input) === '/api/backends/chat-completions/generate') {
                window.qaRequest = JSON.parse(options.body);
                window.fetch = originalFetch;
                return Promise.resolve(new Response(mockBody, { headers: { 'content-type': 'text/event-stream' } }));
            }
            return originalFetch(input, options);
        };
        window.qaChunk = delta => window.qaStream.enqueue(new TextEncoder().encode(
            `data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`,
        ));
        document.getElementById('send_textarea').value = 'What did you find?';
        window.qaGeneration = script.Generate('normal');
    });

    await page.waitForFunction(() => window.qaRequest?.stream === true);
}

for (const width of [1440, 390]) {
    test(`stream follow yields mid-motion, resumes at the bottom and respects reduced motion at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await startFixtureStream(page);
        const chat = page.locator('#chat');
        const live = chat.locator('.mes.last_mes .mes_text');
        const gap = () => chat.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
        const paragraph = '\n\n' + 'Winter light falls across the shelves. '.repeat(5);
        await page.evaluate(text => window.qaChunk({ content: text }), paragraph.repeat(12) + 'First.');
        await expect(live).toContainText('First.');
        await expect.poll(gap).toBeLessThan(5);

        const stopped = await chat.evaluate(async (el, text) => {
            const start = el.scrollTop;
            window.qaChunk({ content: text });
            for (let i = 0; i < 60; i++) {
                await new Promise(resolve => requestAnimationFrame(resolve));
                if (el.scrollTop <= start) continue;
                const remaining = el.scrollHeight - el.clientHeight - el.scrollTop;
                el.scrollTop -= 90;
                return { remaining, top: el.scrollTop };
            }
            throw Error('Chat did not follow the new paragraph');
        }, paragraph + 'Second.');
        expect(stopped.remaining).toBeGreaterThan(5);
        await page.evaluate(text => window.qaChunk({ content: text }), paragraph + 'Third.');
        await expect(live).toContainText('Third.');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        expect(await chat.evaluate(el => el.scrollTop)).toBe(stopped.top);

        await chat.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const positions = await chat.evaluate(async (el, text) => {
            const start = el.scrollTop;
            const positions = new Set();
            window.qaChunk({ content: text });
            for (let i = 0; i < 12; i++) {
                await new Promise(resolve => requestAnimationFrame(resolve));
                if (el.scrollTop !== start) positions.add(el.scrollTop);
            }
            return [...positions];
        }, paragraph + 'Fourth.');
        expect(positions).toHaveLength(1);
        await expect.poll(gap).toBeLessThan(5);

        await page.evaluate(async () => {
            window.qaChunk({ content: ' **Done.**' });
            window.qaStream.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            window.qaStream.close();
            await window.qaGeneration;
        });
        await expect(live.locator('strong')).toHaveText('Done.');
        await expect.poll(gap).toBeLessThan(5);
    });
}

test('streaming preserves existing markup, final text and the reading position', async ({ page }) => {
    const paragraphs = Array.from({ length: 55 }, (_, i) => `Paragraph ${i + 1}: The archivist closes a ledger and walks toward the next shelf.`);
    paragraphs[0] = 'The archivist **opens** the ledger.';
    const initial = paragraphs.slice(0, 14).join('\n\n');
    const reply = paragraphs.join('\n\n') + ' The last line is here.';
    await startFixtureStream(page);
    await page.evaluate(initial => {
        window.qaChunk({ reasoning: 'Check the archive first.' });
        window.qaChunk({ content: initial });
    }, initial);

    const chat = page.locator('#chat');
    const live = chat.locator('.mes.last_mes[is_user="false"] .mes_text');
    await expect(live).toContainText('Paragraph 14:');
    await expect(live.locator('strong')).toHaveText('opens');
    await expect.poll(() => chat.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThan(5);
    await live.locator('p').first().evaluate(node => { window.qaFirstParagraph = node; });
    await chat.evaluate(el => { el.scrollTop = 0; });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.evaluate(additions => {
        for (const paragraph of additions) window.qaChunk({ content: '\n\n' + paragraph });
    }, paragraphs.slice(14));

    await expect(live).toContainText('Paragraph 55:');
    expect(await live.locator('p').first().evaluate(node => node === window.qaFirstParagraph)).toBe(true);
    await expect.poll(() => chat.evaluate(el => el.scrollTop)).toBeLessThan(5);
    await live.evaluate(async el => {
        const img = document.createElement('img');
        img.src = '/img/ai4.png';
        el.append(img);
        await img.decode();
        (await import('/script.js')).scrollOnMediaLoad();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        img.remove();
    });
    expect(await chat.evaluate(el => el.scrollTop)).toBeLessThan(5);

    const saved = await page.evaluate(async () => {
        window.qaChunk({ content: ' The last line is here.' });
        window.qaStream.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        window.qaStream.close();
        await window.qaGeneration;
        const message = SillyTavern.getContext().chat.at(-1);
        return { body: message.mes, reasoning: message.extra.reasoning };
    });
    expect(saved).toEqual({ body: reply, reasoning: 'Check the archive first.' });
    await expect(live).toContainText('The last line is here.');
    expect(await live.locator('p').first().evaluate(node => node === window.qaFirstParagraph)).toBe(true);
    await expect.poll(() => chat.evaluate(el => el.scrollTop)).toBeLessThan(5);
});

test('stopped and disconnected streams persist their last bytes once and never write into another chat', async ({ page }) => {
    test.setTimeout(80000);
    await page.evaluate(async () => {
        const script = await import('/script.js');
        const { oai_settings } = await import('/scripts/openai.js');
        const { power_user } = await import('/scripts/power-user.js');
        const { eventSource, event_types: e } = await import('/scripts/events.js');
        const context = () => SillyTavern.getContext();
        const form = new FormData();
        const name = 'Stream Boundaries QA';
        form.set('ch_name', name);
        form.set('first_mes', 'The archive is open.');
        const created = await fetch('/api/characters/create', { method: 'POST', headers: context().getRequestHeaders({ omitContentType: true }), body: form });
        if (!created.ok) throw Error('Could not create fixture');
        await context().getCharacters();
        const idx = context().characters.findIndex(c => c.name === name);
        await context().selectCharacterById(idx);
        const avatar_url = context().characters[idx].avatar;
        // Explicit chat selection requires an existing chapter.
        await script.saveChat({ chatName: 'Other archive' });
        oai_settings.continue_postfix = '';
        oai_settings.stream_openai = true;
        oai_settings.chat_completion_source = 'openrouter';
        power_user.play_message_sound = false;
        power_user.auto_continue.enabled = false;
        script.setOnlineStatus('Connected');
        const original = window.fetch;
        window.qaInterruptedTurn = async (type, ending, text) => {
            const counts = { received: 0, rendered: 0, requests: 0, writes: 0 };
            const onReceived = () => counts.received++;
            const onRendered = () => counts.rendered++;
            let controller;
            const enc = new TextEncoder();
            const onToken = async () => {
                if (ending === 'stop') script.stopGeneration();
                else if (ending === 'disconnect') controller.error(new TypeError('Fixture connection lost'));
                else if (ending === 'switch') {
                    // Simulate the send lock being released while the transport
                    // still has a late chunk. A locked switch would be ignored.
                    script.setSendButtonState(false);
                    await context().openCharacterChat('Other archive');
                    controller.enqueue(enc.encode('data: {"choices":[{"index":0,"delta":{"content":"late frame"}}]}\n\n'));
                    controller.close();
                } else {
                    controller.enqueue(enc.encode(ending === 'error'
                        ? 'data: {"error":{"message":"Fixture provider interruption"}}\n\n' : 'data: [DONE]\n\n'));
                    controller.close();
                }
            };
            eventSource.on(e.MESSAGE_RECEIVED, onReceived);
            eventSource.on(e.CHARACTER_MESSAGE_RENDERED, onRendered);
            eventSource.once(e.STREAM_TOKEN_RECEIVED, onToken);
            window.fetch = (input, options) => {
                if (String(input) !== '/api/backends/chat-completions/generate') {
                    if (String(input) === '/api/chats/save') counts.writes++;
                    return original(input, options);
                }
                counts.requests++;
                const body = new ReadableStream({ start(c) {
                    controller = c;
                    options.signal.addEventListener('abort', () => c.error(new DOMException('Stopped', 'AbortError')), { once: true });
                    const data = enc.encode('data: ' + JSON.stringify({ choices: [{ index: 0, delta: { content: text } }] }) + '\r\n\r\n');
                    // Deliberately split unicode and CRLF boundaries inside the HTTP body.
                    for (let i = 0; i < data.length; i++) c.enqueue(data.subarray(i, i + 1));
                } });
                return Promise.resolve(new Response(body, { headers: { 'content-type': 'text/event-stream' } }));
            };
            if (type === 'normal') document.getElementById('send_textarea').value = 'Read the archive.';
            try {
                await script.Generate(type);
            } finally {
                window.fetch = original;
                eventSource.removeListener(e.MESSAGE_RECEIVED, onReceived);
                eventSource.removeListener(e.CHARACTER_MESSAGE_RENDERED, onRendered);
                eventSource.removeListener(e.STREAM_TOKEN_RECEIVED, onToken);
            }
            const ctx = context();
            const disk = await (await original('/api/chats/get', { method: 'POST', headers: ctx.getRequestHeaders(), body: JSON.stringify({ avatar_url, file_name: script.getCurrentChatId() }) })).json();
            return { counts, chat: script.getCurrentChatId(), length: ctx.chat.length, body: ctx.chat.at(-1)?.mes, saved: disk.at?.(-1)?.mes };
        };
    });
    const run = (type, ending, text) => page.evaluate(args => window.qaInterruptedTurn(...args), [type, ending, text]);
    const partial = 'The map says café 🗺️';
    const first = await run('normal', 'disconnect', partial);
    expect(first).toMatchObject({ body: partial, saved: partial, counts: { received: 1, rendered: 1, requests: 1 } });
    const continuation = await run('continue', 'stop', ' and lanterns.');
    expect(continuation).toMatchObject({ length: first.length, body: partial + ' and lanterns.', saved: partial + ' and lanterns.', counts: { received: 1, rendered: 1, requests: 1, writes: 1 } });
    const alternative = 'A different map.';
    const replaced = await run('regenerate', 'error', alternative);
    expect(replaced).toMatchObject({ length: first.length, body: alternative, saved: alternative, counts: { received: 1, rendered: 1, requests: 1, writes: 1 } });
    const clean = await run('regenerate', 'done', 'Back online.');
    expect(clean).toMatchObject({ length: first.length, body: 'Back online.', saved: 'Back online.', counts: { received: 1, rendered: 1 } });
    const empty = await run('regenerate', 'disconnect', '');
    expect(empty).toMatchObject({ length: first.length, body: 'Back online.', saved: 'Back online.', counts: { received: 0, rendered: 0 } });
    const moved = await run('normal', 'switch', 'Old chat only.');
    expect(moved.chat).toBe('Other archive');
    expect(moved.body).toBe('The archive is open.');
    expect(moved.saved).toBe('The archive is open.');
});

test('a late chat read cannot replace the newer selection, and a failed read leaves the current file open', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const script = await import('/script.js');
        const id = ctx.characters.findIndex(c => c.name);
        await ctx.selectCharacterById(id);
        const original = window.fetch;
        let release, started;
        const slow = new Promise(resolve => { release = resolve; });
        const requested = new Promise(resolve => { started = resolve; });
        const saves = [];
        const reply = text => new Response(JSON.stringify([{ chat_metadata: { integrity: 'fixture' } }, { name: 'Archivist', is_user: false, mes: text, extra: {} }]), { headers: { 'content-type': 'application/json' } });
        window.fetch = async (input, options) => {
            if (String(input) === '/api/chats/get') {
                const { file_name } = JSON.parse(options.body);
                if (file_name === 'Slow chapter') { started(); await slow; return reply('From the slow file.'); }
                if (file_name === 'Fast chapter') return reply('From the fast file.');
                if (file_name === 'Unreadable chapter') return new Response('Read failed', { status: 503 });
            }
            if (String(input) === '/api/chats/save') saves.push(JSON.parse(options.body).file_name);
            return original(input, options);
        };
        try {
            const older = script.openCharacterChat('Slow chapter');
            await requested;
            await script.openCharacterChat('Fast chapter');
            release();
            await older;
            await script.openCharacterChat('Unreadable chapter');
            return { file: script.getCurrentChatId(), text: ctx.chat.at(-1).mes, saves };
        } finally {
            release();
            window.fetch = original;
        }
    });
    expect(result.file).toBe('Fast chapter');
    expect(result.text).toBe('From the fast file.');
    expect(result.saves).not.toContain('Unreadable chapter');
    await expect(page.locator('#chat .mes_text').last()).toContainText('From the fast file.');
});

test.describe('narrow viewport', () => {
    test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test('Mobile navigation retracts the whole header and lists settings in desktop order', async ({ page }) => {
        test.setTimeout(60_000);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const mobile = page.locator('#chlo-mobile');
        const header = mobile.locator('.cm-brand');
        const side = mobile.locator('#cm-sidebar');
        const touch = await page.context().newCDPSession(page);
        const swipe = async (target, dx, dy) => {
            const box = await target.boundingBox();
            for (let i = 0; i <= 8; i++) {
                const x = box.x + box.width / 2 + dx * i / 8;
                const y = box.y + box.height / 2 + dy * i / 8;
                await touch.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x, y }] });
            }
            await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        };
        await expect(page.locator('.homeScene span')).toHaveText('The Ferry Landing');
        await expect(page.locator('#chlo-toolbar-native-slot')).toBeHidden();
        await header.tap();
        await expect(page.locator('#homeMenu')).toBeVisible();
        await expect(header).toHaveAttribute('aria-expanded', 'true');
        await mobile.locator('.cm-menu').tap();
        await page.touchscreen.tap(370, 420);
        await expect(page.locator('#homeMenu')).toBeHidden();
        await openDefaultChat(page);
        const chat = page.locator('#chat');
        const normal = await chat.boundingBox();
        const edge = mobile.locator('.cm-edge');
        const toolbar = mobile.locator('#chlo-toolbar-mobile-slot > #extensionTopBar');
        await swipe(header, 0, 80);
        await expect(header).toHaveAttribute('aria-expanded', 'true');
        await expect(toolbar).toBeInViewport();
        await expect(toolbar.locator('.chlo-toolbar-label')).toHaveText(['Chats', 'Profiles', 'Files', 'New chat', 'Rename', 'Delete', 'Close']);
        await edge.tap();
        await expect(edge).toHaveAccessibleName('Show header');
        await expect(header).not.toBeInViewport();
        await expect(mobile.locator('.cm-menu')).not.toBeInViewport();
        await expect(page.locator('.drawer-toggle.stcs--char:visible')).toHaveCount(0);
        await expect(page.locator('#send_form')).toBeVisible();
        await expect.poll(async () => (await chat.boundingBox()).y).toBeLessThanOrEqual(1);
        expect((await chat.boundingBox()).height).toBeGreaterThan(normal.height);
        await edge.tap();
        await expect(header).toHaveAttribute('aria-expanded', 'false');
        await expect(header).toBeInViewport();
        await swipe(header, 0, -30);
        await expect(edge).toHaveAttribute('aria-expanded', 'false');
        await swipe(edge, 0, 70);
        await expect(edge).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('.drawer-toggle.stcs--char:visible')).toHaveCount(2);
        await header.tap();
        await mobile.locator('.cm-menu').tap();
        await expect(header).toHaveAttribute('aria-expanded', 'false');
        await expect(side).toBeVisible();
        expect((await side.boundingBox()).width).toBeLessThan(255);
        await expect(side.locator('.cm-links [data-tool]')).toHaveText([
            'Presets', 'Connections', 'Formatting', 'Lorebooks', 'User Settings', 'Wallpapers',
            'Regex', 'Extensions', 'Memory', 'Damon', 'Quick Replies',
        ]);
        await page.touchscreen.tap(370, 420);
        await expect(side).toBeHidden();
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(mobile).toBeHidden();
        await expect(page.locator('#rn-left-rail')).toBeVisible();
        await expect(page.locator('body')).not.toHaveClass(/chlo-phone/);
    });

    test('Mobile navigation returns from each section to the same sidebar link and scroll position', async ({ page }) => {
        test.setTimeout(60_000);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 390, height: 530 });
        await openDefaultChat(page);
        const side = page.locator('#cm-sidebar');
        const list = side.locator('.cm-links');
        const menu = page.locator('.cm-menu');
        await menu.tap();
        for (const [label, close] of [
            ['Connections', 'Close API Connections'], ['Presets', 'Close configuration'],
            ['Formatting', 'Close Advanced Formatting'], ['Lorebooks', 'Close Lorebooks'],
            ['User Settings', 'Close User Settings'], ['Wallpapers', 'Close Backgrounds'],
            ['Regex', 'Close Regex'], ['Extensions', 'Close extensions'], ['Memory', 'Close Memory'],
            ['Damon', 'Close assistant settings'], ['Quick Replies', 'Close Quick Replies'],
            ['Personas', 'Close Persona Management'],
        ]) {
            const link = side.getByRole('button', { name: label, exact: true });
            await link.scrollIntoViewIfNeeded();
            const scroll = await list.evaluate(node => node.scrollTop);
            await link.tap();
            await expect(side).toBeHidden();
            await page.getByRole('button', { name: close, exact: true }).tap();
            await expect(side).toBeVisible();
            await expect(link).toBeFocused();
            expect(await list.evaluate(node => node.scrollTop), label).toBe(scroll);
        }
        expect(await list.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
        const characters = side.getByRole('button', { name: 'Characters' });
        await characters.tap();
        await page.locator('#rm_button_back').tap();
        await expect(side).toBeHidden();
        await page.getByRole('button', { name: 'Close characters' }).tap();
        await expect(characters).toBeFocused();
        await side.getByRole('button', { name: 'Close menu' }).tap();
        await expect(side).toBeHidden();
        await expect(menu).toBeVisible();
        await page.locator('#persona-management-button .drawer-toggle').tap();
        await page.getByRole('button', { name: 'Close Persona Management' }).tap();
        await expect(side).toBeHidden();
        await expect(page.locator('.cm-dismiss')).toBeHidden();
        await page.locator('.cm-brand').tap();
        await page.getByRole('button', { name: 'Show connection profiles' }).tap();
        await page.getByRole('button', { name: 'Close connection profiles' }).tap();
        await expect(page.locator('.cm-brand')).toHaveAttribute('aria-expanded', 'true');
        await expect(side).toBeHidden();
    });

    test('Mobile navigation leaves chat in place and one tap dismisses each settings drawer', async ({ page }) => {
        test.setTimeout(60_000);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await openDefaultChat(page);
        const chat = page.locator('#chat');
        const original = await chat.boundingBox();
        await page.locator('.cm-menu').tap();
        const tools = await page.locator('.cm-links [data-tool]').evaluateAll(nodes =>
            nodes.map(n => [n.dataset.tool, n.getAttribute('aria-controls')]));
        await page.touchscreen.tap(370, 420);
        expect(tools).toHaveLength(11);
        for (const [key, id] of tools) {
            await openTool(page, key);
            const drawer = page.locator('#' + id);
            await expect(drawer).toBeVisible();
            await expect(page.locator('.cm-dismiss')).toBeVisible();
            const box = await drawer.boundingBox();
            expect(box.x, key).toBeCloseTo(0, 0);
            expect(box.x + box.width, key).toBeLessThanOrEqual(390 - 46);
            expect(await chat.boundingBox(), key).toEqual(original);
            await page.touchscreen.tap(370, 420);
            await expect(drawer).toBeHidden();
            await expect(page.locator('.cm-dismiss')).toBeHidden();
        }
        await page.locator('.cm-brand').tap();
        await page.locator('#extensionTopBarChatManager').tap();
        await expect(page.locator('#select_chat_popup')).toBeVisible();
        await page.touchscreen.tap(370, 420);
        await expect(page.locator('#select_chat_popup')).toBeHidden();
        await page.locator('.cm-menu').tap();
        await page.locator('#cm-sidebar').getByRole('button', { name: 'Journal' }).tap();
        await expect(page.locator('.homeScene')).toBeVisible();
    });

    test('API Connections fits a phone and shows only Chat Completion', async ({ page }) => {
        const drawer = page.locator('#rm_api_block');
        await openTool(page, 'api');
        await expect(drawer.getByRole('heading', { name: 'API Connections' })).toBeVisible();
        await expect.poll(async () => Math.abs((await drawer.boundingBox()).x)).toBeLessThanOrEqual(1);
        const box = await drawer.boundingBox();
        expect(box.width).toBeCloseTo(320, 0);
        await expect(drawer.getByLabel('Chat Completion Source')).toBeVisible();
        await expect(drawer.locator('#main_api')).toBeHidden();
        await expect(drawer.locator('#textgenerationwebui_api')).toBeHidden();
        const scroll = drawer.locator('.chlo-connection-scroll');
        expect(await scroll.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await drawer.getByRole('button', { name: 'Close API Connections' }).click();
        await expect(drawer).toBeHidden();
        const link = page.locator('#cm-sidebar [data-tool=api]');
        await expect(link).toBeFocused();
        await link.tap();
        await expect(drawer).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(link).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(page.locator('.cm-menu')).toBeFocused();
    });
});

for (const width of [1440, 390]) {
    test(`settings search follows new labels, translations and aliases at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await openTool(page, 'usersettings');
        const drawer = page.locator('#user-settings-block');
        const search = drawer.getByRole('searchbox', { name: 'Search settings' });
        const results = drawer.locator('.chlo-settings-results');
        await search.fill('QA control');
        await expect(results).toHaveText('No matching settings.');
        await drawer.locator('[data-settings-page="general"]').evaluate(root => {
            root.insertAdjacentHTML('beforeend', `
                <label for="qa-field">QA control</label><input id="qa-field">
                <label>QA wrapped<input data-setting-aliases="QA alias"></label>
            `);
        });
        await search.fill('QA');
        await expect(results.getByRole('button', { name: /^QA control/ })).toBeVisible();
        await drawer.locator('[for="qa-field"]').evaluate(label => { label.textContent = 'QA translated'; });
        await search.fill('translated');
        await expect(results.getByRole('button', { name: /^QA translated/ })).toBeVisible();
        await search.fill('QA alias');
        await results.getByRole('button', { name: /^QA wrapped/ }).click();
        await expect(drawer.getByLabel('QA wrapped')).toBeFocused();
        await drawer.getByRole('button', { name: 'Back', exact: true }).click();
        await search.clear();
        await expect(results).toBeEmpty();
    });

    test(`Lorebook filters reuse rows and update global badges while filtered at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await openTool(page, 'worldinfo');
        const search = page.locator('#chlo-lore-book-search');
        const list = page.locator('#chlo-lore-books');
        const city = list.locator('[data-lorebook="City notes"]');
        const row = await city.elementHandle();
        const option = await page.locator('#chlo-lore-chat-book option[value="City notes"]').elementHandle();
        await search.fill('NOTES');
        await expect(list.locator('.chlo-lore-book')).toHaveCount(2);
        expect(await row.evaluate(node => node.isConnected)).toBe(true);
        await page.locator('#world_info_depth').evaluate(input => {
            const original = input.value;
            for (const value of ['5', original]) {
                input.value = value;
                input.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });
        await expect(search).toHaveValue('NOTES');
        expect(await option.evaluate(node => node.isConnected)).toBe(true);
        await search.fill('Travel');
        await expect(city).toHaveCount(0);
        const global = page.locator('#world_info');
        const original = await global.evaluate(select => {
            const selected = $(select).val();
            const value = Array.from(select.options).find(option => option.text === 'City notes').value;
            $(select).val([value]).trigger('change');
            return selected;
        });
        await expect(page.locator('#chlo-lore-global-count')).toHaveText('· 1');
        await search.fill('no-such-book');
        await expect(list).toHaveText('No lorebooks match your search.');
        await search.clear();
        await expect(city.locator('.chlo-lore-badge')).toHaveText('Global');
        await global.evaluate((select, selected) => { $(select).val(selected).trigger('change'); }, original);
        await expect(city.locator('.chlo-lore-badge')).toHaveCount(0);
        expect(await row.evaluate(node => node.isConnected)).toBe(true);
    });
}

test('settings overviews route to working controls and search returns to its results', async ({ page }) => {
    const drawer = page.locator('#user-settings-block');
    const back = drawer.getByRole('button', { name: 'Back', exact: true });
    await page.locator('[data-rn-key="usersettings"]').click();

    await drawer.getByRole('button', { name: /^Chat & Messages/ }).click();
    await expect(drawer.locator('[data-settings-page="chat"]').getByRole('button')).toHaveCount(3);
    await expect(drawer.getByLabel('Enter to send')).toBeHidden();
    await drawer.getByRole('button', { name: /^Composer/ }).click();
    await drawer.getByLabel('Enter to send').selectOption('-1');
    await expect.poll(async () => JSON.parse(await readFile(path.join(dataRoot, 'default-user/settings.json'), 'utf8')).power_user.send_on_enter).toBe(-1);
    await back.click();
    await expect(drawer.getByRole('button', { name: /^Streaming/ })).toHaveCount(0);
    await back.click();
    await drawer.getByRole('button', { name: /^General/ }).click();
    await drawer.getByRole('button', { name: /^Imports/ }).click();
    await expect(drawer.getByLabel('Import Card Tags')).toBeHidden();
    await expect(drawer.getByLabel('Ask before importing a card’s lorebook')).toBeVisible();
    await back.click();
    await back.click();

    const search = drawer.getByRole('searchbox', { name: 'Search settings' });
    await search.fill('Strict_escaping');
    await drawer.getByRole('button', { name: /^STRICT_ESCAPING/ }).click();
    await expect(drawer.getByRole('heading', { name: 'Macros & Scripts' })).toBeVisible();
    await expect(drawer.getByLabel('STRICT_ESCAPING')).toBeFocused();
    await back.click();
    await expect(search).toHaveValue('Strict_escaping');

    await search.fill('Auto-swipe');
    await drawer.getByRole('button', { name: /^Enable auto-swipe/ }).click();
    await expect(drawer.getByRole('heading', { name: 'Auto-replies' })).toBeVisible();
    await expect(drawer.getByLabel('Minimum reply length (characters)')).toBeVisible();
    await expect(drawer.getByLabel('Enable auto-swipe')).toBeFocused();
});

test('native portrait preferences update immediately and persist without extension switches', async ({ page }) => {
    const persona = page.locator('#persona-management-button > .drawer-toggle');
    const rail = page.locator('[data-rn-manager-duplicate="personas"]');
    const mask = locator => locator.evaluate(el => getComputedStyle(el, '::before').maskImage);
    await page.evaluate(() => {
        const checkbox = document.getElementById('chlo-persona-portrait');
        checkbox.checked = false;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(persona).not.toHaveClass(/stcs--char/);
    await expect(rail).not.toHaveClass(/stcs--char/);
    await expect.poll(() => mask(persona)).toContain('/icons/persona-management.svg');
    await expect.poll(() => mask(rail.locator('.rn-manager-fallback'))).toContain('/icons/persona-management.svg');
    await expect.poll(async () => JSON.parse(await readFile(path.join(dataRoot, 'default-user/settings.json'), 'utf8')).extension_settings.identitySwitch.showPersonaAvatar).toBe(false);
    await page.reload();
    await page.locator('#rn-left-rail').waitFor();
    await expect(page.locator('#chlo-persona-portrait')).not.toBeChecked();
    await expect(persona).not.toHaveClass(/stcs--char/);
    expect(await mask(persona)).toContain('/icons/persona-management.svg');
    await page.evaluate(() => {
        const checkbox = document.getElementById('chlo-persona-portrait');
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(persona).toHaveClass(/stcs--char/);
    await expect(rail).toHaveClass(/stcs--char/);
    expect(await mask(persona)).toBe('none');
    await expect(rail.locator('.rn-manager-fallback')).toHaveCSS('visibility', 'hidden');
    await expect.poll(async () => JSON.parse(await readFile(path.join(dataRoot, 'default-user/settings.json'), 'utf8')).extension_settings.identitySwitch.showPersonaAvatar).toBe(true);
});

test('theme color, alpha, layout and checkbox controls preview until explicit Save', async ({ page }) => {
    const accountColor = async () => {
        const settings = JSON.parse(await readFile(path.join(dataRoot, 'default-user/settings.json'), 'utf8'));
        return settings.extension_settings.SillyTavernMoonlitEchoesTheme?.customTopBarColor;
    };
    const before = await accountColor();
    const result = await page.evaluate(async () => {
        const { themeCustomSettings } = await import('/scripts/chlolirium/moonlit-echoes/src/config/theme-settings.js');
        const ids = themeCustomSettings.filter(s => s.varId).map(s => {
            const prefix = s.type === 'color' ? `cts-${s.varId}-text` : s.type === 'slider' ? `cts-slider-${s.varId}` : s.type === 'checkbox' ? `cts-checkbox-${s.varId}` : `cts-${s.varId}`;
            return { id: s.varId, type: s.type, found: !!document.getElementById(prefix) };
        });
        const color = document.getElementById('cts-customTopBarColor-text');
        color.value = '#403020'; color.dispatchEvent(new Event('change', { bubbles: true }));
        const alpha = document.getElementById('cts-customTopBarColor-alpha');
        alpha.value = '40'; alpha.dispatchEvent(new Event('input', { bubbles: true }));
        const checkbox = document.getElementById('cts-checkbox-hideAvatarBorder');
        checkbox.checked = true; checkbox.dispatchEvent(new Event('change', { bubbles: true }));
        const s = SillyTavern.getContext().extensionSettings.SillyTavernMoonlitEchoesTheme;
        return { ids, color: s.customTopBarColor, railColor: getComputedStyle(document.getElementById('rn-left-rail')).backgroundColor, borderRule: document.getElementById('css-block-hideAvatarBorder')?.textContent };
    });
    const ids = result.ids.map(control => control.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['customThemeColor', 'customTopBarColor', 'chloLeftRailTint', 'chloEmojiTint']));
    expect(result.ids.filter(control => !control.found)).toEqual([]);
    expect(result.color).toBe('rgba(64, 48, 32, 0.4)');
    expect(result.railColor).toBe('rgba(64, 48, 32, 0.4)');
    expect(result.borderRule).toContain('border: unset');
    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    expect(await accountColor()).toBe(before);
    await page.evaluate(async () => (await import('/scripts/power-user.js')).saveTheme('QA explicit colors'));
    const saved = JSON.parse(await readFile(path.join(dataRoot, 'default-user/themes/QA explicit colors.json'), 'utf8'));
    expect(saved.chlo_appearance).toMatchObject({ customTopBarColor: result.color, hideAvatarBorder: true });
});

test('portrait circles share geometry in Navigator, clean toolbar and scaled layouts', async ({ page }) => {
    for (const scale of [1, 1.25, 1.5]) {
        for (const navigator of [true, false]) {
            const rects = await page.evaluate(({ scale, navigator }) => {
                document.documentElement.style.zoom = String(scale);
                document.body.classList.toggle('rivelle-navigator-enabled', navigator);
                return ['rightNavHolder', 'persona-management-button'].map(id => {
                    const e = document.querySelector(`#${id} > .drawer-toggle`);
                    e.classList.add('stcs--char'); e.style.setProperty('--stcs--avatar', 'url("/img/ai4.png")');
                    const r = e.getBoundingClientRect(), p = getComputedStyle(e, '::after');
                    return { center: r.y + r.height / 2, width: r.width, height: r.height, pseudoWidth: p.width, pseudoHeight: p.height, inset: p.top, transform: p.transform };
                });
            }, { scale, navigator });
            expect(rects[0], `${scale}, Navigator ${navigator}`).toEqual(rects[1]);
            expect(rects[0].height).toBe(rects[0].width);
            expect(rects[0].transform).toBe('none');
            expect(rects[0].inset).toBe('0px');
            expect(rects[0].center).toBeGreaterThan(rects[0].height / 2);
        }
    }
});

test('Composer Glass inserts repeated emoji at the caret and stays open during typing', async ({ page }) => {
    const picker = page.getByRole('dialog', { name: 'Emoji', exact: true });
    await expect(picker).toBeHidden();
    await showMessageBar(page);
    const textarea = page.locator('#send_textarea');
    await textarea.evaluate(e => {
        e.value = 'Hello there';
        e.dispatchEvent(new Event('input', { bubbles: true }));
        e.focus(); e.setSelectionRange(5, 5);
    });
    await page.locator('#addEmojiButton').click();
    await expect(picker.getByRole('searchbox')).toBeVisible();
    const smile = picker.getByRole('grid').getByRole('button', { name: 'Grinning Face', exact: true });
    await smile.click();
    await expect(textarea).toHaveValue('Hello😀 there');
    await smile.click();
    await expect(textarea).toHaveValue('Hello😀😀 there');
    await expect(picker.getByRole('group', { name: 'Recent', exact: true }).getByRole('button', { name: 'Grinning Face', exact: true })).toBeVisible();
    await textarea.press('End');
    await textarea.press('!');
    await expect(textarea).toHaveValue('Hello😀😀 there!');
    await expect(picker).toBeVisible();
    await textarea.press('Escape');
    await expect(picker).toBeHidden();
    await page.getByRole('button', { name: 'Insert emoji' }).click();
    await picker.getByRole('button', { name: 'Close emoji picker' }).click();
    await expect(picker).toBeHidden();
    await expect(textarea).toBeFocused();
});

test('Composer Glass draws categories immediately, limits the mounted grid, and supports keyboard search', async ({ page }) => {
    await showMessageBar(page);
    await page.locator('#addEmojiButton').click();
    const picker = page.getByRole('dialog', { name: 'Emoji', exact: true });
    await expect(picker.getByRole('grid').getByRole('button', { name: 'Grinning Face', exact: true })).toBeVisible();
    const reports = await picker.evaluate(panel => {
        const grid = panel.querySelector('[role="grid"]');
        return ['Flags', 'Food & Drink', 'Smileys & People'].map(name => {
            panel.querySelector(`nav button[aria-label="${name}"]`).click();
            const bounds = grid.getBoundingClientRect();
            const rows = [...grid.querySelectorAll('[role="row"]')];
            return {
                name: panel.querySelector('#chlo-emoji-category').textContent,
                actualRows: Number(grid.getAttribute('aria-rowcount')),
                drawnRows: rows.length,
                visibleEmoji: rows.some(row => {
                    const r = row.getBoundingClientRect();
                    return r.top < bounds.bottom && r.bottom > bounds.top && row.querySelector('button');
                }),
            };
        });
    });
    expect(reports.map(report => report.name)).toEqual(['Flags', 'Food & Drink', 'Smileys & People']);
    for (const report of reports) {
        expect(report.visibleEmoji).toBe(true);
        expect(report.drawnRows).toBeLessThan(report.actualRows);
    }
    const grid = picker.getByRole('grid');
    await grid.focus();
    await grid.press('Control+End');
    const lastRow = await grid.evaluate(element => ({
        last: element.querySelector('[role="row"]:last-child')?.getAttribute('aria-rowindex'),
        total: element.getAttribute('aria-rowcount'),
        focused: Boolean(document.getElementById(element.getAttribute('aria-activedescendant'))),
    }));
    expect(lastRow.last).toEqual(lastRow.total);
    expect(lastRow.focused).toBe(true);

    const search = picker.getByRole('searchbox');
    await search.fill('red heart');
    await expect(grid.getByRole('button', { name: 'Red Heart', exact: true })).toBeVisible();
    await search.press('ArrowDown');
    await expect(grid).toBeFocused();
    await grid.press('Enter');
    await expect(page.locator('#send_textarea')).toHaveValue('❤️');
    await expect(picker).toBeVisible();
});

test('Composer Glass shows cached recents before the catalogue and retains legacy tone preferences', async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('emoji-mart.last', JSON.stringify('heart'));
        localStorage.setItem('emoji-mart.frequently', JSON.stringify({ heart: 3, '+1': 2 }));
        if (!localStorage.getItem('emoji-mart.skin')) localStorage.setItem('emoji-mart.skin', '4');
    });
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/emoji-picker/vendor/data.json', async route => {
        await held;
        await route.continue();
    });
    await page.reload();
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await expect(page.locator('#chlo-emoji-panel')).toBeAttached();
    await showMessageBar(page);
    await page.locator('#addEmojiButton').click();
    const picker = page.getByRole('dialog', { name: 'Emoji', exact: true });
    try {
        await expect(picker.getByRole('button', { name: 'Party Popper' })).toBeVisible();
        await expect(picker.getByRole('status')).toHaveText('Loading emoji…');
        await picker.getByRole('button', { name: 'Party Popper' }).click();
        await expect(page.locator('#send_textarea')).toHaveValue('🎉');
    } finally {
        release();
    }
    const recent = picker.getByRole('group', { name: 'Recent', exact: true });
    await expect(recent.getByRole('button', { name: 'Red Heart' })).toBeVisible();
    await expect(recent.getByRole('button', { name: 'Thumbs Up' })).toHaveText('👍🏽');
    await picker.getByRole('button', { name: 'Choose default skin tone' }).click();
    await expect(picker.getByRole('button', { name: 'Medium', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await picker.getByRole('button', { name: 'Dark', exact: true }).click();
    await expect(recent.getByRole('button', { name: 'Thumbs Up' })).toHaveText('👍🏿');
    await expect.poll(() => page.evaluate(() => localStorage.getItem('emoji-mart.skin'))).toBe('6');
    await page.locator('#send_textarea').press('Escape');
    await page.reload();
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await expect(page.locator('#chlo-emoji-panel')).toBeAttached();
    await showMessageBar(page);
    await page.locator('#addEmojiButton').click();
    await expect(recent.getByRole('button', { name: 'Party Popper' })).toBeVisible();
    await expect(recent.getByRole('button', { name: 'Thumbs Up' })).toHaveText('👍🏿');
});

test('Composer Glass stays clear of wide chats and the phone keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await page.evaluate(() => document.body.classList.remove('no-blur'));
    await page.addStyleTag({ content: 'em-emoji-picker{position:fixed!important;bottom:3px!important;right:124px!important;transform:none!important;}' });
    // The full-width Journal has no space for a picker beside the composer.
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Seraphina'), { switchMenu: false });
    });
    await showMessageBar(page);
    await page.locator('#addEmojiButton').click();
    const picker = page.getByRole('dialog', { name: 'Emoji', exact: true });
    await picker.getByRole('grid').waitFor();
    const desktop = await picker.evaluate(e => {
        const rules = getComputedStyle(e);
        const rect = e.getBoundingClientRect();
        return {
            right: window.innerWidth - rect.right,
            bottom: window.innerHeight - rect.bottom,
            blur: rules.backdropFilter,
            surface: rules.backgroundColor,
            gridBackground: getComputedStyle(e.querySelector('[role="grid"]')).backgroundColor,
            icon: getComputedStyle(e.querySelector('.chlo-emoji-icon')).maskImage,
            width: rect.width,
        };
    });
    expect(desktop.right).toBeGreaterThanOrEqual(8);
    expect(desktop.bottom).toBeCloseTo(3, 0);
    expect(desktop.blur).toBe('blur(12px)');
    expect(desktop.surface).toMatch(/ \/ 0\.55\)$/);
    expect(desktop.gridBackground).toBe('rgba(0, 0, 0, 0)');
    expect(desktop.icon).toContain('/icons/lucide/x.svg');
    expect(desktop.width).toBeLessThanOrEqual(370);

    const bounds = () => picker.evaluate(e => {
        const chat = document.querySelector('#sheld').getBoundingClientRect();
        const composer = document.querySelector('#send_form').getBoundingClientRect();
        const panel = e.getBoundingClientRect();
        return { sideGap: panel.left - Math.max(chat.right, composer.right), composerGap: composer.top - panel.bottom };
    });
    expect((await bounds()).sideGap).toBeGreaterThanOrEqual(11);
    await page.locator('#sheld').evaluate(e => { e.style.width = '80vw'; });
    await expect.poll(async () => (await bounds()).composerGap).toBeGreaterThanOrEqual(7);
    await page.locator('#sheld').evaluate(e => { e.style.removeProperty('width'); });
    await expect.poll(async () => (await bounds()).sideGap).toBeGreaterThanOrEqual(11);

    await page.evaluate(() => document.body.classList.add('no-blur'));
    const tintOnly = await picker.evaluate(e => {
        const rules = getComputedStyle(e);
        return { surface: rules.backgroundColor, blur: rules.backdropFilter };
    });
    expect(tintOnly.surface).toMatch(/ \/ 0\.76\)$/);
    expect(tintOnly.blur).toBe('none');

    await page.setViewportSize({ width: 390, height: 844 });
    await picker.getByRole('button', { name: 'Close emoji picker' }).click();
    await showMessageBar(page);
    await page.locator('#addEmojiButton').click();
    await expect(picker.getByRole('searchbox')).not.toBeFocused();
    const composerGap = await picker.evaluate(e => document.getElementById('send_form').getBoundingClientRect().top - e.getBoundingClientRect().bottom);
    expect(composerGap).toBeGreaterThanOrEqual(7);
    await page.evaluate(() => {
        Object.defineProperty(window.visualViewport, 'height', { value: 376, configurable: true });
        window.visualViewport.dispatchEvent(new Event('resize'));
    });
    const phone = await picker.boundingBox();
    expect(phone.x).toBeGreaterThanOrEqual(7);
    expect(phone.y).toBeGreaterThanOrEqual(7);
    expect(phone.x + phone.width).toBeLessThanOrEqual(383);
    expect(phone.y + phone.height).toBeLessThanOrEqual(369);
    await expect(picker.getByRole('grid')).toBeVisible();
});

test('classic navigation uses shared menu blur and keeps custom tints and emoji glass in UI themes', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.evaluate(() => {
        document.body.classList.remove('no-blur');
        document.documentElement.style.setProperty('--blurStrength', '8');
    });
    await showMessageBar(page);
    await page.locator('#addEmojiButton').click();
    await page.locator('[data-rn-key="usersettings"]').click();
    const drawer = page.locator('#user-settings-block');
    await drawer.getByRole('button', { name: /^Interface Theme/ }).click();
    await drawer.getByRole('button', { name: /^Theme & Colors/ }).click();
    const colors = drawer.locator('[data-settings-page="appearance-colors"]');
    const picker = page.locator('#chlo-emoji-panel');

    const blur = name => colors.getByLabel(`${name} · blur`, { exact: true });
    const filter = selector => page.locator(selector).evaluate(e => getComputedStyle(e).backdropFilter);
    const surface = selector => page.locator(selector).evaluate(e => getComputedStyle(e).backgroundColor);
    const panel = name => colors.locator('summary').filter({ hasText: new RegExp(`^${name}$`) });
    async function editTint(name, color, opacity) {
        const hex = colors.getByLabel(`${name} · hex value`, { exact: true });
        await hex.fill(color);
        await hex.press('Tab');
        await colors.getByLabel(`${name} · opacity`, { exact: true }).fill(opacity);
    }
    await expect(blur('Top bar')).toHaveCount(0);
    await expect(blur('Left rail')).toHaveCount(0);
    expect(await surface('#rn-left-rail')).toBe(await surface('#rn-top-bar'));
    await panel('Top bar').click();
    await editTint('Top bar', '#46352c', '54');
    expect(await surface('#rn-top-bar')).toBe('rgba(70, 53, 44, 0.54)');
    expect(await surface('#rn-left-rail')).toBe(await surface('#rn-top-bar'));
    await panel('Left rail').click();
    const railMode = colors.getByLabel('Left rail background', { exact: true });
    await expect(railMode).toHaveValue('top-bar');
    await railMode.selectOption('custom');
    await editTint('Left rail', '#2d3641', '68');
    expect(await surface('#rn-left-rail')).toBe('rgba(45, 54, 65, 0.68)');
    for (const selector of ['#rn-top-bar', '#rn-left-rail']) {
        const style = await page.locator(selector).evaluate(e => {
            const rules = getComputedStyle(e);
            return { blur: rules.backdropFilter, backgroundImage: rules.backgroundImage, shadow: rules.boxShadow };
        });
        expect(style.blur).toBe('blur(8px)');
        expect(style.backgroundImage).toBe('none');
        expect(style.shadow).toBe('none');
    }
    expect(await filter('#top-bar')).toBe('blur(8px)');
    await page.evaluate(() => document.documentElement.style.setProperty('--blurStrength', '5'));
    expect(await filter('#rn-top-bar')).toBe('blur(5px)');
    expect(await filter('#rn-left-rail')).toBe('blur(5px)');
    expect(await picker.evaluate(e => getComputedStyle(e).backgroundImage)).toContain('linear-gradient');

    await colors.locator('summary').filter({ hasText: /^Emoji picker$/ }).click();
    const mode = colors.getByLabel('Emoji picker background', { exact: true });
    const opacity = colors.getByLabel('Emoji picker · opacity', { exact: true });
    await mode.selectOption({ label: 'Match top bar' });
    await expect(opacity).toBeHidden();
    expect(await surface('#chlo-emoji-panel')).toBe(await surface('#rn-top-bar'));
    await blur('Emoji picker').fill('0');
    expect(await filter('#chlo-emoji-panel')).toBe('none');
    expect(await filter('#rn-top-bar')).toBe('blur(5px)');
    expect(await surface('#chlo-emoji-panel')).toBe(await surface('#rn-top-bar'));
    await mode.selectOption('custom');
    const hex = colors.getByLabel('Emoji picker · hex value', { exact: true });
    await hex.fill('#674759');
    await hex.press('Tab');
    await opacity.fill('63');
    const exactBlur = colors.getByLabel('Emoji picker · blur value', { exact: true });
    await exactBlur.fill('50');
    await exactBlur.press('Tab');
    await expect(blur('Emoji picker')).toHaveValue('20');
    await expect(exactBlur).toHaveValue('20');
    expect(await filter('#chlo-emoji-panel')).toBe('blur(20px)');
    await blur('Emoji picker').fill('9');
    expect(await surface('#chlo-emoji-panel')).toBe('rgba(103, 71, 89, 0.63)');
    await page.evaluate(() => document.body.classList.add('no-blur'));
    expect(await picker.evaluate(e => getComputedStyle(e).backdropFilter)).toBe('none');
    expect(await surface('#chlo-emoji-panel')).toBe('rgba(103, 71, 89, 0.63)');
    expect(await page.locator('#rn-left-rail').evaluate(e => getComputedStyle(e).backdropFilter)).toBe('none');
    await page.evaluate(() => document.body.classList.remove('no-blur'));
    expect(await filter('#rn-left-rail')).toBe('blur(5px)');
    expect(await filter('#chlo-emoji-panel')).toBe('blur(9px)');

    await colors.getByText('Theme actions', { exact: true }).click();
    const saved = page.waitForEvent('download');
    await colors.getByRole('button', { name: 'Export theme', exact: true }).click();
    const exported = JSON.parse(await readFile(await (await saved).path(), 'utf8'));
    expect(exported.chlo_appearance).toMatchObject({
        chloEmojiBackgroundMode: 'custom',
        chloEmojiTint: 'rgba(103, 71, 89, 0.63)',
        chloLeftRailBackgroundMode: 'custom',
        chloLeftRailTint: 'rgba(45, 54, 65, 0.68)',
        chloEmojiBlur: '9',
    });
    expect(exported.chlo_appearance).not.toHaveProperty('chloTopBarBlur');
    expect(exported.chlo_appearance).not.toHaveProperty('chloLeftRailBlur');
});

test('legacy backend controls stay out of every Chat Completion tab', async ({ page }) => {
    await page.locator('[data-rn-key="aiconfig"]').click();
    const drawer = page.locator('#left-nav-panel');
    const legacy = [
        '#kobold_api-presets', '#novel_api-presets', '#textgenerationwebui_api-presets',
        '#range_block', '#range_block_novel', '#common-gen-settings-block', '#ai_module_block_novel',
        '#kobold_api-settings', '#novel_api-settings', '#textgenerationwebui_api-settings',
    ];
    const visibleLegacy = drawer.locator(legacy.map(selector => selector + ':visible').join(', '));

    for (const [tab, content] of [
        ['presets', '#chlo-preset-collection'],
        ['parameters', '.chlo-parameter-overview'],
        ['prompts', '#completion_prompt_manager'],
    ]) {
        await drawer.locator(`#openai-tab-btn-${tab}`).click();
        await expect(drawer.locator(`#openai-tab-content-${tab}`).locator(content)).toBeVisible();
        await expect(visibleLegacy).toHaveCount(0);
    }

    // Legacy backend initializers may still apply inline display values.
    await drawer.locator(legacy.join(', ')).evaluateAll(nodes => {
        for (const node of nodes) node.style.display = 'block';
    });
    await expect(visibleLegacy).toHaveCount(0);
});

test('chat completion tabs preserve native controls through tab switching and disable/enable', async ({ page }) => {
    await page.locator('[data-rn-key="aiconfig"]').click();
    await page.locator('#openai-tab-btn-prompts').waitFor();
    const original = await page.locator('#completion_prompt_manager').elementHandle();
    await page.locator('#openai-tab-btn-prompts').click();
    await expect(page.locator('#openai-tab-content-prompts')).toHaveClass(/active/);
    await page.evaluate(() => window.ChatCompletionTabs.openAITabManager.setEnabled(false));
    expect(await page.locator('#completion_prompt_manager').evaluate((e, original) => e === original, original)).toBe(true);
    await expect(page.locator('.openai-tab-buttons')).toBeHidden();
    await page.evaluate(() => window.ChatCompletionTabs.openAITabManager.setEnabled(true));
    await page.locator('#openai-tab-btn-parameters').click();
    await expect(page.locator('#openai-tab-content-parameters')).toHaveClass(/active/);
    await expect(page.locator('#completion_prompt_manager')).toHaveCount(1);
});

test('Quick Persona switches the native persona and updates both portrait controls', async ({ page }) => {
    await showMessageBar(page);
    await page.locator('#quickPersona').click();
    await page.locator('#quickPersonaMenu').waitFor();
    const second = page.locator('#quickPersonaMenu img[src*="qa-second.png"]');
    await second.click();
    await expect.poll(async () => page.evaluate(() => document.querySelector('#persona-management-button > .drawer-toggle').style.getPropertyValue('--stcs--avatar'))).toContain('qa-second.png');
    await expect(page.locator('#quickPersonaImg')).toHaveAttribute('src', /qa-second\.png/);
});

test('repeated class changes keep one focus reset handler and native buttons activate once', async ({ page }) => {
    await page.evaluate(async () => {
        const panel = document.createElement('section');
        panel.id = 'qa-keyboard';
        panel.className = 'scroll-reset-container';
        panel.innerHTML = '<button class="menu_button" type="button">Action</button><div class="menu_button" tabindex="4">Custom</div>';
        const add = panel.addEventListener.bind(panel);
        panel.addEventListener = (name, ...args) => {
            if (name === 'focusout') panel.dataset.binds = String(Number(panel.dataset.binds || 0) + 1);
            return add(name, ...args);
        };
        panel.querySelector('button').onclick = () => { panel.dataset.clicks = String(Number(panel.dataset.clicks || 0) + 1); };
        document.body.append(panel);
        for (const cls of ['disabled', 'another-class', 'disabled']) {
            panel.classList.toggle(cls);
            await new Promise(resolve => requestAnimationFrame(resolve));
        }
    });
    const panel = page.locator('#qa-keyboard');
    await expect(panel).toHaveAttribute('data-binds', '1');
    await expect(panel.locator('div')).toHaveAttribute('tabindex', '4');
    // Exercise native activation in the topmost focus scope, even with a startup notice.
    await panel.evaluate(node => {
        const dialog = document.createElement('dialog');
        document.body.append(dialog);
        dialog.append(node);
        dialog.showModal();
    });
    await panel.getByRole('button', { name: 'Action', exact: true }).press('Enter');
    await expect(panel).toHaveAttribute('data-clicks', '1');
});

test('Persona Management uses one docked banner drawer and preserves native edits', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await openDefaultChat(page);
    const first = await page.evaluate(async () => {
        const { getUserAvatars, initPersona, setUserAvatar } = await import('/scripts/personas.js');
        const avatars = await getUserAvatars(false);
        const first = avatars.find(id => id !== 'qa-second.png');
        await initPersona(first, 'Lee Drasa', 'Architect and book collector.', '', { silent: true });
        await initPersona('qa-second.png', 'Lans', 'Enjoys photography.', '', { silent: true });
        await getUserAvatars();
        await setUserAvatar('qa-second.png');
        await setUserAvatar(first);
        return first;
    });

    await page.locator('#persona-management-button > .drawer-toggle').click();
    const drawer = page.getByRole('region', { name: 'Persona Management', exact: true });
    const switcher = drawer.getByRole('group', { name: 'Switch persona' });
    const lee = switcher.getByRole('button', { name: 'Lee Drasa' });
    const lans = switcher.getByRole('button', { name: 'Lans' });
    const description = drawer.getByRole('textbox', { name: 'Persona Description' });
    await expect(lee).toHaveAttribute('aria-pressed', 'true');
    await expect(drawer.locator('.rpp-banner-image')).toHaveAttribute('src', new RegExp(encodeURIComponent(first) + '$'));
    await expect(description).toHaveValue('Architect and book collector.');
    await expect(description).toBeInViewport();
    await expect(drawer.locator('.rpp-banner')).toHaveCount(1);
    await expect(drawer.locator('#persona-management-block, #persona_grid_toggle, .ch_description')).toHaveCount(0);
    expect(await lee.evaluate(el => el.tagName)).toBe('BUTTON');
    await lans.focus();
    await lans.press('Enter');
    await expect(description).toHaveValue('Enjoys photography.');
    await lee.press('Space');
    await expect(description).toHaveValue('Architect and book collector.');

    const [panelBox, railBox, chatBox] = await Promise.all([
        drawer.boundingBox(), page.locator('#rn-left-rail').boundingBox(), page.locator('#sheld').boundingBox(),
    ]);
    expect(Math.abs(panelBox.x - railBox.width)).toBeLessThan(2);
    expect(chatBox.x).toBeGreaterThanOrEqual(panelBox.x + panelBox.width - 2);

    await description.fill('Architect. Collects illustrated maps.');
    await drawer.locator('#rpp-prompt-placement > summary').click();
    await drawer.getByLabel('Persona description position').selectOption('4');
    await drawer.getByLabel('Depth:').fill('6');
    await drawer.locator('#rpp-prompt-placement > summary').click();

    await drawer.locator('#rpp-actions > summary').click();
    await expect(drawer.getByRole('button', { name: 'Change persona image' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Backup personas' })).toBeVisible();
    await drawer.locator('#rpp-actions > summary').press('Escape');
    await expect(drawer.getByRole('button', { name: 'Change persona image' })).toBeHidden();

    await drawer.getByRole('button', { name: 'Find personas' }).click();
    await drawer.getByRole('searchbox', { name: 'Find a persona' }).fill('Lans');
    await expect(lee).toHaveCount(0);
    await expect(description).toHaveValue('Architect. Collects illustrated maps.');
    await lans.click();
    await expect(lans).toHaveAttribute('aria-pressed', 'true');
    await expect(drawer.locator('.rpp-banner-image')).toHaveAttribute('src', /qa-second\.png$/);
    await expect(description).toHaveValue('Enjoys photography.');
    await drawer.getByRole('button', { name: 'Find personas' }).click();
    await lee.click();
    await expect(description).toHaveValue('Architect. Collects illustrated maps.');
    await drawer.locator('#rpp-prompt-placement > summary').click();
    await expect(drawer.getByLabel('Depth:')).toHaveValue('6');
    await drawer.locator('#rpp-connections > summary').click();
    await expect(drawer.locator('#lock_persona_default')).toBeVisible();
    await drawer.locator('#rpp-global-settings > summary').click();
    await expect(drawer.getByLabel('Auto-lock a chosen persona to the chat')).toBeVisible();
    await drawer.getByRole('button', { name: 'New persona' }).click();
    const createDialog = page.locator('dialog[open]');
    await expect(createDialog.getByText('Enter a name for this persona:', { exact: true })).toBeVisible();
    await createDialog.locator('.popup-button-cancel').click();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(drawer).toBeVisible();
    const mobileBox = await drawer.boundingBox();
    expect(mobileBox.x).toBeCloseTo(0, 0);
    expect(mobileBox.width).toBeCloseTo(320, 0);
    await drawer.getByRole('button', { name: 'Close Persona Management' }).click();
    await expect(drawer).toBeHidden();
});

test('native character and persona drawers, Courtyard layouts and character switching remain usable', async ({ page }) => {
    await page.locator('#rightNavHolder > .drawer-toggle').click();
    await expect(page.locator('#right-nav-panel')).toHaveClass(/openDrawer/);
    await page.locator('#rightNavHolder > .drawer-toggle').click();
    await expect(page.locator('#right-nav-panel')).toHaveClass(/closedDrawer/);
    await page.locator('#persona-management-button > .drawer-toggle').click();
    await expect(page.locator('#PersonaManagement')).toHaveClass(/openDrawer/);
    await expect(page.locator('#PersonaManagement .rpp-banner')).toBeVisible();
    await expect(page.locator('#PersonaManagement #persona_grid_toggle')).toBeHidden();
    await page.locator('#persona-management-button > .drawer-toggle').click();
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'QA Second Character');
        form.set('first_mes', 'Hello from the QA fixture.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error(`Could not create QA character: ${response.status}`);
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Seraphina'));
    });
    await page.locator('#rightNavHolder > .drawer-toggle').click({ button: 'right' });
    const choice = page.locator('.stis--ctxItem').filter({ hasText: 'QA Second Character' });
    await choice.click();
    await expect.poll(() => page.evaluate(() => SillyTavern.getContext().name2)).toBe('QA Second Character');
    await expect(page.locator('.stis--ctxMenu')).toHaveCount(0);
});


async function expectLorebookControlsToFit(row) {
    const phone = await row.evaluate(element => !!element.closest('.chlo-phone'));
    expect(await row.evaluate(element => {
        const bounds = element.getBoundingClientRect();
        const controls = [...element.querySelectorAll('button, select, input')].filter(control => control.getClientRects().length).map(control => control.getBoundingClientRect());
        const centers = controls.map(control => Math.round(control.top + control.height / 2));
        const lines = new Set(centers).size;
        return {
            count: controls.length,
            aligned: lines === 1,
            fits: controls.every(control => control.width > 0 && control.left >= bounds.left && control.right <= bounds.right),
        };
    })).toEqual({ count: phone ? 3 : 7, aligned: true, fits: true });
}

test('Lorebook tabs keep one width beside centered and right-aligned chat', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 900 });
    await openDefaultChat(page);
    await page.evaluate(async () => {
        const { power_user } = await import('/scripts/power-user.js');
        power_user.chat_width = 48;
        document.documentElement.style.setProperty('--sheldWidth', '48vw');
    });
    const positionChat = mode => page.evaluate(async position => {
        const { power_user } = await import('/scripts/power-user.js');
        const { applyChatAppearance } = await import('/scripts/chlolirium/moonlit-echoes/src/services/chat-controls.js');
        power_user.chat_appearance.position = position;
        applyChatAppearance(power_user);
    }, mode);
    await positionChat('center');
    const chat = page.locator('#sheld');
    const centered = await chat.boundingBox();
    await positionChat('right');
    const right = await chat.boundingBox();
    await positionChat('center');

    await page.locator('#rn-left-rail [data-rn-key="worldinfo"]').click();
    const drawer = page.locator('#WorldInfo');
    const library = drawer.getByRole('tabpanel', { name: 'Library' });
    await expect(library).toBeVisible();
    await expect(drawer).toHaveCSS('width', '720px');
    const libraryChat = await chat.boundingBox();
    await library.getByRole('button', { name: 'City notes', exact: true }).click();
    const entries = drawer.getByRole('tabpanel', { name: 'Entries' });
    const open = entries.getByRole('button', { name: 'Harbor district', exact: true });
    await expect(open).toBeVisible();
    const list = await drawer.boundingBox();
    expect(list.width).toBe(720);
    const moved = await chat.boundingBox();
    expect(moved.x).toBeCloseTo(libraryChat.x, 0);
    expect(moved.width).toBeCloseTo(libraryChat.width, 0);
    expect(moved.x).toBeGreaterThan(centered.x);
    expect(moved.x).toBeCloseTo(list.x + list.width, 0);

    await positionChat('right');
    const rightBesideList = await chat.boundingBox();
    expect(rightBesideList.x).toBeCloseTo(right.x, 0);
    expect(rightBesideList.width).toBeCloseTo(right.width, 0);

    await open.click();
    const editor = drawer.getByRole('region', { name: 'Edit entry' });
    await expect(editor).toBeVisible();
    expect((await editor.boundingBox()).x).toBeCloseTo(list.x + list.width, 0);
    for (const width of [1920, 1180]) {
        await page.setViewportSize({ width, height: 900 });
        const pane = await editor.boundingBox();
        const beside = await chat.boundingBox();
        expect(pane.width).toBeGreaterThanOrEqual(339);
        expect(beside.x).toBeGreaterThanOrEqual(pane.x + pane.width - 1);
        expect(beside.width).toBeGreaterThanOrEqual(319);
        expect(width - (beside.x + beside.width)).toBeCloseTo(1920 - (right.x + right.width), 0);
    }
    await expect(page.locator('body')).toHaveAttribute('data-chat-position', 'right');

    await page.setViewportSize({ width: 390, height: 840 });
    await expect(entries).toBeHidden();
    expect(await editor.evaluate(pane => {
        const drawer = pane.parentElement;
        const style = getComputedStyle(drawer);
        return drawer.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - pane.getBoundingClientRect().width;
    })).toBeCloseTo(0, 0);
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await expect(entries).toBeVisible();
    await page.setViewportSize({ width: 1920, height: 900 });
    await drawer.getByRole('button', { name: 'Close Lorebooks' }).click();
    await expect(drawer).not.toHaveClass(/openDrawer/);
    const restored = await chat.boundingBox();
    expect(restored.x).toBeCloseTo(right.x, 0);
    expect(restored.width).toBeCloseTo(right.width, 0);
});

test('Lorebook Entries keep rows even and share the saved desktop width with Library and Settings', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1920, height: 900 });
    const drawer = page.locator('#WorldInfo');
    const grip = drawer.getByRole('separator', { name: 'Resize Lorebooks' });
    const rows = drawer.locator('.chlo-lore-entry-row');
    const openBook = async () => {
        if (!await drawer.isVisible()) await page.locator('#rn-left-rail [data-rn-key="worldinfo"]').click();
        await drawer.getByRole('tab', { name: 'Library' }).click();
        await drawer.getByRole('button', { name: 'City notes', exact: true }).click();
    };
    await openBook();
    await expect(rows).toHaveCount(2);
    await expect(grip).toHaveAttribute('aria-valuenow', '720');

    const title = rows.first().locator('.chlo-lore-row-title');
    const setTitle = text => title.evaluate((element, value) => {
        element.textContent = value;
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
    }, text);
    expect(await setTitle('[CHAPTER 001] - The Lanterns of the Old Harbor')).toBe(1);
    expect(await setTitle('The harbor district and the mystery of the missing ship from the northern islands')).toBe(2);
    expect(await rows.evaluateAll(items => items.map(row => row.offsetHeight))).toEqual([52, 52]);
    await expectLorebookControlsToFit(rows.first());
    expect(await setTitle('A very long title with details about the watchtower and the harbor. '.repeat(3))).toBeGreaterThan(2);
    expect((await rows.first().boundingBox()).height).toBeGreaterThan(52);
    expect(await title.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);

    const drag = async (delta, cancel = false) => {
        const { x, y, width, height } = await grip.boundingBox();
        await page.mouse.move(x + width / 2, y + height / 2);
        await page.mouse.down();
        await page.mouse.move(x + width / 2 + delta, y + height / 2, { steps: 4 });
        if (cancel) await page.keyboard.press('Escape');
        await page.mouse.up();
    };
    const saved = page.waitForResponse(response => response.url().endsWith('/api/settings/save') && response.ok()
        && response.request().postDataJSON().accountStorage?.['damon-lore-width'] === '800');
    await drag(80);
    await expect(drawer).toHaveCSS('width', '800px');
    await saved;
    await page.reload();
    await page.waitForFunction(() => !document.getElementById('preloader'));
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await openBook();
    await expect(grip).toHaveAttribute('aria-valuenow', '800');
    const chat = page.locator('#sheld');
    const beside = await chat.boundingBox();
    for (const name of ['Library', 'Settings', 'Entries']) {
        await drawer.getByRole('tab', { name, exact: true }).click();
        await expect(drawer).toHaveCSS('width', '800px');
        expect((await chat.boundingBox()).x).toBeCloseTo(beside.x, 0);
    }
    await page.setViewportSize({ width: 390, height: 840 });
    for (const name of ['Library', 'Settings', 'Entries']) {
        await drawer.getByRole('tab', { name, exact: true }).click();
        await expect(grip).toBeHidden();
        await expect(drawer).toHaveCSS('width', '320px');
    }
    await expectLorebookControlsToFit(rows.first());
    await page.setViewportSize({ width: 1920, height: 900 });
    await expect(drawer).toHaveCSS('width', '800px');
    await grip.press('ArrowLeft');
    await expect(drawer).toHaveCSS('width', '790px');
    await drag(-100, true);
    await expect(drawer).toHaveCSS('width', '790px');
    await drag(150);
    await expect(drawer).toHaveCSS('width', '900px');
    for (const name of ['Entries', 'Settings', 'Library']) {
        await drawer.getByRole('tab', { name, exact: true }).click();
        await expect(grip).toBeVisible();
        await drag(-80);
        await expect(drawer).toHaveCSS('width', name === 'Entries' ? '820px' : '640px');
        await grip.dblclick();
        await expect(drawer).toHaveCSS('width', '720px');
    }
    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    const settings = JSON.parse(await readFile(path.join(dataRoot, 'default-user', 'settings.json'), 'utf8'));
    expect(settings.accountStorage).not.toHaveProperty('damon-lore-width');
});

test('Lorebooks Library saves book and divider order across mouse, keyboard and touch moves', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1520, height: 900 });
    const railButton = page.locator('#rn-left-rail [data-rn-key="worldinfo"]');
    const drawer = page.locator('#WorldInfo');
    const library = drawer.getByRole('tabpanel', { name: 'Library' });
    const list = library.locator('#chlo-lore-books');
    const titles = list.locator('.chlo-lore-book-title, .chlo-lore-divider-title');
    const addDivider = library.getByRole('button', { name: 'Add divider' });
    const dialog = page.locator('dialog[open]');
    const handle = list.getByRole('button', { name: 'Move divider: Story notes' });

    await railButton.click();
    const originalBooks = await titles.allTextContents();
    expect(originalBooks).toEqual(['City notes', 'Eldoria', 'QA Ledger', 'Travel notes']);
    await addDivider.click();
    await dialog.locator('.popup-input').fill('Story notes');
    await dialog.getByRole('button', { name: 'Add divider' }).click();
    await expect(titles).toHaveText(['Story notes', ...originalBooks]);
    await handle.press('ArrowDown');
    await expect(titles).toHaveText(['City notes', 'Story notes', 'Eldoria', 'QA Ledger', 'Travel notes']);

    const book = name => list.getByRole('button', { name, exact: true });
    const icon = name => book(name).locator('.chlo-lore-row-icon');
    async function dragDown(source, destination) {
        const grip = await source.boundingBox();
        const target = await destination.boundingBox();
        const x = grip.x + grip.width / 2;
        await page.mouse.move(x, grip.y + grip.height / 2);
        await page.mouse.down();
        await page.mouse.move(x, target.y + target.height - 4, { steps: 20 });
        await page.mouse.up();
    }
    await dragDown(handle, book('QA Ledger'));
    await expect(titles).toHaveText(['City notes', 'Eldoria', 'QA Ledger', 'Story notes', 'Travel notes']);
    await expect(icon('City notes')).toHaveCSS('cursor', 'grab');
    await dragDown(book('City notes').locator('.chlo-lore-book-title'), book('Travel notes'));
    await expect(titles).toHaveText(['City notes', 'Eldoria', 'QA Ledger', 'Story notes', 'Travel notes']);
    await dragDown(icon('City notes'), book('Travel notes'));
    const reordered = ['Eldoria', 'QA Ledger', 'Story notes', 'Travel notes', 'City notes'];
    await expect(titles).toHaveText(reordered);

    const search = library.getByRole('searchbox', { name: 'Find a lorebook' });
    await search.fill('notes');
    await expect(titles).toHaveText(['Travel notes', 'City notes']);
    await book('City notes').press('Alt+ArrowUp');
    await expect(titles).toHaveText(['City notes', 'Travel notes']);
    await search.clear();
    await expect(titles).toHaveText(['Eldoria', 'QA Ledger', 'Story notes', 'City notes', 'Travel notes']);
    await search.fill('notes');
    await book('City notes').press('Alt+ArrowDown');
    await search.clear();
    await expect(titles).toHaveText(reordered);

    await page.evaluate(async () => (await import('/script.js')).saveSettings());
    await page.reload();
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    if (!await library.isVisible()) await railButton.click();
    await expect(titles).toHaveText(reordered);

    await icon('Travel notes').click();
    const entries = drawer.getByRole('tabpanel', { name: 'Entries' });
    await entries.getByLabel('Sort and manage').click();
    await entries.getByRole('button', { name: 'Rename', exact: true }).click();
    await dialog.locator('.popup-input').fill('Travel handbook');
    await dialog.locator('.popup-button-ok').click();
    await expect(entries.getByRole('combobox', { name: 'Lorebook to edit' }).locator('option:checked')).toHaveText('Travel handbook');
    await drawer.getByRole('tab', { name: 'Library' }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(titles).toHaveText(['Eldoria', 'QA Ledger', 'Story notes', 'Travel handbook', 'City notes']);
    await expect(library.getByRole('button', { name: 'New book' })).toBeVisible();
    await expect(library.getByRole('button', { name: 'Import lorebook' })).toBeVisible();
    expect(await library.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    const touch = await page.context().newCDPSession(page);
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    async function touchUp(source, destination) {
        const phoneGrip = await source.boundingBox();
        const phoneTarget = await destination.boundingBox();
        const touchX = Math.round(phoneGrip.x + phoneGrip.width / 2);
        const startY = Math.round(phoneGrip.y + phoneGrip.height / 2);
        const endY = Math.round(phoneTarget.y + 4);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchX, y: startY }] });
        for (let step = 1; step <= 12; step++) {
            const y = Math.round(startY + (endY - startY) * step / 12);
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchX, y }] });
        }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await touchUp(handle, book('Eldoria'));
    await expect(titles).toHaveText(['Story notes', 'Eldoria', 'QA Ledger', 'Travel handbook', 'City notes']);
    await touchUp(icon('City notes'), handle);
    await expect(library).toBeVisible();
    await expect(titles).toHaveText(['City notes', 'Story notes', 'Eldoria', 'QA Ledger', 'Travel handbook']);

    await list.getByRole('button', { name: 'Delete divider: Story notes' }).click();
    await expect(titles).toHaveText(['City notes', 'Eldoria', 'QA Ledger', 'Travel handbook']);
    await page.evaluate(async () => {
        const { accountStorage } = await import('/scripts/util/AccountStorage.js');
        accountStorage.removeItem('chlo-lorebook-order');
        const { deleteWorldInfo, loadWorldInfo, saveWorldInfo } = await import('/scripts/world-info.js');
        await saveWorldInfo('Travel notes', await loadWorldInfo('Travel handbook'), true, { checkResponse: true });
        await deleteWorldInfo('Travel handbook');
        await (await import('/script.js')).saveSettings();
    });
});

// Gaps in the UIDs and display indices are intentional. A divider follows its
// entry's UID, regardless of sorting or a later insertion into a vacant slot.
function dividedBook() {
    const ids = [0, 9, 2, 1, 5, 4, 10, 8, 13, 14, 15];
    const entries = Object.fromEntries(ids.map((uid, i) => [uid, {
        uid, displayIndex: i < 9 ? i : i + 1, key: ['map'], keysecondary: [], comment: 'Station ' + uid, content: 'Notes ' + uid, order: 120 - i,
    }]));
    const chloEntryDividers = [0, 2, 4, 8, 14].map(anchor => ({
        id: 'group-' + anchor, title: 'Route ' + anchor, anchor: String(anchor), side: 'before',
    }));
    return { entries, chloEntryDividers };
}

async function openDividerFixture(page, name, book) {
    await page.evaluate(async ({ name, book }) => {
        const wi = await import('/scripts/world-info.js');
        const { accountStorage } = await import('/scripts/util/AccountStorage.js');
        accountStorage.setItem('WI_PerPage', '25');
        await wi.saveWorldInfo(name, book, true, { checkResponse: true });
        await wi.updateWorldInfoList();
        await wi.openWorldInfoEditor(name);
        $('#world_info_sort_order').val('13').trigger('change');
    }, { name, book });
    await expect(page.locator('#world_popup_entries_list .world_entry')).toHaveCount(11);
    return path.join(dataRoot, 'default-user/worlds', name + '.json');
}

test('Lorebook Refresh restores saved dividers without replacing an open draft', async ({ page }) => {
    await page.setViewportSize({ width: 1520, height: 900 });
    const name = 'Refresh test';
    const book = dividedBook();
    const file = await openDividerFixture(page, name, { entries: book.entries });
    const rows = page.locator('#world_popup_entries_list');
    const dividers = rows.locator('.chlo-lore-divider-title');
    await expect(dividers).toHaveCount(0);
    await rows.locator('[uid="0"] .chlo-lore-entry-button').click();
    const editor = page.locator('#chlo-lore-editor');
    const content = editor.getByRole('textbox', { name: /Content/ });
    await content.fill('Keep this draft.');
    book.entries[0].order = 47;
    book.entries[16] = { uid: 16, comment: 'New station', content: 'Late addition', displayIndex: 9 };
    await writeFile(file, JSON.stringify(book));
    await page.getByLabel('Sort and manage').click();
    await page.locator('#world_refresh').click();
    await expect(dividers).toHaveText(book.chloEntryDividers.map(d => d.title));
    await expect(rows.locator('.world_entry')).toHaveCount(12);
    await expect(content).toHaveValue('Keep this draft.');
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(book);
    await editor.getByRole('button', { name: 'Save entry' }).click();
    await expect(editor).toBeHidden();
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.chloEntryDividers).toEqual(book.chloEntryDividers);
    expect(saved.entries[0]).toMatchObject({ content: 'Keep this draft.', order: 47 });
    expect(saved.entries[16].content).toBe('Late addition');
});

test('Lorebook row saves preserve newer divider anchors and unrelated saved entries', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const name = 'Updated dividers';
    const book = dividedBook();
    const file = await openDividerFixture(page, name, { entries: book.entries });
    book.entries[2].content = 'Changed outside this tab';
    await writeFile(file, JSON.stringify(book));
    const list = page.locator('#world_popup_entries_list');
    const saved = page.waitForResponse(r => r.url().endsWith('/api/worldinfo/edit') && r.ok());
    await list.locator('[uid="0"]').getByRole('button', { name: 'Entry enabled' }).click();
    await saved;
    const updated = JSON.parse(await readFile(file, 'utf8'));
    expect(updated.chloEntryDividers).toEqual(book.chloEntryDividers);
    expect(updated.entries[2].content).toBe(book.entries[2].content);
    expect(updated.entries[0].disable).toBe(true);
    await expect(list.locator('.chlo-lore-divider-title')).toHaveCount(5);
});

test('Lorebook reimport replaces the same name without deleting the book or keeping a stale layout', async ({ page }) => {
    const name = 'Layout import';
    const book = dividedBook();
    const file = await openDividerFixture(page, name, { entries: book.entries });
    const rows = page.locator('#world_popup_entries_list');
    const dividers = rows.locator('.chlo-lore-divider-title');
    await expect(dividers).toHaveCount(0);
    const deletions = [];
    page.on('request', r => {
        if (r.url().endsWith('/api/worldinfo/delete')) deletions.push(r.postDataJSON().name);
    });
    book.entries[16] = { uid: 16, comment: 'New station', content: 'Imported addition', displayIndex: 9 };
    const imported = page.evaluate(async ({ name, book }) => {
        const wi = await import('/scripts/world-info.js');
        await wi.importWorldInfo(new File([JSON.stringify(book)], name + '.json', { type: 'application/json' }));
    }, { name, book });
    await page.locator('dialog[open] .popup-button-ok').click();
    await imported;
    await expect(rows.locator('.world_entry')).toHaveCount(12);
    await expect(dividers).toHaveText(book.chloEntryDividers.map(d => d.title));
    expect(deletions).toEqual([]);
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(book);
    expect(await page.evaluate(async name => (await import('/scripts/world-info.js')).loadWorldInfo(name), name)).toEqual(book);
});

test('Lorebook entry-only saves keep dividers, separate pending books and allow explicit removal', async ({ page }) => {
    const name = 'Partial updates';
    const book = dividedBook();
    const file = await openDividerFixture(page, name, book);
    const results = await page.evaluate(async ({ name, entries }) => {
        const wi = await import('/scripts/world-info.js');
        const other = name + ' second';
        await wi.saveWorldInfo(other, { entries }, true);
        entries[0].content = 'First pending change';
        await wi.saveWorldInfo(name, { entries });
        entries[0].content = 'Other pending change';
        await wi.saveWorldInfo(other, { entries });
        const preview = await wi.loadWorldInfo(name);
        preview.chloEntryDividers.pop();
        const cached = await wi.loadWorldInfo(name);
        return { count: cached.chloEntryDividers.length, text: cached.entries[0].content };
    }, { name, entries: book.entries });
    expect(results).toEqual({ count: 5, text: 'First pending change' });
    const refresh = page.waitForResponse(r => r.url().endsWith('/api/worldinfo/get') && r.request().postDataJSON().name === name);
    await page.locator('#world_refresh').evaluate(button => button.click());
    await refresh;
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.chloEntryDividers).toEqual(book.chloEntryDividers);
    expect(saved.entries[0].content).toBe('First pending change');
    const other = path.join(dataRoot, 'default-user/worlds', name + ' second.json');
    await expect.poll(async () => JSON.parse(await readFile(other, 'utf8')).entries[0].content).toBe('Other pending change');

    // Empty search terms must not hide a divider. An actual search still should.
    const entries = page.locator('#chlo-lore-entries');
    await entries.getByRole('button', { name: 'Search entries', exact: true }).click();
    const search = entries.getByRole('searchbox');
    await search.fill('Station 1');
    const dividers = entries.locator('.chlo-lore-divider-title');
    await expect(dividers).toHaveCount(0);
    await search.fill('   ');
    await expect(dividers).toHaveCount(5);
    await search.press('Escape');
    await page.evaluate(async name => {
        const wi = await import('/scripts/world-info.js');
        const data = await wi.loadWorldInfo(name);
        data.chloEntryDividers = [];
        await wi.saveWorldInfo(name, data, true, { checkResponse: true });
        await wi.openWorldInfoEditor(name);
    }, name);
    await expect(dividers).toHaveCount(0);
    expect(JSON.parse(await readFile(file, 'utf8')).chloEntryDividers).toEqual([]);
});

test('Lorebook Refresh ignores late responses and failed reads, and stale saves keep drafts', async ({ page }) => {
    await page.setViewportSize({ width: 1520, height: 900 });
    const book = dividedBook();
    const name = 'Conflicting revisions';
    const file = await openDividerFixture(page, name, book);
    const dividers = page.locator('#world_popup_entries_list .chlo-lore-divider-title');
    await expect(dividers).toHaveCount(5);
    await page.locator('#world_popup_entries_list [uid="0"] .chlo-lore-entry-button').click();
    const editor = page.locator('#chlo-lore-editor');
    const content = editor.getByRole('textbox', { name: /Content/ });
    await content.fill('Draft pending review.');
    await page.route('**/api/worldinfo/get', route => route.fulfill({ status: 404 }), { times: 1 });
    const refresh = () => page.locator('#world_refresh').evaluate(button => button.click());
    await refresh();
    await expect(page.locator('#toast-container')).toContainText('Could not refresh');
    await expect(content).toHaveValue('Draft pending review.');
    await expect(dividers).toHaveCount(5);
    await page.route('**/api/worldinfo/edit', async route => {
        const body = route.request().postDataJSON();
        expect(body.expectedRevision).toBeTruthy();
        book.chloEntryDividers[0].title = 'Elsewhere';
        await writeFile(file, JSON.stringify(book));
        await route.continue();
    }, { times: 1 });
    const failure = page.waitForResponse(r => r.url().endsWith('/api/worldinfo/edit') && r.status() === 409);
    await editor.getByRole('button', { name: 'Save entry' }).click();
    await failure;
    await expect(content).toHaveValue('Draft pending review.');
    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(book);
    await refresh();
    await expect(dividers.first()).toHaveText('Elsewhere');
    await expect(content).toHaveValue('Draft pending review.');
    await editor.getByRole('button', { name: 'Cancel' }).click();

    let release;
    const held = new Promise(resolve => { release = resolve; });
    await page.route('**/api/worldinfo/get', async route => {
        if (route.request().postDataJSON().name !== name) return route.continue();
        await held;
        await route.continue();
    });
    const started = page.waitForRequest(r => r.url().endsWith('/api/worldinfo/get'));
    await refresh();
    await started;
    await page.evaluate(async () => (await import('/scripts/world-info.js')).openWorldInfoEditor('City notes'));
    const returned = page.waitForResponse(r => r.url().endsWith('/api/worldinfo/get') && r.request().postDataJSON().name === name);
    release();
    await returned;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page.locator('#world_popup_entries_list')).toContainText('Harbor district');
    await expect(dividers).toHaveCount(0);
});

test('Lorebook commands and moves use the saved layout of each book even with two stale caches', async ({ page }) => {
    const source = 'SourceRoutes', target = 'DestinationRoutes';
    const book = dividedBook();
    await page.evaluate(async ({ source, target, entries }) => {
        const wi = await import('/scripts/world-info.js');
        for (const name of [source, target]) await wi.saveWorldInfo(name, { entries }, true);
        await wi.updateWorldInfoList();
    }, { source, target, entries: book.entries });
    const file = name => path.join(dataRoot, 'default-user/worlds', name + '.json');
    for (const name of [source, target]) await writeFile(file(name), JSON.stringify(book));
    await page.evaluate(async source => {
        const ctx = SillyTavern.getContext();
        await ctx.executeSlashCommandsWithOptions('/setentryfield file=' + source + ' uid=2 field=content Updated', { handleExecutionErrors: false });
    }, source);
    const changed = JSON.parse(await readFile(file(source), 'utf8'));
    expect(changed.entries[2].content).toBe('Updated');
    expect(changed.chloEntryDividers).toEqual(book.chloEntryDividers);
    const moved = await page.evaluate(async ({ source, target }) => {
        const wi = await import('/scripts/world-info.js');
        return wi.moveWorldInfoEntry(source, target, 2);
    }, { source, target });
    expect(moved).toBe(true);
    const before = JSON.parse(await readFile(file(source), 'utf8'));
    const after = JSON.parse(await readFile(file(target), 'utf8'));
    expect(before.entries[2]).toBeUndefined();
    expect(before.chloEntryDividers).toEqual(book.chloEntryDividers.map(d => d.anchor === '2' ? { ...d, anchor: null, side: 'after' } : d));
    expect(after.chloEntryDividers).toEqual(book.chloEntryDividers);
    expect(Object.values(after.entries)).toHaveLength(12);
    expect(Object.values(after.entries).some(entry => entry.content === 'Updated')).toBe(true);
});

test('Lorebook entry dividers persist by book and page without changing entry order', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1520, height: 900 });
    const bookName = 'Entry divider fixture';
    const records = Array.from({ length: 12 }, (_, uid) => ({
        uid, comment: `Travel stop ${uid + 1}`, key: [`Stop ${uid + 1}`], content: `Notes for stop ${uid + 1}.`, order: 120 - uid, displayIndex: uid,
    }));
    await page.evaluate(async ({ records, bookName }) => {
        const { saveWorldInfo, updateWorldInfoList } = await import('/scripts/world-info.js');
        const { accountStorage } = await import('/scripts/util/AccountStorage.js');
        accountStorage.setItem('WI_PerPage', '10');
        await saveWorldInfo(bookName, { entries: Object.fromEntries(records.map(entry => [entry.uid, entry])) }, true, { checkResponse: true });
        await updateWorldInfoList();
        await (await import('/script.js')).saveSettings();
    }, { records, bookName });

    const rail = page.locator('#rn-left-rail [data-rn-key="worldinfo"]');
    const drawer = page.locator('#WorldInfo');
    const entries = drawer.getByRole('tabpanel', { name: 'Entries' });
    const list = entries.locator('#world_popup_entries_list');
    const titles = list.locator('.chlo-lore-row-title, .chlo-lore-divider-title');
    const dialog = page.locator('dialog[open]');
    const firstPage = records.slice(0, 10).map(entry => entry.comment);
    const lastPage = records.slice(10).map(entry => entry.comment);

    async function addDivider(title) {
        await entries.getByRole('button', { name: 'Add divider' }).click();
        await dialog.locator('.popup-input').fill(title);
        await dialog.getByRole('button', { name: 'Add divider' }).click();
        await expect(list.getByText(title, { exact: true })).toBeVisible();
    }

    async function saveBookWith(action) {
        const saved = page.waitForResponse(response => response.url().endsWith('/api/worldinfo/edit') && response.ok());
        await action();
        await saved;
    }

    await rail.click();
    await drawer.getByRole('button', { name: bookName, exact: true }).click();
    await expect(titles).toHaveText(firstPage);
    await addDivider('Town walks');
    const handle = list.getByRole('button', { name: 'Move divider: Town walks' });
    await expect(titles).toHaveText(['Town walks', ...firstPage]);
    await saveBookWith(() => handle.press('ArrowDown'));
    await expect(titles).toHaveText([firstPage[0], 'Town walks', ...firstPage.slice(1)]);

    const grip = await handle.boundingBox();
    const target = await list.getByRole('group', { name: firstPage[2], exact: true }).boundingBox();
    const x = grip.x + grip.width / 2;
    await saveBookWith(async () => {
        await page.mouse.move(x, grip.y + grip.height / 2);
        await page.mouse.down();
        await page.mouse.move(x, target.y + target.height - 4, { steps: 20 });
        await page.mouse.up();
    });
    const arranged = [...firstPage.slice(0, 3), 'Town walks', ...firstPage.slice(3)];
    await expect(titles).toHaveText(arranged);
    await expect(entries.locator('.chlo-page-count')).toHaveText('1–10 of 12');

    await entries.getByRole('button', { name: 'Search entries', exact: true }).click();
    await entries.getByRole('searchbox').fill('Travel stop 1');
    await expect(handle).toHaveCount(0);
    await entries.getByRole('searchbox').press('Escape');
    await expect(titles).toHaveText(arranged);
    await entries.getByRole('button', { name: 'Next page' }).click();
    await expect(titles).toHaveText(lastPage);
    await addDivider('Country walks');

    await page.setViewportSize({ width: 390, height: 844 });
    const phoneHandle = list.getByRole('button', { name: 'Move divider: Country walks' });
    const touch = await page.context().newCDPSession(page);
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    const phoneGrip = await phoneHandle.boundingBox();
    const phoneTarget = await list.getByRole('group', { name: lastPage[1], exact: true }).boundingBox();
    const touchX = Math.round(phoneGrip.x + phoneGrip.width / 2);
    const startY = Math.round(phoneGrip.y + phoneGrip.height / 2);
    const endY = Math.round(phoneTarget.y + phoneTarget.height - 4);
    await saveBookWith(async () => {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchX, y: startY }] });
        for (let step = 1; step <= 12; step++) {
            const y = Math.round(startY + (endY - startY) * step / 12);
            await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: touchX, y }] });
        }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    });
    await expect(titles).toHaveText([...lastPage, 'Country walks']);
    expect(await entries.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);

    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await page.setViewportSize({ width: 1520, height: 900 });
    await page.reload();
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    const library = drawer.getByRole('tabpanel', { name: 'Library' });
    if (!await library.isVisible()) await rail.click();
    await library.getByRole('button', { name: bookName, exact: true }).click();
    await expect(titles).toHaveText(arranged);
    await entries.getByRole('button', { name: 'Next page' }).click();
    await expect(titles).toHaveText([...lastPage, 'Country walks']);
    await saveBookWith(() => list.getByRole('button', { name: 'Delete divider: Country walks' }).click());
    await expect(titles).toHaveText(lastPage);

    const saved = JSON.parse(await readFile(path.join(dataRoot, 'default-user/worlds', `${bookName}.json`), 'utf8'));
    expect(saved.chloEntryDividers).toEqual([{ id: expect.any(String), title: 'Town walks', anchor: '3', side: 'before' }]);
    expect(Object.values(saved.entries)).toEqual(records.map(entry => expect.objectContaining(entry)));

    await entries.getByRole('button', { name: 'Previous page' }).click();
    await entries.getByLabel('Sort and manage').click();
    await entries.getByLabel('Sort entries').selectOption({ label: 'Custom' });
    await entries.getByLabel('Sort and manage').click();
    const entryGrip = await list.getByRole('group', { name: firstPage[0], exact: true }).locator('.drag-handle').boundingBox();
    const entryTarget = await list.getByRole('group', { name: firstPage[1], exact: true }).boundingBox();
    const gripX = entryGrip.x + entryGrip.width / 2;
    await saveBookWith(async () => {
        await page.mouse.move(gripX, entryGrip.y + entryGrip.height / 2);
        await page.mouse.down();
        await page.mouse.move(gripX, entryTarget.y + entryTarget.height - 4, { steps: 20 });
        await page.mouse.up();
    });
    await expect(titles).toHaveText([firstPage[1], firstPage[0], ...arranged.slice(2)]);

    await drawer.getByRole('tab', { name: 'Library' }).click();
    await library.getByRole('button', { name: 'City notes', exact: true }).click();
    await expect(entries.getByRole('button', { name: 'Harbor district' })).toBeVisible();
    await expect(list.locator('.chlo-lore-divider')).toHaveCount(0);
    await page.evaluate(async name => {
        const { deleteWorldInfo } = await import('/scripts/world-info.js');
        const { accountStorage } = await import('/scripts/util/AccountStorage.js');
        await deleteWorldInfo(name);
        accountStorage.removeItem('WI_PerPage');
        accountStorage.removeItem('world_info_sort_order');
        await (await import('/script.js')).saveSettings();
    }, bookName);
});

test('Lorebooks uses a docked library, compact entries, and a split editor with isolated drafts', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1520, height: 900 });
    const home = page.locator('#chat > .welcomePanel');
    const before = await home.boundingBox();
    await page.locator('#rn-left-rail [data-rn-key="worldinfo"]').click();
    const drawer = page.locator('#WorldInfo');
    const library = drawer.getByRole('tabpanel', { name: 'Library' });
    await expect(library).toBeVisible();
    await expect(library.locator('#chlo-lore-chat-book, #WIMultiSelector')).toHaveCount(0);
    const chooser = page.waitForEvent('filechooser');
    await library.getByRole('button', { name: 'Import lorebook' }).click();
    const importInput = (await chooser).element();
    expect(await importInput.evaluate(input => input.id)).toBe('world_import_file');
    await library.getByRole('button', { name: 'New book' }).click();
    const newBook = page.locator('dialog[open]');
    await expect(drawer.locator('h3').first()).toHaveCSS('font-weight', '500');
    await expect(library.locator('.chlo-lore-book-title').first()).toHaveCSS('font-weight', '400');
    await expect(newBook).toHaveAccessibleName('Name your lorebook');
    await expect(newBook).toHaveCSS('width', '390px');
    await expect(newBook.locator('h3')).toHaveCSS('font-weight', '400');
    await expect(newBook.getByRole('textbox', { name: 'Name your lorebook' })).toBeFocused();
    await expect(newBook.locator('.popup-button-ok')).toHaveText('Create');
    await expect(newBook.locator('.popup-button-ok')).toHaveCSS('font-weight', '400');
    await expect(newBook.locator('.popup-button-ok')).toHaveCSS('color', await newBook.evaluate(el => getComputedStyle(el).color));
    await newBook.locator('.popup-button-cancel').click();
    await expect(newBook).toHaveCount(0);
    await library.getByRole('searchbox', { name: 'Find a lorebook' }).fill('city');
    await expect(library.getByRole('button', { name: 'Travel notes' })).toHaveCount(0);
    await library.getByRole('button', { name: 'City notes' }).click();

    const entries = drawer.getByRole('tabpanel', { name: 'Entries' });
    const harborRow = entries.getByRole('group', { name: 'Harbor district' });
    const harbor = harborRow.getByRole('button', { name: /Harbor district/ });
    await expect(harbor).toBeVisible();
    await expect(entries.locator('#world_info_pagination .chlo-page-count')).toHaveText('2 entries');
    await expect(entries.getByRole('group', { name: 'Bell tower' }).getByRole('button', { name: 'Entry enabled' })).toHaveAttribute('aria-pressed', 'false');
    await expect(entries.locator('.chlo-lore-entry-columns')).toBeVisible();
    await expectLorebookControlsToFit(harborRow);
    const enabled = harborRow.getByRole('button', { name: 'Entry enabled' });
    const strategy = harborRow.getByRole('combobox', { name: 'Strategy' });
    const position = harborRow.getByRole('combobox', { name: 'Position' });
    const depth = harborRow.getByRole('spinbutton', { name: 'Depth' });
    const order = harborRow.getByRole('spinbutton', { name: 'Order' });
    await expect(enabled).toHaveAttribute('aria-pressed', 'true');
    await expect(order).toHaveValue('87');
    await expect(position).toHaveValue('4:1');
    await expect(entries.locator('input[name="probability"]')).toHaveCount(0);
    await page.route('**/api/worldinfo/edit', async route => {
        await new Promise(resolve => setTimeout(resolve, 125));
        await route.continue();
    });
    await enabled.press('Space');
    await strategy.selectOption('constant');
    await position.selectOption('1');
    await expect(depth).toBeDisabled();
    await position.selectOption('4:2');
    await expect(depth).toBeEnabled();
    await depth.fill('5');
    await order.fill('92');
    await order.press('Tab');
    await expect.poll(async () => JSON.parse(await readFile(path.join(dataRoot, 'default-user/worlds/City notes.json'), 'utf8')).entries['0'])
        .toMatchObject({ disable: true, constant: true, vectorized: false, position: 4, role: 2, depth: 5, order: 92, probability: 40 });
    await harbor.click();

    const editor = drawer.getByRole('region', { name: 'Edit entry' });
    const content = editor.getByRole('textbox', { name: /Content/ });
    await expect(content).toHaveValue('Ships dock beneath the lanterns.');
    const [listRect, editorRect] = await Promise.all([entries.boundingBox(), editor.boundingBox()]);
    expect(editorRect.x).toBeGreaterThan(listRect.x + 250);
    expect(await home.boundingBox()).toEqual(before);

    await content.fill('Discard these words.');
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await expect(editor).toBeHidden();
    await harbor.click();
    await expect(content).toHaveValue('Ships dock beneath the lanterns.');
    await content.fill('The harbor lanterns are blue.');
    await editor.getByRole('tab', { name: 'Activation' }).click();
    await expect(editor.locator('.chlo-lore-placement input[name="order"]')).toBeHidden();
    await expect(editor.locator('.chlo-lore-placement input[name="depth"]')).toBeHidden();
    await expect(editor.locator('.chlo-lore-placement select:visible')).toHaveCount(0);
    await expect(editor.getByRole('checkbox', { name: 'Entry enabled' })).toHaveCount(0);
    const entrySearch = entries.getByRole('searchbox', { name: 'Search entries' });
    await entries.getByRole('button', { name: 'Search entries', exact: true }).click();
    await entrySearch.fill('Bell tower');
    await expect(harborRow).toHaveCount(0);
    await expect(editor.getByRole('spinbutton', { name: 'Insertion order' })).toHaveValue('92');
    await entrySearch.press('Escape');
    await expect(harborRow).toBeVisible();
    await expect(editor.locator('.chlo-lore-placement input[name="order"]')).toBeHidden();
    const advanced = editor.getByText('Advanced activation rules', { exact: true });
    await advanced.click();
    const outlet = editor.locator('input[name="outletName"]');
    await expect(outlet).toBeHidden();
    await position.selectOption('7');
    await expect(outlet).toBeVisible();
    await position.selectOption('4:2');
    await expect(outlet).toBeHidden();
    await advanced.click();
    await editor.getByText('Manage entry', { exact: true }).click();
    await expect(editor.getByRole('button', { name: 'Duplicate', exact: true })).toBeVisible();
    await expect(editor.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
    const chance = editor.getByRole('spinbutton', { name: 'Trigger chance (%)' });
    await expect(chance).toHaveValue('40');
    await chance.fill('34');
    await order.fill('96');
    await editor.getByRole('button', { name: 'Save entry' }).click();
    await expect(editor).toBeHidden();

    await entries.getByLabel('Sort and manage').click();
    await entries.getByLabel('Sort entries').selectOption('1');
    await entries.getByLabel('Sort and manage').click();
    await expect(entries.locator('.chlo-lore-entry-button').first()).toContainText('Bell tower');
    const data = await page.evaluate(async () => {
        const { getRequestHeaders } = await import('/script.js');
        const response = await fetch('/api/worldinfo/get', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify({ name: 'City notes' }) });
        return response.json();
    });
    expect(data.entries['0']).toMatchObject({ content: 'The harbor lanterns are blue.', order: 96, position: 4, role: 2, depth: 5, probability: 34, extensions: { preserveMe: true } });
    expect(data.originalData.entries[0]).toMatchObject({
        uid: 0, comment: 'Harbor district', content: 'The harbor lanterns are blue.', enabled: false, insertion_order: 96, constant: true, position: 'after_char',
        extensions: { preserveMe: true, position: 4, role: 2, depth: 5, probability: 34, vectorized: false },
    });

    await entries.getByRole('button', { name: /Bell tower/ }).click();
    await editor.getByRole('tab', { name: 'Activation' }).click();
    await editor.getByText('Advanced activation rules', { exact: true }).click();
    await expect(editor.getByLabel('Scan Depth', { exact: true })).toBeVisible();
    await expect(editor.getByLabel('Cooldown', { exact: true })).toBeVisible();
    const recursionLevel = editor.getByLabel('Recursion Level', { exact: true });
    await expect(recursionLevel).toBeHidden();
    await editor.getByRole('checkbox', { name: 'Delay until recursion' }).check();
    await expect(recursionLevel).toBeVisible();
    await expect(editor.getByRole('checkbox', { name: 'Entry enabled' })).toHaveCount(0);
    await editor.getByRole('button', { name: 'Cancel' }).click();
    await drawer.getByRole('tab', { name: 'Settings' }).click();
    const settings = drawer.getByRole('tabpanel', { name: 'Settings' });
    await expect(settings.locator('#world_info_depth')).toBeVisible();
    await expect(settings.getByText('Open a chat to attach a lorebook.')).toBeVisible();
    const globallyActive = settings.locator('#WIMultiSelector');
    await globallyActive.getByText('Active in all chats', { exact: true }).click();
    await globallyActive.locator('.select2').getByRole('searchbox').click();
    await page.locator('#select2-world_info-results').getByRole('option', { name: 'City notes', exact: true }).click();
    await globallyActive.locator('summary').click();
    await expect(entries).toBeHidden();
    await drawer.getByRole('tab', { name: 'Library' }).click();
    await expect(library.getByRole('button', { name: 'City notes Global', exact: true })).toBeVisible();
    await drawer.getByRole('tab', { name: 'Settings' }).click();
    await globallyActive.locator('summary').click();
    // World Info copies the selection into settings on its own debounce.
    const cleared = page.waitForResponse(response => response.url().endsWith('/api/settings/save') && response.ok()
        && response.request().postDataJSON().world_info_settings?.world_info?.globalSelect?.length === 0);
    await globallyActive.getByRole('button', { name: 'Remove all items' }).click();
    await expect(globallyActive.locator('select')).toHaveValues([]);
    await cleared;
});

test('Phone lorebook arrows save display order without changing priority or content', async ({ page }) => {
    const name = 'Phone sorting';
    const records = ['First entry', 'Second entry'].map((comment, uid) => ({
        uid, comment, content: comment, key: [comment], displayIndex: uid, order: 120 - uid,
    }));
    await page.setViewportSize({ width: 320, height: 760 });
    await page.evaluate(async ({ name, records }) => {
        const wi = await import('/scripts/world-info.js');
        await wi.saveWorldInfo(name, { entries: { ...records } }, true, { checkResponse: true });
        await wi.updateWorldInfoList();
        await wi.openWorldInfoEditor(name);
    }, { name, records });
    const list = page.locator('#world_popup_entries_list');
    const reorder = page.getByRole('button', { name: 'Reorder entries' });
    await reorder.click();
    const up = list.getByRole('button', { name: 'Move up' });
    await expect(up).toHaveCount(1);
    const file = path.join(dataRoot, 'default-user/worlds', name + '.json');
    await up.click();
    await expect(list.locator('.chlo-lore-row-title')).toHaveText(['Second entry', 'First entry']);
    await expect.poll(async () => JSON.parse(await readFile(file, 'utf8')).entries)
        .toMatchObject({ 0: { ...records[0], displayIndex: 1 }, 1: { ...records[1], displayIndex: 0 } });
    await reorder.click();
    await expect(list.getByRole('button', { name: 'Entry enabled' })).toHaveCount(2);
    await page.evaluate(async name => {
        const { deleteWorldInfo } = await import('/scripts/world-info.js');
        await deleteWorldInfo(name);
        (await import('/scripts/util/AccountStorage.js')).accountStorage.removeItem('world_info_sort_order');
        await (await import('/script.js')).saveSettings();
    }, name);
});

test('Lorebooks opens a linked book and uses a single-pane editor on narrow screens', async ({ page }) => {
    const title = '[CHAPTER 001] Trail guide to the northern watchtower';
    await page.setViewportSize({ width: 390, height: 840 });
    await page.evaluate(async () => (await import('/scripts/world-info.js')).openWorldInfoEditor('Travel notes'));
    const drawer = page.locator('#WorldInfo');
    const entries = drawer.getByRole('tabpanel', { name: 'Entries' });
    await expect(entries).toBeVisible();
    await expect(entries.getByText('This lorebook is empty.')).toBeVisible();
    await expect(entries.locator('.chlo-lore-entry-columns')).toBeHidden();
    await entries.getByRole('button', { name: 'Add entry' }).click();
    const editor = drawer.getByRole('region', { name: 'New entry' });
    await expect(editor).toBeVisible();
    await expect(entries).toBeHidden();
    await editor.getByRole('textbox', { name: 'Title' }).fill(title);
    await editor.getByRole('textbox', { name: /Content/ }).fill('Keep to the marked route.');
    await dismissTool(page);
    await expect(drawer).toBeHidden();
    await openTool(page, 'worldinfo');
    await expect(editor.getByRole('textbox', { name: /Content/ })).toHaveValue('Keep to the marked route.');
    await editor.getByRole('tab', { name: 'Activation' }).click();
    await expect(editor.getByRole('checkbox', { name: 'Entry enabled' })).toBeChecked();
    await editor.getByRole('spinbutton', { name: 'Insertion order' }).fill('77');
    await editor.getByRole('button', { name: 'Save entry' }).click();
    await expect(entries.getByRole('button', { name: /Trail guide/ })).toBeVisible();
    const search = entries.getByRole('searchbox', { name: 'Search entries' });
    await expect(search).toBeHidden();
    await entries.getByRole('button', { name: 'Search entries', exact: true }).click();
    await expect(search).toBeFocused();
    await search.fill('missing');
    await expect(entries.getByText('No entries match your search.')).toBeVisible();
    await search.press('Escape');
    await expect(search).toBeHidden();
    await expect(entries.getByRole('button', { name: /Trail guide/ })).toBeVisible();
    const row = entries.getByRole('group', { name: title, exact: true });
    const open = row.getByRole('button', { name: title, exact: true });
    await expect(row.locator('.chlo-lore-row-summary')).toContainText('Priority 77');
    await expect(row.getByRole('button', { name: 'Entry options' })).toBeVisible();
    await expect(row.locator('.chlo-lore-entry-delete')).toBeHidden();
    for (const width of [390, 1520]) {
        await page.setViewportSize({ width, height: 840 });
        await expectLorebookControlsToFit(row);
        const titleLayout = await open.locator('.chlo-lore-row-title').evaluate(element => {
            const range = document.createRange();
            range.selectNodeContents(element);
            return { lines: range.getClientRects().length, overflow: element.scrollWidth - element.clientWidth };
        });
        if (width === 390) expect(titleLayout.lines).toBeGreaterThan(1);
        else expect(titleLayout.lines).toBe(1);
        expect(titleLayout.overflow).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 390, height: 840 });
    await open.click();
    const existing = drawer.getByRole('region', { name: 'Edit entry' });
    await existing.getByRole('tab', { name: 'Activation' }).click();
    await expect(existing.getByRole('spinbutton', { name: 'Insertion order' })).toHaveValue('77');
    await existing.getByRole('button', { name: 'Cancel' }).click();
    const more = row.getByRole('button', { name: 'Entry options' });
    await more.click();
    await expect(existing.getByRole('tab', { name: 'Activation' })).toHaveAttribute('aria-selected', 'true');
    const trash = existing.getByRole('button', { name: 'Delete', exact: true });
    const confirmation = page.locator('dialog[open]');
    await trash.click();
    await expect(confirmation).toContainText('Trail guide');
    await confirmation.locator('.popup-button-cancel').click();
    await expect(row).toBeVisible();
    await more.click();
    await trash.click();
    await confirmation.locator('.popup-button-ok').click();
    await expect(row).toHaveCount(0);
    await expect(entries.getByText('This lorebook is empty.')).toBeVisible();
    expect(JSON.parse(await readFile(path.join(dataRoot, 'default-user/worlds/Travel notes.json'), 'utf8')).entries).toEqual({});
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});


test('Adaptive-P follows provider support and manual sampler choices', async ({ page }) => {
    const states = await page.evaluate(async () => {
        const { showTGSamplerControls } = await import('/scripts/textgen-settings.js');
        const { setApiSamplersState, toggleSamplerManualPriority } = await import('/scripts/samplerSelect.js');
        const block = document.getElementById('adaptive_p_block');
        const displayed = api => {
            showTGSamplerControls(api);
            return [block, ...block.querySelectorAll('[data-tg-samplers]')].map(el => getComputedStyle(el).display !== 'none');
        };
        const api = 'llamacpp';
        toggleSamplerManualPriority(true, api);
        setApiSamplersState('temperature', true, api);
        const none = displayed(api);
        setApiSamplersState('adaptive_target', true, api);
        const target = displayed(api);
        setApiSamplersState('adaptive_target', false, api);
        setApiSamplersState('adaptive_decay', true, api);
        const decay = displayed(api);
        toggleSamplerManualPriority(false, api);
        return { none, target, decay, all: displayed(api), unsupported: displayed('mancer')[0] };
    });
    expect(states).toEqual({
        none: [false, false, false], target: [true, true, false], decay: [true, false, true],
        all: [true, true, true], unsupported: false,
    });
});

test('Lorebooks can attach a book to the current chat without activating it globally', async ({ page }) => {
    await page.setViewportSize({ width: 1520, height: 900 });
    const row = await page.locator('.chlo-lore-book[data-lorebook="City notes"]').elementHandle();
    const option = await page.locator('#chlo-lore-chat-book option[value="City notes"]').elementHandle();
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'Lorebook QA Guide');
        form.set('first_mes', 'Welcome to the city.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error(`Could not create QA character: ${response.status}`);
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Lorebook QA Guide'));
    });
    await page.locator('#rn-left-rail [data-rn-key="worldinfo"]').click();
    const drawer = page.locator('#WorldInfo');
    const library = drawer.getByRole('tabpanel', { name: 'Library' });
    const settingsTab = drawer.getByRole('tab', { name: 'Settings' });
    const settings = drawer.getByRole('tabpanel', { name: 'Settings' });
    await settingsTab.click();
    const attached = settings.getByLabel('Lorebook attached to this chat');
    await expect(attached).toBeEnabled();
    await attached.selectOption('City notes');
    expect(await row.evaluate(el => el.isConnected)).toBe(true);
    expect(await option.evaluate(el => el.isConnected)).toBe(true);
    await attached.selectOption('');
    await expect(drawer.locator('.chlo-lore-book[data-lorebook="City notes"] .chlo-lore-badge')).toHaveCount(0);
    await attached.selectOption('City notes');
    await drawer.getByRole('tab', { name: 'Library' }).click();
    await expect(library.getByRole('button', { name: 'City notes This chat' })).toBeVisible();
    expect(await page.evaluate(async () => {
        const { selected_world_info } = await import('/scripts/world-info.js');
        return selected_world_info.includes('City notes');
    })).toBe(false);
    await settingsTab.click();
    await settings.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(drawer.getByRole('tabpanel', { name: 'Entries' }).getByRole('button', { name: /Harbor district/ })).toBeVisible();
});

test('Compact Backgrounds gallery docks beside chat and keeps folder tools available', async ({ page }) => {
    await page.setViewportSize({ width: 1520, height: 900 });
    await openDefaultChat(page);
    const rail = page.locator('#rn-left-rail');
    const nav = rail.locator('[data-rn-key="backgrounds"]');
    await nav.click();
    const drawer = page.getByRole('region', { name: 'Backgrounds' });
    const grid = drawer.locator('#bg_menu_content');
    await expect(nav).toHaveAttribute('aria-expanded', 'true');
    await expect(grid.getByRole('button', { name: 'bedroom clean', exact: true })).toBeVisible();
    const dockGap = async () => {
        const panel = await drawer.boundingBox();
        const sidebar = await rail.boundingBox();
        return panel.x - (sidebar.x + sidebar.width);
    };
    await expect.poll(dockGap).toBeCloseTo(0, 0);
    await expect.poll(async () => {
        const panel = await drawer.boundingBox();
        const chat = await page.locator('#sheld').boundingBox();
        return chat.x - (panel.x + panel.width);
    }).toBeGreaterThanOrEqual(-1);
    const cards = grid.locator('.bg_example');
    const [first, second, third] = await Promise.all([0, 1, 2].map(index => cards.nth(index).boundingBox()));
    expect(first.y).toBeCloseTo(second.y, 0);
    expect(third.y).toBeGreaterThan(first.y);
    expect(third.x).toBeCloseTo(first.x, 0);
    expect(first.width / first.height).toBeCloseTo(16 / 9, 1);

    const search = drawer.getByRole('searchbox');
    await expect(search).toBeHidden();
    await drawer.getByRole('button', { name: 'Search backgrounds' }).click();
    await expect(search).toBeFocused();
    await search.fill('bedroom clean');
    await expect(grid.locator('.bg_example:visible')).toHaveCount(1);
    await grid.getByRole('button', { name: 'bedroom clean', exact: true }).click();
    await expect(grid.locator('.selected-background').getByText('In use', { exact: true })).toBeVisible();
    await search.press('Escape');
    await expect(search).toBeHidden();
    await expect(grid.locator('.bg_example:visible')).not.toHaveCount(1);

    const tools = drawer.getByLabel('Background tools');
    await tools.click();
    await expect(drawer.getByRole('button', { name: 'Auto-select' })).toBeVisible();
    await drawer.getByRole('button', { name: 'Folders', exact: true }).click();
    await expect(grid).toBeHidden();
    await drawer.getByRole('button', { name: 'New Folder' }).click();
    const popup = page.locator('dialog[open]');
    await popup.locator('.popup-input').fill('Gallery QA');
    await popup.locator('.popup-button-ok').click();
    await expect(drawer.getByRole('button', { name: 'Gallery QA' })).toBeVisible();
    await drawer.getByRole('button', { name: 'Back to all backgrounds' }).click();

    const tile = grid.locator('.bg_example[bgfile="bedroom clean.jpg"]');
    await tile.hover();
    await tile.getByRole('button', { name: 'Background actions' }).click();
    await tile.getByRole('button', { name: 'Add to folder' }).click();
    await popup.getByRole('checkbox', { name: 'Gallery QA' }).check();
    await popup.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Folder assignment updated')).toBeVisible();
    await tools.click();
    await drawer.getByRole('button', { name: 'Folders', exact: true }).click();
    await drawer.getByRole('button', { name: 'Gallery QA' }).click();
    await expect(grid.locator('.bg_example')).toHaveCount(1);
    await expect(grid.locator('.selected-background')).toHaveAttribute('bgfile', 'bedroom clean.jpg');
    await drawer.getByRole('button', { name: 'Close Backgrounds' }).click();
    await expect(drawer).toBeHidden();
});

test('Compact Backgrounds gallery fits mobile and shows the active chat override', async ({ page }) => {
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'Compact Gallery QA');
        form.set('first_mes', 'Hello from the Backgrounds test.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error(`Could not create QA character: ${response.status}`);
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Compact Gallery QA'));
    });
    await page.setViewportSize({ width: 390, height: 840 });
    await page.locator('#backgrounds-drawer-toggle').evaluate(button => button.click());
    const drawer = page.getByRole('region', { name: 'Backgrounds' });
    await expect(drawer).toBeVisible();
    expect((await drawer.boundingBox()).width).toBeLessThanOrEqual(390);
    const global = drawer.locator('.bg_example[bgfile="landscape mountain lake.jpg"]');
    const alternate = drawer.locator('.bg_example[bgfile="bedroom tatami.jpg"]');
    await global.getByRole('button', { name: 'landscape mountain lake' }).click();
    await alternate.hover();
    await alternate.getByRole('button', { name: 'Background actions' }).click();
    await alternate.getByRole('button', { name: 'Lock', exact: true }).click();
    await drawer.getByRole('tab', { name: 'Chat', exact: true }).click();
    await expect(alternate.getByText('In use', { exact: true })).toBeVisible();
    await expect(global.getByText('In use', { exact: true })).toBeHidden();
    await drawer.getByRole('button', { name: 'Use global background' }).click();
    await drawer.getByRole('tab', { name: 'Global', exact: true }).click();
    await expect(global.getByText('In use', { exact: true })).toBeVisible();
    await expect(alternate.getByText('In use', { exact: true })).toBeHidden();

    await drawer.getByRole('tab', { name: 'Chat', exact: true }).click();
    await drawer.locator('#add_bg_button').setInputFiles(path.join(root, 'default/content/backgrounds/_white.jpg'));
    const uploaded = drawer.locator('#bg_custom_content .bg_example');
    await expect(uploaded).toHaveCount(1);
    await uploaded.locator('.bg-tile-select').click();
    await expect(uploaded.getByText('In use', { exact: true })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Use global background' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('native STScript compatibility runs existing expressions, closures and both /test syntaxes', async ({ page }) => {
    const results = await page.evaluate(async () => {
        const { executeSlashCommandsWithOptions } = SillyTavern.getContext();
        const scripts = [
            '/extension-exists SillyTavern-LALib',
            '/let n 3 | /= n * (4 + 2)',
            '/= 1 < 2 and ("sal" in "salt")',
            '/let n [10,20] | /= n.-1 //= 6 | /= n.1',
            '/= "sal" == /al$/ and {user} is string',
            '/let items [5, 3, 10] | /filter {{var::items}} (item > 3) | /sorte',
            '/map [1,2,3] {: x= i= /= x * 2 + i :}',
            '/getat index=["a",1,"b"] {"a":[{"b":"first"},{"b":"second"}]}',
            '/setat value={"a":[1,2]} index=["a",0] 3',
            '/ife (1 == 2) {: /return wrong :} | /elseif (1 == 1) {: /return right :} | /else {: /return fallback :}',
            '/try {: /getat index=x [0] | /reverse not-a-list :} | /catch {: /return caught :}',
            '/test pattern="/fox/" The fox.',
            '/let x 3 | /test left=x rule=lt right=4',
            '/return <p>One</p><p>Two</p> | /$$ query=p take=textContent',
        ];
        const results = [];
        for (const script of scripts) {
            results.push((await executeSlashCommandsWithOptions(script, { handleExecutionErrors: false, handleParserErrors: false })).pipe);
        }
        return results;
    });
    expect(results).toEqual(['true', '18', 'true', '3', 'true', '[5,10]', '[2,5,8]', 'second', '{"a":[3,2]}', 'right', 'caught', 'true', 'true', '["One","Two"]']);
});

test('native chat toolbar fits on mobile and swipe cleanup preserves the displayed reply', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 865 });
    const details = await page.evaluate(async () => {
        const { newAssistantChat, chat, addOneMessage } = await import('/script.js');
        await newAssistantChat({ temporary: true });
        const add = async (label, swipeId) => {
            const swipes = [`${label}: First version`, `${label}: Keep the [blue] hinge`, `${label}: Last version`];
            const swipe_info = swipes.map((_, extraId) => ({ extra: { extraId } }));
            const message = {
                name: 'Assistant', is_user: false, is_system: false, extra: { extraId: swipeId },
                send_date: new Date().toISOString(), mes: swipes[swipeId], swipes, swipe_info, swipe_id: swipeId,
            };
            chat.push(message);
            await addOneMessage(message);
        };
        await add('**Earlier**', 0);
        await add('Older', 1);
        await add('Latest', 1);
        return { oldId: chat.length - 2, id: chat.length - 1 };
    });
    const toolbar = page.locator('#extensionTopBar');
    await page.locator('.cm-brand').click();
    await expect(toolbar.getByRole('combobox', { name: 'Switch chat' })).toBeVisible();
    await expect(toolbar.getByRole('searchbox')).toHaveCount(0);
    const frame = await toolbar.boundingBox();
    expect(frame.x + frame.width).toBeLessThanOrEqual(401);
    await dismissTool(page);

    const latestMessage = page.locator('#chat .last_mes');
    await expect(latestMessage.locator('.name_text')).toHaveCSS('font-weight', '500');
    await expect(latestMessage.locator('.mes_text')).toHaveCSS('font-weight', '400');
    await expect(page.locator('#chat .mes_text strong').filter({ hasText: 'Earlier' })).toHaveCSS('font-weight', '700');
    const openDelete = () => page.evaluate(async (id) => {
        const { deleteMessage } = await import('/script.js');
        window.swipeCleanupTest = deleteMessage(id, 1, true);
    }, details.id);
    await openDelete();
    const dialog = page.getByRole('dialog', { name: 'Delete message or swipe?' });
    const choices = dialog.locator('.popup-choice-grid .menu_button');
    await expect(choices).toHaveText(['Delete message', 'Keep only this swipe', 'Cancel', 'Delete swipe']);
    await expect(dialog.locator('.popup-button-cancel')).toBeFocused();
    await expect(dialog.locator('.popup-button-ok')).toHaveCSS('font-weight', '400');
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await openDelete();
    for (const [width, height] of [[1440, 900], [320, 568], [400, 865]]) {
        await page.setViewportSize({ width, height });
        await expect(dialog).toBeInViewport({ ratio: .99 });
        await expect.poll(() => choices.evaluateAll(buttons => buttons.length === 4 && buttons.every(button =>
            button.offsetHeight >= (innerWidth <= 1000 ? 44 : 36) && button.scrollWidth <= button.clientWidth + 1)
            && buttons[0].offsetTop === buttons[1].offsetTop && buttons[2].offsetTop === buttons[3].offsetTop
            && buttons[2].offsetTop > buttons[0].offsetTop)).toBe(true);
    }
    await page.getByRole('button', { name: 'Keep only this swipe' }).click();
    const outcome = await page.evaluate(async ({ id, oldId }) => {
        await window.swipeCleanupTest;
        const { chat } = await import('/script.js');
        const { executeSlashCommandsWithOptions } = SillyTavern.getContext();
        const snapshot = message => ({
            text: message.mes, swipeId: message.swipe_id,
            swipes: message.swipes, swipeInfo: message.swipe_info.map(info => info.extra.extraId),
        });
        const latest = snapshot(chat[id]);
        await executeSlashCommandsWithOptions('/cleanallswipes');
        return { latest, older: snapshot(chat[oldId]) };
    }, details);
    expect(outcome).toEqual({
        latest: { text: 'Latest: Keep the [blue] hinge', swipeId: 0, swipes: ['Latest: Keep the [blue] hinge'], swipeInfo: [1] },
        older: { text: 'Older: Keep the [blue] hinge', swipeId: 0, swipes: ['Older: Keep the [blue] hinge'], swipeInfo: [1] },
    });
});

async function openToolbarPlacement(page) {
    const drawer = page.locator('#user-settings-block');
    await page.locator('#user-settings-button > .drawer-toggle').evaluate(button => button.click());
    await drawer.getByRole('button', { name: /^Interface/ }).click();
    await drawer.getByRole('button', { name: /^Chat Interface/ }).click();
    const section = drawer.locator('details[data-section="Layout"]');
    if (!await section.evaluate(el => el.open)) await section.locator(':scope > summary').click();
    return drawer.getByRole('combobox', { name: 'Top Info Bar placement' });
}

async function expectToolbarProfilePosition(page) {
    const profiles = page.getByRole('region', { name: 'Connection profiles' });
    await expect(profiles.getByRole('combobox', { name: 'Switch connection profile' })).toBeVisible();
    const tint = await page.locator('#options').evaluate(node => getComputedStyle(node).backgroundColor);
    await expect(profiles).toHaveCSS('background-color', tint);
    await expect.poll(() => profiles.evaluate(panel => {
        const bounds = panel.getBoundingClientRect();
        const plug = document.getElementById('extensionTopBarToggleConnectionProfiles').getBoundingClientRect();
        const center = plug.left + plug.width / 2;
        const gap = Math.min(Math.abs(bounds.top - plug.bottom), Math.abs(plug.top - bounds.bottom));
        return bounds.width <= 321 && bounds.left >= 0 && bounds.right <= innerWidth
            && bounds.top >= 0 && bounds.bottom <= innerHeight && gap <= 8 && center >= bounds.left - 1 && center <= bounds.right + 1;
    })).toBe(true);
    return profiles;
}

test('Character and chat backgrounds override the global wallpaper and supply their own History covers', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const currentChat = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'Wallpaper QA');
        form.set('first_mes', 'The garden is quiet.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error(`Could not create wallpaper test character: ${response.status}`);
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Wallpaper QA'));
        const { saveChat } = await import('/script.js');
        await saveChat();
        await saveChat({ chatName: 'Inherited chapter' });
        return SillyTavern.getContext().chatId;
    });

    const global = 'landscape mountain lake';
    const character = 'bedroom clean';
    const chat = 'bedroom tatami';
    const nav = page.locator('#rn-left-rail [data-rn-key="backgrounds"]');
    const drawer = page.getByRole('region', { name: 'Backgrounds' });
    const wallpaper = name => drawer.getByRole('button', { name, exact: true });
    const selectScope = name => drawer.getByRole('tab', { name, exact: true }).click();
    const closeBackgrounds = () => drawer.getByRole('button', { name: 'Close Backgrounds' }).click();
    const expectBackground = name => expect(page.locator('#bg1')).toHaveCSS('background-image', new RegExp(`/backgrounds/${encodeURIComponent(name)}\\.jpg`));
    const savedSettings = () => page.waitForResponse(response => response.url().endsWith('/api/settings/save') && response.ok());
    const savedChat = () => page.waitForResponse(response => response.url().endsWith('/api/chats/save') && response.ok());

    await nav.click();
    await wallpaper(global).click();
    await expectBackground(global);
    await selectScope('Character');
    await expect(drawer.getByText('Choose a background for Wallpaper QA.')).toBeVisible();
    const characterSaved = savedSettings();
    await wallpaper(character).click();
    await characterSaved;
    await expectBackground(character);
    await selectScope('Chat');
    await expect(drawer.getByText('Using the character background.', { exact: false })).toBeVisible();
    const chatSaved = savedChat();
    await wallpaper(chat).click();
    await chatSaved;
    await expectBackground(chat);
    await selectScope('Global');
    await wallpaper('landscape beach night').click();
    await expectBackground(chat);
    const globalSaved = savedSettings();
    await wallpaper(global).click();
    await globalSaved;
    await closeBackgrounds();

    await page.reload();
    await page.waitForFunction(() => !document.getElementById('preloader'));
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Wallpaper QA'));
    });
    await expectBackground(chat);
    const toolbar = page.locator('#extensionTopBar');
    await toolbar.getByRole('button', { name: 'View chat files' }).click();
    const history = page.getByRole('complementary', { name: 'Chat History' });
    const cover = title => history.getByRole('article').filter({ hasText: title }).locator('.chlo-history-cover');
    await expect(cover(currentChat)).toHaveClass(/loaded/);
    await expect(cover(currentChat)).toHaveAttribute('src', `/thumbnail?type=bg&file=${encodeURIComponent(chat)}.jpg`);
    await expect(cover('Inherited chapter')).toHaveClass(/loaded/);
    await expect(cover('Inherited chapter')).toHaveAttribute('src', `/thumbnail?type=bg&file=${encodeURIComponent(character)}.jpg`);
    await history.getByRole('button', { name: /^Inherited chapter/ }).click();
    await expectBackground(character);

    await nav.click();
    await selectScope('Character');
    const clearedCharacter = savedSettings();
    await drawer.getByRole('button', { name: 'Use global background' }).click();
    await clearedCharacter;
    await expectBackground(global);
    await closeBackgrounds();
    await toolbar.getByRole('combobox', { name: 'Switch chat' }).selectOption(currentChat);
    await expectBackground(chat);
    await nav.click();
    await selectScope('Character');
    const restoredCharacter = savedSettings();
    await wallpaper(character).click();
    await restoredCharacter;
    await expectBackground(chat);
    await selectScope('Chat');
    const clearedChat = savedChat();
    await drawer.getByRole('button', { name: 'Use character background' }).click();
    await clearedChat;
    await expectBackground(character);
});

test('View Chat Files opens the themed history drawer with saved chat backgrounds and file actions', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.route('**/api/settings/save', route => route.fulfill({ status: 200 }));
    const toolbar = page.locator('#extensionTopBar');
    const launcher = toolbar.getByRole('button', { name: 'View chat files' });
    const title = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'History QA Archivist');
        form.set('first_mes', 'The archive opens at dusk.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error(`Could not create history test character: ${response.status}`);
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'History QA Archivist'));
        const { saveChat } = await import('/script.js');
        SillyTavern.getContext().chatMetadata.custom_background = 'url("backgrounds/bedroom%20tatami.jpg")';
        await saveChat();
        await saveChat({ chatName: 'Earlier chapter', withMetadata: { custom_background: undefined } });
        return SillyTavern.getContext().chatId;
    });

    const chat = page.locator('#sheld');
    await page.locator('#rn-left-rail [data-rn-key="backgrounds"]').click();
    const backgrounds = page.getByRole('region', { name: 'Backgrounds' });
    await backgrounds.getByRole('button', { name: 'landscape mountain lake', exact: true }).click();
    await backgrounds.getByRole('button', { name: 'Close Backgrounds' }).click();
    const before = await chat.boundingBox();
    await launcher.click();
    const history = page.getByRole('complementary', { name: 'Chat History' });
    const rail = await page.locator('#rn-left-rail').boundingBox();
    await expect(launcher).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#rn-left-rail [aria-controls="select_chat_popup"]')).toHaveCount(0);
    await expect.poll(async () => (await history.boundingBox()).x).toBeCloseTo(rail.x + rail.width, 0);
    expect((await chat.boundingBox()).x).toBeCloseTo(before.x, 0);
    await expect(history.getByRole('button', { name: 'New Chat' })).toBeVisible();
    await expect(history.getByRole('button', { name: 'Import Chat' })).toBeVisible();
    await expect(history.getByRole('button', { name: 'Backups' })).toBeVisible();
    const active = history.getByRole('article').filter({ hasText: title });
    const other = history.getByRole('article').filter({ hasText: 'Earlier chapter' });
    await expect(active.getByRole('button', { name: /^History QA Archivist/ })).toHaveAttribute('aria-current', 'true');
    await expect(active.locator('.chlo-history-cover')).toHaveClass(/loaded/);
    await expect(active.locator('.chlo-history-cover')).toHaveAttribute('src', '/thumbnail?type=bg&file=bedroom%20tatami.jpg');
    await expect(other.locator('.chlo-history-cover')).toHaveClass(/loaded/);
    await expect(other.locator('.chlo-history-cover')).toHaveAttribute('src', '/thumbnail?type=bg&file=landscape%20mountain%20lake.jpg');

    const search = history.getByRole('searchbox', { name: 'Search chats' });
    await search.fill('Earlier');
    await expect(history.getByRole('article')).toHaveCount(1);
    const download = page.waitForEvent('download');
    await other.getByRole('button', { name: 'Export JSONL chat file' }).click();
    expect((await download).suggestedFilename()).toBe('Earlier chapter.jsonl');
    await other.getByRole('button', { name: /^Earlier chapter/ }).click();
    await expect(history).toBeHidden();
    await expect(toolbar.getByRole('combobox', { name: 'Switch chat' })).toHaveValue('Earlier chapter');

    await launcher.click();
    await expect(history).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(history).toBeHidden();
    await expect(launcher).toBeFocused();
    await expect(launcher).toHaveAttribute('aria-expanded', 'false');
    await (await openToolbarPlacement(page)).selectOption('top');
    await page.getByRole('button', { name: 'Close User Settings' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.cm-brand').click();
    await launcher.click();
    await expect.poll(() => history.evaluate(node => {
        const frame = node.getBoundingClientRect();
        return {
            left: Math.round(frame.left),
            right: Math.round(frame.right),
            top: Math.round(frame.top),
            viewportOverflow: Math.max(0, Math.round(frame.bottom - innerHeight)),
        };
    })).toEqual({ left: 0, right: 320, top: 0, viewportOverflow: 0 });
    await expect(history.getByRole('button', { name: 'Close Chat History' })).toBeVisible();
    await history.getByRole('button', { name: 'Close Chat History' }).click();
    await expect(history).toBeHidden();
});

test('Top Info Bar reuses its live controls and the floating position and chat background', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const toolbar = page.locator('#extensionTopBar');
    const name = toolbar.locator('#rn-chat-name');
    const chatToolbar = page.locator('#sheld > #extensionTopBar');
    await expect(chatToolbar).toBeAttached();
    await expect(chatToolbar).toBeHidden(); // The Journal has no chat header.
    await expect(page.locator('#rn-top-bar #rn-chat-identity')).toHaveCount(0);
    const mode = await openToolbarPlacement(page);
    await expect(mode).toHaveValue('chat');
    await mode.selectOption('top');
    await expect(page.locator('#rn-top-bar #extensionTopBar')).toBeVisible();
    await expect(name).toHaveText('No character selected');
    expect(await name.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await page.getByRole('button', { name: 'Close User Settings' }).click();

    const title = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'Toolbar QA Archivist');
        form.set('first_mes', 'The chapter opens on a pale blue hinge.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error(`Could not create toolbar test character: ${response.status}`);
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Toolbar QA Archivist'));
        const { saveChat } = await import('/script.js');
        await saveChat();
        await saveChat({ chatName: 'Earlier chapter' });
        window.originalChatPicker = document.getElementById('extensionTopBarChatName');
        return SillyTavern.getContext().chatId;
    });
    await expect(toolbar.locator('#rn-chat-avatar img')).toBeVisible();
    await expect(name).toHaveText('Toolbar QA Archivist');
    await expect(toolbar.getByRole('combobox', { name: 'Switch chat' })).toHaveValue(title);
    for (const width of [1440, 1050]) {
        await page.setViewportSize({ width, height: 900 });
        const nav = await page.locator('#rn-top-bar').boundingBox();
        const identity = await toolbar.locator('#rn-chat-identity').boundingBox();
        const portrait = await toolbar.locator('#rn-chat-avatar').boundingBox();
        const leading = await toolbar.locator('.chlo-toolbar-leading').boundingBox();
        const trailing = await toolbar.locator('.chlo-toolbar-trailing').boundingBox();
        expect(Math.abs(identity.x + identity.width / 2 - (nav.x + nav.width / 2))).toBeLessThan(4);
        expect(portrait.width).toBeGreaterThanOrEqual(28);
        expect(await name.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
        expect(identity.x - (leading.x + leading.width)).toBeGreaterThanOrEqual(0);
        expect(identity.x - (leading.x + leading.width)).toBeLessThan(16);
        expect(trailing.x - (identity.x + identity.width)).toBeGreaterThanOrEqual(0);
        expect(trailing.x - (identity.x + identity.width)).toBeLessThan(16);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    const toggleSidebar = toolbar.getByRole('button', { name: 'Toggle sidebar' });
    await toolbar.locator('#rn-chat-identity').hover();
    await toggleSidebar.click();
    const sidebar = page.getByRole('complementary', { name: 'Chats' });
    await expect(sidebar.getByRole('heading', { name: 'Chats' })).toBeVisible();
    const currentChat = sidebar.getByRole('button', { name: title });
    const earlierChat = sidebar.getByRole('button', { name: /Earlier chapter/ });
    await expect(currentChat).toHaveAttribute('aria-current', 'true');
    for (const width of [1440, 1050, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(async () => {
            const panel = await sidebar.boundingBox();
            const row = await earlierChat.boundingBox();
            const rail = await page.locator('#rn-left-rail').boundingBox();
            const chat = await page.locator('#sheld').boundingBox();
            return panel.x >= (rail ? rail.x + rail.width : 0) - 1
                && row.x > panel.x && row.x + row.width < panel.x + panel.width
                && panel.x + panel.width <= (width > 1000 ? chat.x : width) + 1;
        }).toBe(true);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await earlierChat.click();
    await expect(toolbar.getByRole('combobox', { name: 'Switch chat' })).toHaveValue('Earlier chapter');
    await expect(earlierChat).toHaveAttribute('aria-current', 'true');
    await currentChat.click();
    await expect(toolbar.getByRole('combobox', { name: 'Switch chat' })).toHaveValue(title);
    await expect(await openToolbarPlacement(page)).toHaveValue('top');
    await page.getByRole('button', { name: 'Close User Settings' }).click();
    await sidebar.getByRole('button', { name: 'Close chat sidebar' }).click();
    await expect(sidebar).toBeHidden();

    const actions = toolbar.locator('.chlo-toolbar-leading');
    await page.mouse.move(700, 300);
    await page.locator('#send_textarea').focus();
    await expect(actions).toHaveCSS('opacity', '0');
    await toolbar.locator('#rn-chat-identity').hover();
    await expect(actions).toHaveCSS('opacity', '1');
    await toolbar.getByRole('button', { name: 'Show connection profiles' }).click();
    const profiles = await expectToolbarProfilePosition(page);
    await expect(profiles.getByRole('combobox')).toHaveValue(await page.locator('#connection_profiles').inputValue());
    await page.mouse.move(700, 300);
    await expect(actions).toHaveCSS('opacity', '0');
    await page.keyboard.press('Shift+Tab');
    await expect(toolbar.getByRole('button', { name: 'Toggle sidebar' })).toBeFocused();
    await expect(actions).toHaveCSS('opacity', '1');

    await (await openToolbarPlacement(page)).selectOption('floating');
    await page.getByRole('button', { name: 'Close User Settings' }).click();
    await expect(page.locator('#rn-top-bar #rn-chat-identity')).toHaveCount(0);
    await expectToolbarProfilePosition(page);
    await expect(actions).toHaveCSS('opacity', '1');
    await profiles.getByRole('button', { name: 'Close connection profiles' }).click();
    await expect(profiles).toBeHidden();
    const picker = toolbar.getByRole('combobox', { name: 'Switch chat' });
    expect(await picker.evaluate(select => select === window.originalChatPicker)).toBe(true);
    await expect(picker).toHaveValue(title);
    await expect(toolbar.getByRole('searchbox')).toHaveCount(0);

    const floating = page.locator('#chlo-toolbar-floating');
    const card = await floating.boundingBox();
    const identity = await toolbar.locator('#rn-chat-identity').boundingBox();
    const action = await toolbar.getByRole('button', { name: 'View chat files' }).boundingBox();
    expect(card.width).toBeLessThan(380);
    expect(card.height).toBeGreaterThan(110);
    expect(action.y).toBeGreaterThanOrEqual(identity.y + identity.height);
    expect(action.x + action.width).toBeLessThan(card.x + card.width);
    await page.locator('[data-rn-key="backgrounds"]').click();
    const drawer = page.getByRole('region', { name: 'Backgrounds' });
    const global = drawer.locator('.bg_example[bgfile="landscape mountain lake.jpg"]');
    const alternate = drawer.locator('.bg_example[bgfile="bedroom tatami.jpg"]');
    await global.getByRole('button', { name: 'landscape mountain lake' }).click();
    const wallpaper = () => floating.evaluate(node => getComputedStyle(node).backgroundImage);
    await expect.poll(wallpaper).toMatch(/landscape(?:%20| )mountain/);
    await alternate.hover();
    await alternate.getByRole('button', { name: 'Background actions' }).click();
    await alternate.getByRole('button', { name: 'Lock', exact: true }).click();
    await expect.poll(wallpaper).toMatch(/bedroom(?:%20| )tatami/);
    await drawer.getByRole('button', { name: 'Close Backgrounds' }).click();

    const handle = toolbar.getByRole('button', { name: 'Move Top Info Bar' });
    await toolbar.getByRole('button', { name: 'Show connection profiles' }).click();
    await expectToolbarProfilePosition(page);
    const initial = await floating.boundingBox();
    const grip = await handle.boundingBox();
    const saved = page.waitForResponse(response => {
        if (!response.ok() || !response.url().endsWith('/api/settings/save')) return false;
        const settings = response.request().postDataJSON();
        const position = JSON.parse(settings.accountStorage?.chloChatToolbarPosition ?? '{}');
        return settings.accountStorage?.chloChatToolbarPlacement === 'floating' && position.x < .92 && position.y > .18;
    });
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x - 180, grip.y + 110, { steps: 8 });
    await page.mouse.up();
    const moved = await floating.boundingBox();
    expect(moved.x).toBeLessThan(initial.x - 120);
    expect(moved.y).toBeGreaterThan(initial.y + 80);
    await expectToolbarProfilePosition(page);
    await saved;
    await page.reload();
    await expect(floating).toBeVisible();
    await expect.poll(async () => Math.abs((await floating.boundingBox()).x - moved.x)).toBeLessThan(3);
    await expect.poll(async () => Math.abs((await floating.boundingBox()).y - moved.y)).toBeLessThan(3);

    // Reload lands on the Journal by default. Open the saved chat again
    // before checking its in-chat toolbar and the connection profile menu.
    await page.locator('#preloader').waitFor({ state: 'detached' });
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Toolbar QA Archivist'));
    });
    await (await openToolbarPlacement(page)).selectOption('chat');
    await expect(page.locator('#sheld > #extensionTopBar')).toBeVisible();
    await expect(page.locator('#rn-chat-identity')).toHaveCount(0);
    await expect(toolbar.getByRole('searchbox')).toHaveCount(0);
    await expectToolbarProfilePosition(page);
});

test('Top Info Bar uses Chat controls on phones and restores each desktop placement', async ({ page }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openDefaultChat(page);
    await page.evaluate(() => { window.originalChatPicker = document.getElementById('extensionTopBarChatName'); });
    for (const [mode, host, width] of [['top', '#rn-top-bar', 390], ['floating', '#chlo-toolbar-floating', 320], ['chat', '#sheld', 400]]) {
        await (await openToolbarPlacement(page)).selectOption(mode);
        await page.getByRole('button', { name: 'Close User Settings' }).click();
        const desktop = page.locator(host + ' #extensionTopBar');
        await expect(desktop).toBeVisible();
        await page.setViewportSize({ width, height: 760 });
        const toolbar = page.locator('#chlo-toolbar-mobile-slot > #extensionTopBar');
        await expect(page.locator('#chlo-toolbar-native-slot')).toBeHidden();
        await expect(page.locator('#chlo-toolbar-floating')).toBeHidden();
        await expect(page.locator('#extensionTopBar')).toHaveCount(1);
        await page.locator('.cm-brand').click();
        await expect(toolbar).toBeInViewport();
        expect(await toolbar.locator('.right_menu_button').evaluateAll(buttons => buttons.length === 7 && buttons.every(node => {
            const box = node.getBoundingClientRect();
            return box.left >= 0 && box.right <= innerWidth && box.width >= 44 && box.height >= 44;
        }))).toBe(true);
        await toolbar.getByRole('button', { name: 'Show connection profiles' }).click();
        const profiles = await expectToolbarProfilePosition(page);
        await profiles.getByRole('button', { name: 'Close connection profiles' }).click();
        expect(await page.evaluate(async () => (await import('/scripts/chlolirium/chat-toolbar/placement.js')).getToolbarPlacement())).toBe(mode);
        await page.setViewportSize({ width: 1440, height: 900 });
        await expect(desktop).toBeVisible();
        expect(await desktop.locator('#extensionTopBarChatName').evaluate(node => node === window.originalChatPicker)).toBe(true);
    }
});

test('lorebook activity shows the accepted entries and clears on a no-match reply', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 865 });
    await page.evaluate(async () => {
        const script = await import('/script.js');
        const { onWorldInfoChange, getWorldInfoPrompt } = await import('/scripts/world-info.js');
        const { beginLoreCapture, recordLoreScan } = await import('/scripts/chlolirium/lorebooks/activity.js');
        await script.newAssistantChat({ temporary: true });
        await onWorldInfoChange({ state: 'on', silent: 'true' }, 'QA Ledger');
        const response = async (input, dryRun = false) => {
            const capture = beginLoreCapture('normal', dryRun);
            const { activatedEntries } = await getWorldInfoPrompt([input], 4096, dryRun);
            recordLoreScan(capture, activatedEntries);
            if (dryRun) return;
            script.chat.push({ name: 'Assistant', mes: 'Reply', is_user: false, extra: {} });
            await script.eventSource.emit(script.event_types.MESSAGE_RECEIVED, script.chat.length - 1, 'normal');
        };
        window.loreTestReply = response;
        await response('I open the blue hinge.');
        await response('This is a preview without the key.', true);
    });
    const trigger = page.getByRole('button', { name: 'Lorebook activity' });
    await expect(trigger).toHaveAttribute('data-stwii-badge-count', '1');
    await trigger.click();
    const panel = page.getByRole('dialog', { name: 'Lorebook activity' });
    await expect(panel.getByRole('heading', { name: 'QA Ledger' })).toBeVisible();
    await panel.locator('summary').filter({ hasText: 'Blue hinge' }).click();
    await expect(panel.getByText('The blue hinge locks at dusk.')).toBeVisible();
    await page.evaluate(() => window.loreTestReply('An unrelated reply.'));
    await expect(panel.getByText('No lorebook entries activated for the last reply.')).toBeVisible();
    const output = await page.evaluate(async () => (await SillyTavern.getContext().executeSlashCommandsWithOptions('/wi-triggered')).pipe);
    expect(output).toBe('[]');
});

async function openCharacterDrawerIfNeeded(page, drawer) {
    if (!await drawer.isVisible()) await page.locator('#rightNavHolder > .drawer-toggle').click();
}

for (const [device, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    test(`character editor preserves a card from creation through portrait replacement, rename and export on ${device}`, async ({ page }) => {
        test.setTimeout(75000);
        const initial = 'Atlas draft ' + device, name = 'Atlas keeper ' + device;
        const description = '{{char}} keeps the archive for {{user}}.';
        await page.setViewportSize(viewport);
        await page.evaluate(async () => {
            const ctx = SillyTavern.getContext();
            ctx.powerUserSettings.never_resize_avatars = true;
            window.editorEvents = [];
            window.editorControls = ['form_create', 'character_name_pole', 'add_avatar_button', 'description_textarea', 'scenario_pole'].map(id => document.getElementById(id));
            for (const key of ['CHARACTER_EDITOR_OPENED', 'CHARACTER_EDITED', 'CHARACTER_RENAMED']) ctx.eventSource.on(ctx.eventTypes[key], () => window.editorEvents.push(key));
        });
        const drawer = page.locator('#right-nav-panel');
        await openCharacterDrawerIfNeeded(page, drawer);
        await drawer.locator('#rcp-create-menu > summary').click();
        await drawer.getByRole('button', { name: 'New character', exact: true }).click();
        await drawer.getByPlaceholder('Name this character').fill(initial);
        await drawer.locator('#description_textarea').fill(description);
        await drawer.locator('#firstmessage_textarea').fill('Welcome, {{user}}.');
        await drawer.locator('.rcp-advanced-header').press('Enter');
        await drawer.locator('.editor_maximize[data-for="scenario_pole"]').click();
        const expanded = page.locator('dialog[open]');
        await expanded.locator('textarea[data-for="scenario_pole"]').fill('A library after sunset.');
        await expanded.locator('.popup-button-ok').click();
        await expect(drawer.locator('#scenario_pole')).toHaveValue('A library after sunset.');
        const fields = await drawer.locator('#form_create').evaluate(form => Object.fromEntries([...new FormData(form)].filter(([, value]) => typeof value === 'string')));
        expect(fields).toMatchObject({ ch_name: initial, description, scenario: 'A library after sunset.' });
        const created = page.waitForResponse(r => r.url().endsWith('/api/characters/create') && r.ok());
        await drawer.locator('#create_button_label').click();
        await created;
        const list = drawer.locator('#rm_print_characters_block');
        await list.getByText(initial, { exact: true }).click();
        await openCharacterDrawerIfNeeded(page, drawer);
        await expect(drawer.locator('#rcp-character-name')).toHaveText(initial);
        const actions = drawer.locator('#rcp-detail-menu > summary');
        await expect(actions).toBeVisible();
        await actions.press('Enter');
        const more = drawer.locator('#rcp-more-disclosure > summary');
        await expect(more).toBeVisible();
        await more.press('Enter');
        const rename = drawer.getByRole('button', { name: 'Rename', exact: true });
        await expect(rename).toBeVisible();
        await rename.press('Enter');
        const prompt = page.locator('dialog[open]');
        await prompt.locator('.popup-input').fill(name);
        const renamed = page.waitForResponse(r => r.url().endsWith('/api/characters/rename') && r.ok());
        await prompt.locator('.popup-button-ok').click();
        await renamed;
        await prompt.filter({ hasText: 'Past chats will still contain' }).locator('.popup-button-cancel').click();
        await openCharacterDrawerIfNeeded(page, drawer);
        await expect(drawer.locator('#rcp-character-name')).toHaveText(name);
        const edited = page.waitForResponse(r => new URL(r.url()).pathname === '/api/characters/edit' && r.ok());
        const sample = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = 32; canvas.height = 48;
            const paint = canvas.getContext('2d');
            paint.fillStyle = '#24748c'; paint.fillRect(0, 0, canvas.width, canvas.height);
            return canvas.toDataURL('image/png').split(',')[1];
        });
        const picker = page.waitForEvent('filechooser');
        await drawer.locator('#avatar_div_div').click();
        await (await picker).setFiles({ name: 'atlas.png', mimeType: 'image/png', buffer: Buffer.from(sample, 'base64') });
        await edited;
        await expect.poll(() => page.evaluate(() => window.editorEvents.includes('CHARACTER_EDITED'))).toBe(true);
        await drawer.getByRole('button', { name: 'Back to characters' }).click();
        await list.getByText(name, { exact: true }).click();
        await openCharacterDrawerIfNeeded(page, drawer);
        await expect(drawer.locator('#description_textarea')).toHaveValue(description);
        await expect(actions).toBeVisible();
        await actions.press('Enter');
        await drawer.getByRole('button', { name: 'Export character' }).press('Enter');
        const download = page.waitForEvent('download');
        await drawer.locator('.export_format[data-format="json"]').click();
        const exported = await download;
        expect(exported.suggestedFilename()).toBe(name + '.json');
        const data = JSON.parse(await readFile(await exported.path(), 'utf8')).data;
        expect(data).toMatchObject({ name, description, first_mes: 'Welcome, {{user}}.', scenario: 'A library after sunset.' });
        const runtime = await page.evaluate(async name => {
            const response = await fetch('/characters/' + encodeURIComponent(name + '.png'), { cache: 'no-store' });
            const bitmap = await createImageBitmap(await response.blob());
            const canvas = document.createElement('canvas'), paint = canvas.getContext('2d');
            paint.drawImage(bitmap, 0, 0);
            const pixel = [...paint.getImageData(6, 6, 1, 1).data];
            bitmap.close();
            return { pixel, sameControls: window.editorControls.every(node => node && node === document.getElementById(node.id)), text: (await import('/script.js')).substituteParams('{{char}}'), events: window.editorEvents };
        }, name);
        expect(runtime.pixel).toEqual([36, 116, 140, 255]);
        expect(runtime.sameControls).toBe(true);
        expect(runtime.text).toBe(name);
        expect(runtime.events).toEqual(expect.arrayContaining(['CHARACTER_EDITOR_OPENED', 'CHARACTER_EDITED', 'CHARACTER_RENAMED']));
    });
}

for (const width of [1440, 390]) {
    test(`Character toolbar keeps keyboard control of its layout and extension actions at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.locator('#rightNavHolder > .drawer-toggle').click();
        const grid = page.locator('#charListGridToggle');
        const gridState = () => page.locator('body').evaluate(body => body.classList.contains('charListGrid'));
        const before = await gridState();
        await grid.focus();
        await page.keyboard.press('Space');
        await expect.poll(gridState).toBe(!before);
        await expect(grid).toHaveAttribute('aria-pressed', String(!before));
        await expect(grid).toBeFocused();
        await page.keyboard.press('Enter');
        await expect.poll(gridState).toBe(before);
        await page.evaluate(async () => (await import('/script.js')).printCharacters());
        await expect(grid).toBeFocused();

        // A late extension contributes a real action to the documented slot.
        await page.evaluate(() => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Extension action QA';
            button.dataset.calls = '0';
            button.onclick = () => { button.dataset.calls = String(Number(button.dataset.calls) + 1); };
            const custom = document.createElement('div');
            custom.textContent = 'Custom extension action';
            custom.onclick = () => { custom.dataset.called = 'true'; };
            document.getElementById('rm_buttons_container').append(button, custom);
        });
        const create = page.locator('#rcp-create-menu > summary');
        await create.press('Enter');
        const extra = page.getByRole('button', { name: 'Extension action QA' });
        await extra.press('Enter');
        await expect(page.locator('#rm_buttons_container button')).toHaveAttribute('data-calls', '1');
        await expect(create).toBeFocused();
        await create.press('Enter');
        const custom = page.getByText('Custom extension action', { exact: true });
        await custom.click();
        await expect(custom).toHaveAttribute('data-called', 'true');
        await expect(custom).toBeHidden();
        await create.press('Enter');
        await page.keyboard.press('Escape');
        await expect(create).toBeFocused();
        await expect(page.locator('#right-nav-panel')).toHaveClass(/openDrawer/);

        await create.press('Enter');
        const [chooser] = await Promise.all([
            page.waitForEvent('filechooser'),
            page.locator('#character_import_button').press('Enter'),
        ]);
        await chooser.setFiles([]);
        const name = await page.locator('#rm_print_characters_block .character_select .ch_name').first().textContent();
        await create.press('Enter');
        await page.locator('#rm_button_group_chats').press('Space');
        const group = page.locator('#rm_group_chats_block');
        await expect(group.getByRole('heading', { name: 'Create group chat' })).toBeVisible();
        await group.getByRole('searchbox', { name: 'Find a character' }).fill(name);
        const member = group.locator('#rm_group_add_members .group_member').filter({ hasText: name }).first();
        await member.getByRole('button', { name: 'Add to group' }).press('Enter');
        await expect(group.locator('#rm_group_members').getByText(name, { exact: true })).toBeVisible();
    });
}

test('repeated bulk editing selects exactly the visible characters without accumulating document handlers', async ({ page }) => {
    await page.locator('#rightNavHolder > .drawer-toggle').click();
    const library = page.locator('#rm_characters_block');
    const cards = library.locator('#rm_print_characters_block .character_select');
    await expect(cards.first()).toBeVisible();
    const total = await cards.count();
    const count = library.locator('#bulkSelectedCount');
    const toggle = async () => {
        await library.locator('#rcp-create-menu > summary').click();
        await library.locator('#bulkEditButton').click();
    };
    // These are jQuery's delegated checkbox handlers, not the native row-selection listener.
    const handlerCount = () => page.evaluate(() => (jQuery._data(document, 'events')?.click || [])
        .filter(handler => handler.selector === '.bulk_select_checkbox').length);
    const before = await handlerCount();
    for (let cycle = 0; cycle < 3; cycle++) {
        await toggle();
        await expect(count).toHaveText('0');
        await cards.first().locator('.bulk_select_checkbox').check();
        await expect(count).toHaveText('1');
        await cards.first().locator('.bulk_select_checkbox').uncheck();
        await cards.first().locator('.bulk_select_checkbox').press('Space');
        await expect(count).toHaveText('1');
        await cards.first().locator('.bulk_select_checkbox').press('Space');
        await expect(count).toHaveText('0');
        await library.locator('#bulkSelectAllButton').click();
        await expect(count).toHaveText(String(total));
        await library.locator('#bulkSelectAllButton').click();
        await expect(count).toHaveText('0');
        await toggle();
        await expect(count).toBeHidden();
        await expect(library).toBeVisible();
    }
    expect(await handlerCount()).toBe(before);
});

async function openRosterFixture(page, prefix, count) {
    const group = await page.evaluate(async ({ prefix, count }) => {
        const ctx = SillyTavern.getContext();
        const { accountStorage } = await import('/scripts/util/AccountStorage.js');
        accountStorage.setItem('GroupMembers_PerPage', 5);
        const names = Array.from({ length: count }, (_, i) => prefix + ' ' + (i + 1));
        for (const name of names) {
            const form = new FormData();
            form.set('ch_name', name);
            form.set('description', name + ' watches the harbor.');
            const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
            if (!response.ok) throw Error('Could not create ' + name);
        }
        await ctx.getCharacters();
        const members = names.map(name => ctx.characters.find(c => c.name === name).avatar);
        const response = await fetch('/api/groups/create', {
            method: 'POST', headers: ctx.getRequestHeaders(),
            body: JSON.stringify({ name: prefix + ' group', members, disabled_members: [], activation_strategy: 4 }),
        });
        if (!response.ok) throw Error('Could not create fixture group');
        const { id } = await response.json();
        await ctx.getCharacters();
        await (await import('/scripts/group-chats.js')).openGroupById(id);
        return { id, names, members, chatId: (await import('/script.js')).getCurrentChatId() };
    }, { prefix, count });
    await page.locator('#rightNavHolder > .drawer-toggle').click();
    await expect(page.locator('#rm_group_chats_block')).toBeVisible();
    return group;
}

test('the group drawer and pop-out agree on mute, member order and the character being previewed', async ({ page }) => {
    test.setTimeout(60_000);
    const group = await openRosterFixture(page, 'Roster Harbor', 3);
    const drawer = page.locator('#rm_group_chats_block');
    const roster = drawer.locator('#rm_group_members');
    await drawer.locator('#groupCurrentMemberPopoutButton').click();
    const pop = page.locator('#groupMemberListPopout');
    const row = (scope, i) => scope.locator('.group_member').filter({ hasText: group.names[i] });
    await row(roster, 1).locator('[data-action="disable"]').click();
    await expect(row(pop, 1)).toHaveClass(/disabled/);
    await expect(row(pop, 1).locator('[data-action="disable"]')).toBeHidden();
    await expect(row(pop, 1).locator('[data-action="add"]')).toBeHidden();
    await row(pop, 1).locator('[data-action="enable"]').press('Space');
    await expect(row(roster, 1)).not.toHaveClass(/disabled/);
    await row(pop, 1).locator('[data-action="up"]').press('Space');
    await expect(roster.locator('.ch_name')).toHaveText([group.names[1], group.names[0], group.names[2]]);
    await expect(pop.locator('.ch_name')).toHaveText([group.names[1], group.names[0], group.names[2]]);
    await row(pop, 0).locator('[data-action="disable"]').click();
    await expect(drawer).toBeVisible();
    await expect(row(roster, 0)).toHaveClass(/disabled/);
    await pop.locator('#groupMemberListPopoutClose').press('Enter');
    await expect(pop).toHaveCount(0);
    const opener = drawer.locator('#groupCurrentMemberPopoutButton');
    await expect(opener).toBeFocused();
    await opener.press('Space');
    await expect(pop.locator('#groupMemberListPopoutClose')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(opener).toBeFocused();
    await row(roster, 1).locator('[data-action="view"]').press('Space');
    await expect(page.locator('#rcp-character-name')).toHaveText(group.names[1]);
    expect(await page.evaluate(async () => ({ id: SillyTavern.getContext().groupId, chat: (await import('/script.js')).getCurrentChatId() }))).toEqual({ id: group.id, chat: group.chatId });
});

test('group member commands edit the active cast once without changing pages or editing a new draft', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const group = await openRosterFixture(page, 'Roster Station', 7);
    const drawer = page.locator('#rm_group_chats_block');
    const pager = drawer.locator('#rm_group_members_pagination');
    const command = script => page.evaluate(script => SillyTavern.getContext().executeSlashCommandsWithOptions(script, { handleExecutionErrors: false, handleParserErrors: false }).then(result => result.pipe), script);
    const snapshot = () => page.evaluate(async id => {
        const { groups } = await import('/scripts/group-chats.js');
        const g = groups.find(item => item.id === id);
        return { members: [...g.members], muted: [...g.disabled_members] };
    }, group.id);
    await expect(pager.getByRole('status')).toHaveText('1–5 of 7');
    await command('/member-down 0');
    const order = [group.members[1], group.members[0], ...group.members.slice(2)];
    await expect.poll(snapshot).toEqual({ members: order, muted: [] });
    await command('/member-disable 6');
    await expect.poll(snapshot).toEqual({ members: order, muted: [group.members[6]] });
    await expect(pager.getByRole('status')).toHaveText('1–5 of 7');
    await expect(pager.locator('select')).toHaveValue('5');
    await pager.getByRole('button', { name: 'Next page' }).click();
    const lastRow = drawer.locator('#rm_group_members .group_member').filter({ hasText: group.names[6] });
    await expect(lastRow).toHaveClass(/disabled/);
    await expect(lastRow.locator('[data-action="enable"]')).toBeVisible();
    await drawer.locator('#rm_button_back_from_group').click();
    await page.locator('#rcp-create-menu > summary').click();
    await page.locator('#rm_button_group_chats').click();
    await expect(drawer.getByRole('heading', { name: 'Create group chat' })).toBeVisible();
    await drawer.getByLabel('Group name').fill('Unrelated draft');
    await command('/member-enable 6');
    await command('/member-remove 5');
    const remaining = order.filter(avatar => avatar !== group.members[5]);
    await expect.poll(snapshot).toEqual({ members: remaining, muted: [] });
    expect(await command('/member-add ' + group.names[5])).toBe(group.names[5]);
    const restored = [...remaining, group.members[5]];
    await expect.poll(snapshot).toEqual({ members: restored, muted: [] });
    await expect(drawer.getByLabel('Group name')).toHaveValue('Unrelated draft');
    await expect(drawer.locator('#rm_group_members .group_member')).toHaveCount(0);
    await expect(drawer.locator('#rm_group_submit')).toBeDisabled();
    await expect.poll(() => page.evaluate(async id => {
        const response = await fetch('/api/groups/all', { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders() });
        const saved = (await response.json()).find(item => item.id === id);
        return { members: saved.members, muted: saved.disabled_members };
    }, group.id)).toEqual({ members: restored, muted: [] });

    await command('/member-remove ' + group.names[5]);
    await expect.poll(async () => (await savedGroupFile(group.id)).members).toEqual(remaining);
    await page.route('**/api/groups/edit', route => route.fulfill({ status: 503 }));
    expect(await command('/member-add ' + group.names[5])).toBe('');
    expect((await savedGroupFile(group.id)).members).toEqual(remaining);
});

async function autosaveFixtures(page, names) {
    return page.evaluate(async names => {
        const ctx = SillyTavern.getContext();
        const { getGroups } = await import('/scripts/group-chats.js');
        const ids = [];
        for (const name of names) {
            const response = await fetch('/api/groups/create', {
                method: 'POST', headers: ctx.getRequestHeaders(),
                body: JSON.stringify({ name, members: [ctx.characters[0].avatar] }),
            });
            if (!response.ok) throw Error('Could not create fixture group');
            ids.push((await response.json()).id);
        }
        await getGroups();
        return ids;
    }, names);
}
const savedGroupFile = async id => JSON.parse(await readFile(path.join(dataRoot, 'default-user', 'groups', id + '.json'), 'utf8'));

test('group autosave keeps both names on disk when switching groups inside one typing pause', async ({ page }) => {
    const ids = await autosaveFixtures(page, ['Harbor rehearsal', 'Station rehearsal']);
    const names = ['Harbor, evening', 'Station, morning'];
    // Dispatch the same events as typing, in one turn so the debounce interval cannot expire between groups.
    await page.evaluate(async ({ ids, names }) => {
        const { select_group_chats } = await import('/scripts/group-chats.js');
        const input = document.getElementById('rm_group_chat_name');
        ids.forEach((id, i) => {
            select_group_chats(id, true);
            input.value = names[i];
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }, { ids, names });
    await expect.poll(async () => Promise.all(ids.map(async id => (await savedGroupFile(id)).name))).toEqual(names);
    await page.reload();
    await expect.poll(() => page.evaluate(async ids => {
        const { groups } = await import('/scripts/group-chats.js');
        return ids.map(id => groups.find(g => g.id === id)?.name);
    }, ids)).toEqual(names);
});

test('group autosave survives a library refresh and a browser reload before the delayed save', async ({ page }) => {
    const [id] = await autosaveFixtures(page, ['Afternoon']);
    const title = await page.evaluate(async id => {
        const api = await import('/scripts/group-chats.js');
        api.groups.find(g => g.id === id).name = 'After midnight';
        await api.editGroup(id, false, false);
        await api.getGroups();
        return api.groups.find(g => g.id === id).name;
    }, id);
    expect(title).toBe('After midnight');
    expect((await savedGroupFile(id)).name).toBe('Afternoon');
    await page.reload();
    await expect.poll(async () => (await savedGroupFile(id)).name).toBe('After midnight');
});

test('group autosave reports a rejected write and lets the user retry from the phone drawer', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const [id] = await autosaveFixtures(page, ['Undertow']);
    await page.evaluate(async id => (await import('/scripts/group-chats.js')).openGroupById(id), id);
    await page.locator('#rightNavHolder > .drawer-toggle').click();
    const drawer = page.locator('#rm_group_chats_block');
    await expect(drawer).toBeVisible();
    await page.route('**/api/groups/edit', route => route.fulfill({ status: 503, body: 'Temporarily unavailable' }));
    const failed = page.waitForResponse(r => r.url().endsWith('/api/groups/edit') && r.status() === 503);
    await drawer.getByLabel('Group name').fill('Undertow at dawn');
    await failed;
    const retry = drawer.getByRole('button', { name: 'Retry save' });
    await expect(retry).toBeVisible();
    expect((await savedGroupFile(id)).name).toBe('Undertow');
    await page.evaluate(async () => (await import('/scripts/group-chats.js')).getGroups());
    await expect(drawer.getByLabel('Group name')).toHaveValue('Undertow at dawn');
    await page.unroute('**/api/groups/edit');
    await retry.click();
    await expect.poll(async () => (await savedGroupFile(id)).name).toBe('Undertow at dawn');
    await expect(retry).toBeHidden();
});

test('group autosave cannot recreate a deleted group even if an old edit reaches the server afterward', async ({ page }) => {
    const [id] = await autosaveFixtures(page, ['Closing night']);
    const status = await page.evaluate(async id => {
        const api = await import('/scripts/group-chats.js');
        const group = api.groups.find(g => g.id === id);
        group.name = 'Final edit';
        await api.editGroup(id, false, false);
        const old = JSON.stringify(group);
        await api.deleteGroup(id);
        const response = await fetch('/api/groups/edit', { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders(), body: old });
        return response.status;
    }, id);
    expect(status).toBe(404);
    await expect(savedGroupFile(id)).rejects.toMatchObject({ code: 'ENOENT' });
});

test('group autosave keeps edits from another tab and asks before replacing a changed field', async ({ page }) => {
    const [id] = await autosaveFixtures(page, ['Harbor']);
    await page.evaluate(async id => (await import('/scripts/group-chats.js')).openGroupById(id), id);
    await page.locator('#rightNavHolder > .drawer-toggle').click();
    const drawer = page.locator('#rm_group_chats_block');
    const remoteEdit = changes => page.evaluate(async ({ id, changes }) => {
        const headers = SillyTavern.getContext().getRequestHeaders();
        const all = await fetch('/api/groups/all', { method: 'POST', headers });
        const saved = (await all.json()).find(group => group.id === id);
        const response = await fetch('/api/groups/edit', { method: 'POST', headers, body: JSON.stringify({ ...saved, ...changes }) });
        if (!response.ok) throw Error('Could not simulate an independent writer');
    }, { id, changes });
    await remoteEdit({ auto_mode_delay: 12 });
    await drawer.getByLabel('Group name').fill('Harbor at dusk');
    // Finish this edit and its library refresh before the independent writer changes the name.
    expect(await page.evaluate(async id => (await import('/scripts/group-chats.js')).editGroup(id, true, true), id)).toBe(true);
    await expect.poll(async () => {
        const group = await savedGroupFile(id);
        return [group.name, group.auto_mode_delay];
    }).toEqual(['Harbor at dusk', 12]);

    await remoteEdit({ name: 'Renamed in another tab' });
    await drawer.getByLabel('Group name').fill('My local name');
    await expect(drawer.getByRole('button', { name: 'Save my changes' })).toBeVisible();
    expect((await savedGroupFile(id)).name).toBe('Renamed in another tab');
    await drawer.getByRole('button', { name: 'Use saved settings' }).click();
    await expect(drawer.getByLabel('Group name')).toHaveValue('Renamed in another tab');
});

test('vectorized Lorebooks keep restricted entries out of embeddings and the results budget', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const { user_avatar } = await import('/scripts/personas.js');
        ctx.extensionSettings.vectors = { source: 'transformers', enabled_world_info: true, enabled_chats: false, enabled_files: false,
            enabled_for_all: false, query: 2, max_entries: 1, score_threshold: 0 };
        const { init } = await import('/scripts/extensions/vectors/index.js');
        await init();
        const filter = [{ type: 'persona', name: user_avatar, state: 'excluded' }];
        const row = (uid, content, extra) => ({ uid, world: 'Harbor test', content, vectorized: true, ...extra });
        const rows = [row(1, 'Cached'), row(2, 'Public'), row(3, 'Public', { vectorized: false }), row(4, 'Public', { disable: true }),
            row(5, 'Hidden', { characterFilter: filter })];
        const writes = [], activated = [], queries = [];
        ctx.eventSource.on(ctx.eventTypes.WORLDINFO_ENTRIES_LOADED, ({ globalLore }) => globalLore.push(...rows));
        ctx.eventSource.on(ctx.eventTypes.WORLDINFO_FORCE_ACTIVATE, entries => activated.push(entries.map(entry => entry.uid)));
        // Exercise the real local index with deterministic embeddings. No provider or model download.
        const original = window.fetch;
        window.fetch = (url, opts) => {
            if (!String(url).startsWith('/api/vector/')) return original(url, opts);
            const body = JSON.parse(opts.body);
            if (body.items) writes.push(...body.items.map(x => x.text));
            if (body.searchText) queries.push(body.searchText);
            Object.assign(body, { source: 'webllm', model: 'qa', embeddings: { Cached: [1, 0], Public: [0.8, 0.6], Hidden: [0, 1],
                [body.searchText]: [1, 0] } });
            return original(url, { ...opts, body: JSON.stringify(body) });
        };
        let reads = 0;
        const chat = Array.from({ length: 300 }, (_, i) => ({ get mes() { reads++; return String(i); } }));
        try {
            await window.vectors_rearrangeChat(chat);
            rows[0].characterFilter = filter;
            await window.vectors_rearrangeChat(chat);
            rows[0].characterFilter = [];
            await window.vectors_rearrangeChat(chat);
        } finally {
            window.fetch = original;
        }
        return { writes, activated, queries, reads };
    });
    expect(result.queries).toEqual(Array(3).fill('299\n298'));
    expect(result.writes.sort()).toEqual(['Cached', 'Public']);
    expect(result.activated).toEqual([[1], [2], [1]]);
    expect(result.reads).toBe(6);
});

test('late model provider lists cannot replace a newer selection or cancel another menu', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const { syncOpenRouterProvidersForModel: openRouter, syncNanoGptProvidersForModel: nano } = await import('/scripts/textgen-models.js');
        const makeMenu = () => {
            const select = document.createElement('select');
            select.append(new Option('A', 'a'), new Option('B', 'b'));
            return select;
        };
        const chat = makeMenu(), text = makeMenu(), other = makeMenu();
        const available = select => [...select.options].filter(o => !o.disabled).map(o => o.value);
        const original = window.fetch;
        const release = [];
        window.fetch = async (url, opts) => {
            if (!/^\/api\/(openrouter|nanogpt)\/models\/providers$/.test(url)) return original(url, opts);
            const id = JSON.parse(opts.body).model.split('/')[1];
            const data = url.includes('nanogpt') ? { supportsProviderSelection: true, providers: [id] } : [id];
            // Deliberately complete a buffered response even after cancellation.
            if (id === 'a') await new Promise(resolve => release.push(resolve));
            return Response.json(data);
        };
        try {
            const pending = [openRouter('qa/a', chat), nano('qa/a', other), openRouter('qa/a', text)];
            await Promise.all([openRouter('qa/b', chat), nano('qa/b', other)]);
            release.forEach(resolve => resolve());
            await Promise.all(pending);
            return [available(chat), available(other), available(text)];
        } finally {
            window.fetch = original;
        }
    });
    expect(result).toEqual([['b'], ['b'], ['a']]);
});

test('Guided tools and memory requests respect the selected connection profile', async ({ page }) => {
    const calls = await page.evaluate(async () => {
        const { requestCompletion } = await import('/scripts/chlolirium/guided-generations/scripts/utils/llmClient.js');
        const { requestMemoryCompletion } = await import('/scripts/chlolirium/memory-books/agents.js');
        const { ChatCompletionService } = await import('/scripts/custom-request.js');
        const { oai_settings } = await import('/scripts/openai.js');
        const ctx = SillyTavern.getContext();
        const presetName = ctx.getPresetManager('openai').getSelectedPresetName();
        const preset = ctx.getPresetManager('openai').getCompletionPresetByName(presetName);
        Object.assign(preset, { chat_completion_source: 'openrouter', openai_max_tokens: 1731 });
        const profile = { id: 'guide', name: 'QA tools', mode: 'cc', api: 'openrouter', model: 'anthropic/claude-sonnet-latest',
            openrouter: { providers: ['Saved'], allowFallbacks: false }, 'additional-parameters': JSON.stringify({ include_headers: 'X-Test: saved' }) };
        ctx.extensionSettings.connectionManager.profiles.push(profile);
        Object.assign(oai_settings, { chat_completion_source: 'openrouter', openrouter_providers: ['Live'], openrouter_allow_fallbacks: true,
            additional_parameters: { openrouter: { include_headers: 'X-Test: live' } } });
        const calls = [];
        const original = ChatCompletionService.sendRequest;
        ChatCompletionService.sendRequest = async payload => {
            calls.push([payload.chat_completion_source, payload.additional_parameters?.include_headers, payload.provider, payload.allow_fallbacks, payload.max_tokens, payload.max_completion_tokens]);
            return { choices: [{ message: { content: 'ok' } }] };
        };
        try {
            await requestCompletion({ profileName: profile.name, presetName, prompt: 'Check', includeChatHistory: false, includeIdentityContext: false });
            await requestMemoryCompletion(profile.id, [{ role: 'user', content: 'Check' }], 150, new AbortController().signal, true);
            Object.assign(profile, { api: 'openai', model: 'gpt-6-sol', 'additional-parameters': '' });
            await requestCompletion({ profileName: profile.name, presetName, prompt: 'Check', includeChatHistory: false, includeIdentityContext: false });
        } finally {
            ChatCompletionService.sendRequest = original;
        }
        return calls;
    });
    const saved = ['openrouter', 'X-Test: saved', ['Saved'], false];
    expect(calls).toEqual([[...saved, 1731, undefined], [...saved, 150, undefined], ['openai', undefined, undefined, undefined, undefined, 1731]]);
});

test('embedded Lorebooks keep filters and a restricted summary still marks the chapter boundary', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const { convertCharacterBook } = await import('/scripts/world-info.js');
        const { contextForScene } = await import('/scripts/chlolirium/memory-books/book.js');
        const { relevantSceneMemories } = await import('/scripts/chlolirium/memory/retrieval.js');
        const { user_avatar } = await import('/scripts/personas.js');
        const filter = [{ type: 'persona', name: user_avatar, state: 'excluded' }];
        const card = { entries: [{ id: 8, content: 'Hidden', enabled: true, extensions: { character_filter: filter } },
            { id: 9, content: 'Legacy', enabled: true, character_filter: { names: ['Other'] } }] };
        const imported = convertCharacterBook(card).entries;
        const owner = 'character:qa-card.png';
        const entry = (uid, chatId, characterFilter) => ({ uid, comment: chatId, content: 'Scene ' + uid, characterFilter,
            STMB_start: 0, STMB_end: 1, chloMemory: { owner, chatId, sourceDigest: 'sample' } });
        const book = { entries: { 0: entry(0, 'Earlier'), 1: entry(1, 'Current', filter), 2: entry(2, 'Future') } };
        const metadata = { chloRecall: { avatar: 'qa-card.png', file: 'Current.jsonl', automatic: 'meaning', links: [{ file: 'Earlier.jsonl' }] } };
        const change = { session: { owner, id: 'Current', metadata }, range: { start: 5 }, source: [{ text: 'Today' }] };
        const context = contextForScene(book, change, { limit: 5 });
        book.entries[0].characterFilter = filter;
        const searches = [];
        const original = window.fetch;
        window.fetch = (url, ...args) => {
            if (url !== '/api/recall/search') return original(url, ...args);
            searches.push(url);
            return Promise.resolve(Response.json({ results: [] }));
        };
        try {
            await relevantSceneMemories(change, 'City notes', book, new AbortController().signal);
        } finally {
            window.fetch = original;
        }
        return { titles: context.map(row => row.title), searches, restored: imported[8].characterFilter,
            legacy: imported[9].characterFilter, filter };
    });
    expect(result.titles).toEqual(['Earlier']);
    expect(result.searches).toEqual([]);
    expect(result.restored).toEqual(result.filter);
    expect(result.legacy).toEqual([{ type: 'character', name: 'Other', state: 'oneOf' }]);
});

test('a persona restriction protects both summary references and automatic flashbacks', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const { resolveAdditionalContext } = await import('/scripts/chlolirium/memory-books/references.js');
        const { flashbackCandidates } = await import('/scripts/chlolirium/memory/flashbacks.js');
        const { user_avatar } = await import('/scripts/personas.js');
        const name = 'City notes';
        const rules = state => [{ type: 'persona', name: user_avatar, state }];
        const data = { entries: {
            0: { uid: 0, content: 'Shared', characterFilter: [] },
            1: { uid: 1, content: 'Omitted', characterFilter: rules('excluded') },
            2: { uid: 2, content: 'Mine', characterFilter: rules('required') },
        } };
        const refs = Object.keys(data.entries).map(uid => ({ lorebookName: name, uid }));
        const summary = await resolveAdditionalContext(refs, name, data);
        const flashbacks = await flashbackCandidates(name, [], undefined, { data });
        return [summary.additionalContext.map(row => row.memory), summary.skipped, flashbacks.map(row => row.id), refs.length];
    });
    expect(result).toEqual([['Shared', 'Mine'], 1, ['0', '2'], 3]);
});

test.describe('iPhone lorebook filter editor', () => {
    test.use({
        viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
    });

    test('Glass lorebook menu scrolls on short phones and confirms deletion safely', async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 667 });
        const file = path.join(dataRoot, 'default-user/worlds/City notes.json');
        const before = await readFile(file, 'utf8');
        await page.evaluate(async () => (await import('/scripts/world-info.js')).openWorldInfoEditor('City notes'));
        await page.getByLabel('Sort and manage').tap();
        const menu = page.locator('.chlo-lore-tools-body');
        await expect(menu).toBeInViewport({ ratio: .99 });
        const remove = menu.getByRole('button', { name: 'Delete book' });
        await remove.scrollIntoViewIfNeeded();
        await expect(remove).toBeInViewport({ ratio: .99 });
        const accent = 'rgb(193, 169, 169)';
        await page.evaluate(color => document.documentElement.style.setProperty('--customThemeColor', color), accent);
        await expect(remove).toHaveCSS('color', accent);
        await remove.tap();
        const dialog = page.getByRole('dialog', { name: 'Delete lorebook?' });
        await expect(dialog).toContainText('City notes');
        const confirm = dialog.getByRole('button', { name: 'Delete lorebook' });
        await expect(confirm).toBeVisible();
        await expect(confirm).toHaveCSS('color', await dialog.evaluate(el => getComputedStyle(el).color));
        await expect(confirm).toHaveCSS('border-top-color', accent);
        await expect.poll(() => dialog.evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter)).toBe('none');
        await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(dialog).toHaveCount(0);
        await expect(page.locator('#WorldInfo')).toBeVisible();
        expect(await readFile(file, 'utf8')).toBe(before);
    });

    test('native filter chips cycle without persisting an abandoned draft', async ({ page }) => {
        const file = path.join(dataRoot, 'default-user/worlds/City notes.json');
        const before = await readFile(file, 'utf8');
        await page.evaluate(async () => (await import('/scripts/world-info.js')).openWorldInfoEditor('City notes'));
        const drawer = page.locator('#WorldInfo');
        await drawer.getByRole('button', { name: /Harbor district/ }).first().click();
        const editor = drawer.getByRole('region', { name: 'Edit entry' });
        await editor.getByRole('tab', { name: 'Activation' }).click();
        await editor.getByText('Advanced activation rules', { exact: true }).click();
        const select = editor.locator('select[name="characterFilter"]');
        const first = select.locator('option[data-type="character"]').first();
        const value = await first.getAttribute('value');
        await select.selectOption(value);
        const chip = editor.locator('.chlo-filter-modes button').first();
        await expect(chip).toContainText('One of');
        await chip.tap();
        await expect(chip).toContainText('Required');
        await chip.tap();
        await expect(chip).toContainText('Excluded');
        await chip.tap();
        await expect(chip).toContainText('One of');
        expect(await readFile(file, 'utf8')).toBe(before);
    });
});

test('old filter drafts wait for Save entry and keep alternative tags and persona rules', async ({ page }) => {
    const file = path.join(dataRoot, 'default-user/worlds/City notes.json');
    const before = await readFile(file, 'utf8');
    const book = JSON.parse(before);
    const entry = Object.values(book.entries).find(item => item.comment === 'Harbor district');
    entry.characterFilter = { names: ['Missing A', 'Missing B'], tags: ['east', 'west'], isExclude: false };
    const original = JSON.stringify(book);
    await writeFile(file, original);
    try {
        await page.locator('#rn-left-rail [data-rn-key="worldinfo"]').click();
        const drawer = page.locator('#WorldInfo');
        await drawer.getByRole('button', { name: 'City notes' }).click();
        await drawer.getByRole('button', { name: /Harbor district/ }).first().click();
        const editor = drawer.getByRole('region', { name: 'Edit entry' });
        await editor.getByRole('tab', { name: 'Activation' }).click();
        await editor.getByText('Advanced activation rules', { exact: true }).click();
        const select = editor.locator('select[name="characterFilter"]');
        await expect(select.locator('option:checked')).toHaveCount(4);
        await select.evaluate(el => {
            el.append(new Option('Test persona', 'test.png', true, true));
            el.lastElementChild.dataset.type = 'persona';
            el.dispatchEvent(new Event('change', { bubbles: true }));
        });
        const choice = editor.locator('.select2-selection__choice__display').filter({ hasText: 'Test persona' });
        await choice.click();
        await expect(editor.locator('.character_filter_required')).toHaveCount(1);
        expect(await readFile(file, 'utf8')).toBe(original);
        await editor.getByRole('button', { name: 'Save entry' }).click();
        await expect(editor).toBeHidden();
        const after = JSON.parse(await readFile(file, 'utf8'));
        const rules = after.entries[entry.uid].characterFilter;
        expect(rules.filter(row => row.oneOfGroup === 'tags')).toHaveLength(2);
        expect(rules).toContainEqual({ type: 'persona', name: 'test.png', state: 'required' });
        expect(after.entries[entry.uid].content).toEqual(entry.content);
    } finally {
        await writeFile(file, before);
    }
});

test('async prompt filters, provider routing and script commands work through existing extension APIs', async ({ page }) => {
    const result = await page.evaluate(async () => {
        const { getExtensionPrompt } = await import('/script.js');
        const { SlashCommandParser } = await import('/scripts/slash-commands/SlashCommandParser.js');
        const commands = SlashCommandParser.commands;
        const prompt = await getExtensionPrompt(1, 0, '\n', undefined, false, {
            show: { value: 'public', position: 1, filter: async () => true },
            hide: { value: 'private', position: 1, filter: async () => false },
        });
        const providers = commands['openrouter-providers'].callback;
        const old = providers({}, '');
        const updated = providers({}, '["A","B"]');
        providers({}, old);
        return { prompt, updated, registered: ['ask', 'inject', 'regex-preset', 'addswipe', 'trimstart', 'additional-parameters'].filter(name => !commands[name]) };
    });
    expect(result).toEqual({ prompt: 'public', updated: '["A","B"]', registered: [] });
});
