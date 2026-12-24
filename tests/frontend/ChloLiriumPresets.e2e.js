import { dismissTool, openTool, showMessageBar } from './frontent-test-utils.js';
import { test as base, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickPromptPreset } from '../../public/scripts/chlolirium/presets/model.js';
import { bananaMilkReasoning, bananaMilkOptions } from '../../public/scripts/chlolirium/presets/banana-milk.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const errors = new WeakMap();

// Several tests intentionally save or rename the same presets. A fresh browser
// context alone does not isolate those files, so each test also owns its server.
async function seedPresetProfile(dataRoot) {
    const user = path.join(dataRoot, 'default-user');
    await mkdir(path.join(user, 'OpenAI Settings'), { recursive: true });
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.main_api = 'openai';
    settings.firstRun = false;
    settings.extension_settings.SillyTavernMoonlitEchoesTheme = { enabled: true, customThemeColor: 'rgba(174, 149, 149, 1)', activePreset: 'QA', presets: { QA: { customThemeColor: 'rgba(174, 149, 149, 1)' } } };
    Object.assign(settings.oai_settings, { chat_completion_source: 'custom', custom_model: 'qa-model', custom_url: 'http://127.0.0.1:9', preset_settings_openai: 'Banana QA', temp_openai: 0.73, top_p_openai: 0.91, openai_max_context: 1000000, max_context_unlocked: true, openai_max_tokens: 11500, stream_openai: false });
    const preset = pickPromptPreset(JSON.parse(await readFile(path.join(root, 'default/content/presets/openai/Default.json'), 'utf8')));
    preset.prompts.push({ identifier: 'voice-qa', name: 'Narrative voice', role: 'system', content: 'QA narrative voice.', system_prompt: false, marker: false, injection_position: 0, injection_depth: 4, injection_order: 100, injection_trigger: [] });
    preset.prompt_order.find(entry => entry.character_id === 100001).order.unshift({ identifier: 'voice-qa', enabled: true });
    Object.assign(settings.oai_settings, { prompts: structuredClone(preset.prompts), prompt_order: structuredClone(preset.prompt_order) });
    preset.chat_completion_source = 'claude';
    preset.custom_url = 'https://do-not-contact.invalid';
    await writeFile(path.join(user, 'settings.json'), JSON.stringify(settings));
    await writeFile(path.join(user, 'OpenAI Settings/Banana QA.json'), JSON.stringify(preset));
    const other = structuredClone(preset);
    other.chlo_preset = { cover: `data:image/png;base64,${(await readFile(path.join(root, 'public/img/logo.png'))).toString('base64')}` };
    other.prompts.find(prompt => prompt.identifier === 'voice-qa').content = 'Sola QA voice.';
    await writeFile(path.join(user, 'OpenAI Settings/Sola QA.json'), JSON.stringify(other));
}

async function startPresetProfile(use) {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-left-presets-'));
    let server;
    try {
        await seedPresetProfile(dataRoot);
        const reservation = createServer();
        await new Promise((resolve, reject) => reservation.once('error', reject).listen(0, '127.0.0.1', resolve));
        const { port } = reservation.address();
        await new Promise(resolve => reservation.close(resolve));
        const url = `http://127.0.0.1:${port}`;
        server = spawn(process.execPath, ['server.js', '--dataRoot', dataRoot, '--port', String(port), '--browserLaunchEnabled', 'false', '--listen', 'false'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
        let log = '';
        const record = chunk => { log = (log + chunk).slice(-6000); };
        server.stdout.on('data', record);
        server.stderr.on('data', record);
        for (let i = 0; i < 400 && server.exitCode === null; i++) {
            let ready = false;
            try { ready = (await fetch(url + '/csrf-token')).ok; } catch { /* Starting server. */ }
            if (ready) { await use({ url, dataRoot }); return; }
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error('Preset test server did not start: ' + log);
    } finally {
        if (server && server.exitCode === null && server.signalCode === null) {
            const stopped = new Promise(resolve => server.once('exit', resolve));
            server.kill('SIGTERM');
            await stopped;
        }
        await rm(dataRoot, { recursive: true, force: true });
    }
}

const test = base.extend({
    presetProfile: [async ({}, use) => { await startPresetProfile(use); }, { timeout: 60000 }],
});
test.use({ video: 'off', viewport: { width: 1440, height: 1000 } });

test.beforeEach(async ({ page, presetProfile }) => {
    errors.set(page, []);
    page.on('pageerror', error => errors.get(page).push(error.message));
    await page.goto(presetProfile.url);
    await page.waitForFunction(() => !document.getElementById('preloader'));
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.evaluate(() => document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click()));
    await showMessageBar(page);
    await page.locator('[data-rn-key="aiconfig"]').click();
    await expect(page.locator('#left-nav-panel')).toHaveClass(/openDrawer/);
});

test.afterEach(async ({ page }) => {
    expect(errors.get(page), 'Unexpected page errors').toEqual([]);
});

const shared = async page => page.evaluate(async () => {
    const { oai_settings: s } = await import('/scripts/openai.js');
    return { temperature: s.temp_openai, topP: s.top_p_openai, context: s.openai_max_context, reply: s.openai_max_tokens, stream: s.stream_openai, source: s.chat_completion_source, model: s.custom_model, endpoint: s.custom_url };
});

const openParameterGroup = async (page, section) => {
    await page.locator('#openai-tab-content-parameters').locator(`[data-parameter-section="${section}"]`).click();
};

const openPromptTools = async page => {
    const button = page.getByRole('button', { name: 'Prompt tools', exact: true });
    if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
};

const openPresetTools = async page => {
    const button = page.getByRole('button', { name: 'Preset tools', exact: true });
    if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
};

const dragHandle = async (page, handle, point) => {
    const start = await handle.boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    // jQuery UI deliberately waits before initiating a drag.
    // eslint-disable-next-line playwright/no-wait-for-timeout
    await page.waitForTimeout(150);
    await page.mouse.move(point.x, point.y, { steps: 18 });
    await page.mouse.up();
};

test('Lavender Milk opens every configurable divider and saves its live block choices', async ({ page, presetProfile }) => {
    test.setTimeout(60_000);
    const { claude, gemini } = bananaMilkReasoning;
    const reasoning = 'section-bm-reasoning';
    const enchantments = 'section-bm-other-enhancements';
    const groups = [
        { id: 'instructions', label: 'Core Instructions' },
        { id: 'sfw', label: 'SFW' },
        { id: enchantments, label: 'Other Enchantments' },
        { id: 'agency', label: 'Character Agency' },
        { id: reasoning, label: 'Reasoning' },
        { id: 'context', label: 'Context & structure' },
    ];
    const fixture = [
        [claude[0], '🩹 Claude patch', true, enchantments],
        [claude[1], 'Claude prompt', true, reasoning],
        ...gemini.map((id, i) => [id, 'Gemini prompt ' + i, false, i === 0 ? reasoning : enchantments]),
        ...bananaMilkOptions.map(({ id, label }, i) => [
            id, (i === 4 ? '・🦷 ' : '') + label + (i >= 3 ? ' (Claude)' : ''), i % 2 === 0, [reasoning, enchantments, enchantments, reasoning, 'agency'][i],
        ]),
        ['teeth-alt', '・🦷 Teeth: Consequences - alt', false, 'agency'],
        ['prose', '・✍️ Prose Habits', true, enchantments],
        ['base', '・🕰️ Vocation and Memory', false, 'agency'],
        ['alt', '・🕰️ Vocation and Memory - alt', true, 'agency'],
        ['sfw-character', '・🪞 Character Realism', true, 'sfw'],
        ['core', 'Core block', true, 'instructions'],
        ['protected', 'Context wrapper', true, 'context'],
    ];
    const preset = {
        prompts: fixture.map(([identifier, name]) => ({ identifier, name, content: 'Fixture prompt.', role: 'system' })),
        prompt_order: [{ character_id: 100001, order: fixture.map(([identifier, , enabled]) => ({ identifier, enabled })) }],
        chlo_preset: { editor_layout: {
            groups, group_order: groups.map(group => group.id),
            assignments: Object.fromEntries(fixture.map(([id, , , group]) => [id, group])),
        } },
    };
    const name = 'Lavender Milk';
    await page.locator('#openai_preset_import_file').setInputFiles({ name: name + '.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(preset)) });
    await expect(page.locator('.chlo-preset-card.selected')).toContainText(name);
    const activeBlocks = () => page.evaluate(async ids => {
        const { promptManager } = await import('/scripts/openai.js');
        return promptManager.getPromptsForCharacter(promptManager.activeCharacter, true)
            .map(prompt => prompt.identifier).filter(id => ids.includes(id));
    }, fixture.map(([id]) => id));
    const wand = page.locator('#extensionsMenuButton');
    const open = async () => {
        await wand.click();
        await page.locator('#extensionsMenu').getByRole('button', { name: 'Preset Control', exact: true }).click();
    };
    await open();
    const widget = page.getByRole('region', { name: 'Preset Controls' });
    await expect(widget).toContainText(name);
    await expect(widget.locator('img.chlo-lavender-mark')).toHaveJSProperty('complete', true);
    expect(await widget.locator('img.chlo-lavender-mark').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
    const select = title => widget.getByRole('button', { name: title, exact: true }).click();
    const back = () => select('All sections');
    await expect(widget.getByRole('navigation', { name: 'Preset sections' }).getByRole('button')).toHaveText(groups.slice(0, -1).map(group => group.label));
    await select('SFW');
    await expect(widget.getByRole('checkbox')).toHaveCount(1);
    const realism = widget.getByRole('checkbox', { name: '🪞 Character Realism' });
    await expect(realism).toBeChecked();
    await expect(realism).toHaveCSS('border-radius', '4px');
    await expect(realism).toHaveCSS('border-top-width', '1px');
    const save = widget.getByRole('button', { name: 'Save preset', exact: true });
    const accentFill = (accent, percent = 30) => page.evaluate(({ accent, percent }) => {
        const sample = document.createElement('span');
        sample.hidden = true;
        sample.style.backgroundColor = `color-mix(in srgb, ${accent} ${percent}%, transparent)`;
        document.body.append(sample);
        const color = getComputedStyle(sample).backgroundColor;
        sample.remove();
        return color;
    }, { accent, percent });
    await expect(save).toHaveCSS('background-color', await accentFill('rgb(174, 149, 149)'));

    const theme = await page.evaluate(async () => {
        const { getThemeObject } = await import('/scripts/power-user.js');
        const snapshot = getThemeObject('QA widget theme');
        return {
            ...snapshot,
            blur_tint_color: 'rgba(24, 35, 47, 0.8)',
            main_text_color: 'rgb(234, 239, 246)',
            border_color: 'rgb(67, 87, 109)',
            chlo_appearance: {
                ...snapshot.chlo_appearance,
                customThemeColor: 'rgb(39, 78, 110)',
                customBgColor1: 'rgba(132, 169, 208, 0.15)',
                customBgColor2: 'rgba(132, 169, 208, 0.08)',
                'Drawer-iconColor': 'rgb(152, 187, 219)',
                customScrollbarColor: 'rgb(95, 122, 158)',
            },
        };
    });
    await wand.click();
    await page.locator('#extensionsMenu').getByRole('button', { name: 'Chat Appearance', exact: true }).click();
    const appearance = page.locator('#user-settings-block');
    await appearance.getByRole('button', { name: 'Theme & Colors', exact: true }).click();
    await page.locator('#ui_preset_import_file').setInputFiles({
        name: theme.name + '.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(theme)),
    });
    const themePicker = appearance.getByRole('combobox', { name: 'Theme preset', exact: true });
    await expect(themePicker.locator('option').filter({ hasText: theme.name })).toHaveCount(1);
    await themePicker.selectOption({ label: theme.name });
    await expect(widget).toBeVisible();
    await expect(widget).toHaveCSS('background-color', 'rgba(24, 35, 47, 0.8)');
    await expect(widget).toHaveCSS('color', 'rgb(234, 239, 246)');
    await expect(widget).toHaveCSS('border-top-color', 'rgb(67, 87, 109)');
    await expect(widget.locator('[data-part="settings"]')).toHaveCSS('scrollbar-color', 'rgb(95, 122, 158) rgba(0, 0, 0, 0)');
    await expect(widget.locator('.chlo-preset-option-list')).toHaveCSS('background-color', 'rgba(132, 169, 208, 0.08)');
    await expect(widget.locator('[data-action="overview"] i')).toHaveCSS('color', 'rgb(152, 187, 219)');
    await expect(widget.getByRole('button', { name: 'Clear all', exact: true })).toHaveCSS('background-color', 'rgba(132, 169, 208, 0.15)');
    const saveFill = await accentFill('rgb(39, 78, 110)');
    await expect(save).toHaveCSS('background-color', saveFill);
    await expect(save).toHaveCSS('color', 'rgb(234, 239, 246)');
    await expect(save).toHaveCSS('font-weight', '400');
    await expect(realism).toHaveCSS('background-color', 'rgb(39, 78, 110)');
    await appearance.getByRole('button', { name: 'Close chat appearance' }).click();
    await back();
    await expect(widget.getByRole('button', { name: 'SFW', exact: true })).toHaveCSS(
        'background-color',
        await accentFill('rgb(39, 78, 110)', 16),
    );
    await select('Other Enchantments');
    await widget.getByRole('checkbox', { name: 'Demons of Delusion (Gemini)' }).check();
    await back();
    await select('Reasoning');
    const chooseClaude = widget.getByRole('button', { name: 'Claude Reasoning' });
    const chooseGemini = widget.getByRole('button', { name: 'Gemini Reasoning' });
    const limit = widget.getByRole('checkbox', { name: 'Reasoning Limit (Gemini 4 HNC)' });
    const judge = widget.getByRole('checkbox', { name: 'Judge: Resistance Roll' });
    await expect(chooseClaude).toHaveAttribute('aria-pressed', 'true');
    await judge.check();
    await chooseGemini.click();
    await expect(chooseGemini).toHaveAttribute('aria-pressed', 'true');
    await expect(limit).toBeChecked();
    expect(await activeBlocks()).toEqual([...gemini, ...bananaMilkOptions.map(option => option.id), 'prose', 'alt', 'sfw-character', 'core', 'protected']);
    await chooseClaude.click();
    await limit.uncheck();
    await expect(chooseClaude).toHaveAttribute('aria-pressed', 'true');
    const beforeClear = await activeBlocks();
    await select('Clear all');
    expect(await activeBlocks()).toEqual(['protected']);
    const overview = widget.locator('#chlo-preset-overview');
    await select('Overview');
    await expect(overview).toContainText('No modules enabled.');
    await expect(overview.locator('li')).toHaveText(groups.slice(0, -1).map(group => group.label));
    await select('Back to settings');
    await select('Undo');
    expect(await activeBlocks()).toEqual(beforeClear);

    await page.locator('#send_textarea').fill('A draft while the widget is open.');
    await expect(widget).toBeVisible();
    const grip = widget.getByRole('button', { name: 'Move Preset Controls' });
    const original = await widget.boundingBox();
    const handle = await grip.boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(handle.x + 450, handle.y + 130, { steps: 6 });
    await page.mouse.up();
    const moved = await widget.boundingBox();
    expect(moved.x).toBeGreaterThan(original.x);
    await grip.press('ArrowDown');
    await expect.poll(async () => (await widget.boundingBox()).y).toBeGreaterThan(moved.y);
    await grip.press('Escape');
    await expect(widget).toBeHidden();
    await expect(wand).toBeFocused();
    await open();
    await expect(chooseClaude).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#send_textarea')).toHaveValue('A draft while the widget is open.');

    await select('Overview');
    await expect(overview).toBeVisible();
    await expect(overview.locator('input, button, a')).toHaveCount(0);
    await expect(save).toBeHidden();
    await expect(overview.locator('dt')).toHaveText(groups.slice(0, -1).map(group => group.label));
    await expect(overview.locator('dd')).toHaveText([
        'Core block', '🪞 Character Realism', '🩹 Claude patch', 'Demons of Delusion (Gemini)', 'Demons of Delusion (Claude)',
        '✍️ Prose Habits', '🦷 Teeth: Consequences', '🕰️ Vocation and Memory - alt', 'Claude prompt', 'Judge: Resistance Roll',
    ]);
    await expect(overview.locator('[data-part="count"]')).toHaveText('10');
    const groupsInView = overview.locator('dl > div');
    const [coreCard, styleCard, enchantmentsGroup] = await groupsInView.evaluateAll(rows =>
        rows.map(row => row.getBoundingClientRect().toJSON()));
    expect(coreCard.y).toBe(styleCard.y);
    expect(coreCard.right).toBeLessThan(styleCard.left);
    expect(enchantmentsGroup.width).toBeGreaterThan(coreCard.width + styleCard.width);
    expect(await activeBlocks()).toEqual(beforeClear);

    await page.locator('[data-rn-key="aiconfig"]').click();
    await page.locator('#openai-tab-btn-prompts').click();
    const judgeRow = page.locator(`[data-pm-identifier="${bananaMilkOptions[3].id}"]`);
    await expect(judgeRow).toContainText('Judge: Resistance Roll');
    await expect(judgeRow).not.toContainText('(Claude)');
    await judgeRow.locator('.prompt-manager-toggle-action').click();
    await expect(overview).not.toContainText('Judge: Resistance Roll');
    await expect(overview.locator('[data-part="count"]')).toHaveText('9');
    const teeth = page.locator(`[data-pm-identifier="${bananaMilkOptions[4].id}"] .prompt-manager-toggle-action`);
    await teeth.click();
    await expect(overview).not.toContainText('Teeth: Consequences');
    await expect(overview).toContainText('✍️ Prose Habits');
    await teeth.click();
    await expect(overview).toContainText('🦷 Teeth: Consequences');
    await select('Back to settings');
    await expect(judge).not.toBeChecked();
    await page.setViewportSize({ width: 390, height: 844 });
    const phone = await widget.boundingBox();
    expect(phone.x + phone.width).toBeLessThanOrEqual(390);
    expect(phone.y + phone.height).toBeLessThanOrEqual(844);
    await expect(save).toHaveCSS('background-color', saveFill);
    await chooseGemini.click();
    await expect(chooseGemini).toHaveAttribute('aria-pressed', 'true');
    await expect(judge).not.toBeChecked();
    await expect(limit).not.toBeChecked();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await select('Overview');
    await expect(widget.locator('.chlo-preset-carton')).toHaveCSS('animation-name', 'none');
    await expect(overview.locator('dd').filter({ hasText: 'Gemini prompt' })).toHaveCount(gemini.length);
    await expect(overview).not.toContainText('Claude patch');
    for (const viewport of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
        await page.setViewportSize(viewport);
        await expect(widget.getByRole('button', { name: 'Back to settings' })).toBeInViewport({ ratio: 1 });
        expect(await overview.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    }
    await overview.press('End');
    await expect(overview.locator('dd').last()).toBeInViewport({ ratio: 1 });
    await overview.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(chooseGemini).toHaveAttribute('aria-pressed', 'true');
    await back();
    await select('Other Enchantments');
    const demons = widget.getByRole('checkbox', { name: 'Demons of Delusion (Gemini)' });
    await expect(demons).toBeChecked();
    await select('Save preset');
    await expect(widget.getByText('Preset saved.', { exact: true })).toBeVisible();
    const saved = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user', 'OpenAI Settings', name + '.json'), 'utf8'));
    const order = saved.prompt_order.find(row => row.character_id === 100001).order;
    expect(order.filter(block => fixture.some(([id]) => id === block.identifier) && block.enabled).map(block => block.identifier)).toEqual(await activeBlocks());
});

test('configuration keeps the native drawer width and a single vertical library', async ({ page }) => {
    await expect(page.locator('#openai-tab-content-presets')).toHaveClass(/active/);
    const drawer = page.locator('#left-nav-panel');
    await expect(drawer).not.toContainText(/!--|-->/, { useInnerText: true });
    for (const width of [1440, 1920]) {
        await page.setViewportSize({ width, height: 1080 });
        const geometry = await drawer.evaluate(node => {
            const styled = node.getBoundingClientRect().toJSON();
            node.classList.remove('chlo-preset-panel');
            const native = node.getBoundingClientRect().toJSON();
            node.classList.add('chlo-preset-panel');
            return { styled, native };
        });
        expect(geometry.styled.x).toBe(geometry.native.x);
        expect(geometry.styled.y).toBe(geometry.native.y);
        expect(geometry.styled.width).toBe(geometry.native.width);
        expect(geometry.styled.width).toBeLessThan(width / 2);
        await expect(page.locator('#sheld')).toBeVisible();
        const rows = await page.locator('.chlo-preset-card').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().toJSON()));
        for (let i = 1; i < rows.length; i++) {
            expect(rows[i].x).toBe(rows[0].x);
            expect(rows[i].y).toBeGreaterThanOrEqual(rows[i - 1].bottom);
        }
    }
    const before = await shared(page);
    const sola = page.locator('.chlo-preset-card').filter({ hasText: 'Sola QA' });
    const title = sola.locator('.chlo-preset-open');
    const cover = await sola.locator('.chlo-preset-cover').elementHandle();
    await title.click();
    await expect(title).toHaveAttribute('aria-pressed', 'true');
    await expect(sola.locator('.chlo-preset-active')).toHaveText('Active');
    await expect(sola.getByRole('button', { name: 'Use', exact: true })).toHaveCount(0);
    await expect(sola.getByRole('heading', { name: 'Sola QA' })).toHaveCount(0);
    expect(await shared(page)).toEqual(before);
    const banana = page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' });
    await banana.locator('.chlo-preset-open').press('Enter');
    await expect(banana.locator('.chlo-preset-open')).toHaveAttribute('aria-pressed', 'true');
    await expect(title).toHaveAttribute('aria-pressed', 'false');
    await expect(banana.locator('.chlo-preset-open')).toBeFocused();
    expect(await cover.evaluate(node => node.isConnected)).toBe(true);
    await expect(drawer.locator('.chlo-preset-active')).toHaveCount(1);
    await page.getByRole('searchbox', { name: 'Search presets' }).fill('Sola');
    await expect(page.locator('.chlo-preset-card:visible')).toHaveCount(1);
    await page.getByRole('searchbox', { name: 'Search presets' }).clear();
    await expect(drawer.locator('.chlo-column-divider')).toHaveCount(0);
    await page.screenshot({ path: path.join(root, '../chlo-native-preset-collection.png') });
    await page.getByRole('button', { name: 'Close configuration' }).click();
    await expect(drawer).not.toHaveClass(/openDrawer/);
    await expect(page.locator('#sheld')).toBeVisible();
    await page.locator('[data-rn-key="aiconfig"]').click();
    await expect(page.locator('#openai-tab-content-presets')).toHaveClass(/active/);
});

test('all tabs share a compact header with their main content immediately below', async ({ page }) => {
    const panel = page.locator('#left-nav-panel');
    const header = panel.locator('#chlo-config-header');
    const libraryTools = panel.locator('#chlo-preset-library-tools');
    for (const width of [1920, 320]) {
        await page.setViewportSize({ width, height: 844 });
        const sizes = [];
        for (const [tab, content] of [
            ['presets', '.chlo-preset-card'],
            ['parameters', '.chlo-parameter-overview .chlo-parameter-card'],
            ['prompts', '#completion_prompt_manager_list [data-pm-identifier]'],
        ]) {
            await page.locator(`#openai-tab-btn-${tab}`).click();
            await expect(panel).toHaveAttribute('data-preset-view', tab);
            await expect(header.locator('.openai-tab-button.active')).toHaveAttribute('id', `openai-tab-btn-${tab}`);
            const size = await header.boundingBox();
            sizes.push(size.height);
            const contentBox = await panel.locator(content).first().boundingBox();
            expect(contentBox.y - (size.y + size.height)).toBeLessThan(135);
            expect(contentBox.x + contentBox.width).toBeLessThanOrEqual(size.x + size.width + 1);
            expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        }
        expect(sizes).toEqual([sizes[0], sizes[0], sizes[0]]);
        await page.locator('#openai-tab-btn-presets').click();
        const buttons = await panel.locator('.chlo-preset-card.selected .chlo-preset-card-buttons button')
            .evaluateAll(items => items.map(item => ({ label: item.textContent.trim(), y: item.getBoundingClientRect().y })));
        expect(buttons.map(item => item.label)).toEqual(['Edit', 'Delete']);
        expect(new Set(buttons.map(item => item.y)).size).toBe(1);
    }
    await expect(libraryTools).toBeHidden();
    const button = page.getByRole('button', { name: 'Preset tools', exact: true });
    await button.press('Enter');
    await expect(libraryTools).toBeVisible();
    await button.press('Escape');
    await expect(libraryTools).toBeHidden();
    await expect(button).toBeFocused();
});

test('prompt-only card and dropdown selections keep unspecified parameters and the active connection', async ({ page }) => {
    const before = await shared(page);
    await page.locator('.chlo-preset-card').filter({ hasText: 'Sola QA' }).locator('.chlo-preset-edit').click();
    await expect(page.locator('#openai-tab-content-prompts')).toHaveClass(/active/);
    expect(await shared(page)).toEqual(before);
    await page.evaluate(async () => {
        const { openai_setting_names, getPresetApplicationPromise } = await import('/scripts/openai.js');
        $('#settings_preset_openai').val(openai_setting_names['Banana QA']).trigger('change');
        await getPresetApplicationPromise();
    });
    expect(await shared(page)).toEqual(before);
});

test('generation inputs keep provider values and counters independent after controls are replaced', async ({ page }) => {
    for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const result = await page.evaluate(async phone => {
            const app = await import('/script.js');
            const { kai_settings } = await import('/scripts/kai-settings.js');
            const { nai_settings } = await import('/scripts/nai-settings.js');
            const { textgenerationwebui_settings: settings, textgen_types } = await import('/scripts/textgen-settings.js');
            const set = (id, value) => {
                const input = document.getElementById(id);
                if (typeof value === 'boolean') input.checked = value;
                else input.value = value;
                input.dispatchEvent(new Event('input', { bubbles: true }));
            };

            set('amount_gen', phone ? 320 : 256);
            $('#max_context').val(phone ? 3072 : 2048).trigger('input');
            set('temp', phone ? 1.15 : 0.85);
            set('grammar', 'root ::= "test"');
            $('#temp_novel').val(phone ? 1.5 : 1.4).trigger('input');
            set('nai_banned_tokens', 'example');
            const slider = document.getElementById('temp_textgenerationwebui');
            slider.replaceWith(slider.cloneNode(true));
            set('temp_textgenerationwebui', phone ? 1.2 : 0.8);
            set('dynatemp_textgenerationwebui', !phone);
            set('negative_prompt_textgenerationwebui', 'test text');
            settings.type = textgen_types.VLLM;
            set('top_k_textgenerationwebui', 0);
            const topK = [settings.top_k, $('#top_k_textgenerationwebui').val(), $('#top_k_counter_textgenerationwebui').val()];
            const unrelated = document.createElement('input');
            unrelated.id = 'unlisted_textgenerationwebui';
            document.body.append(unrelated);
            set(unrelated.id, 123);
            unrelated.remove();
            return {
                length: [app.amount_gen, $('#amount_gen_counter').val(), app.max_context, $('#max_context_counter').val()],
                kobold: [kai_settings.temp, $('#temp_counter').val(), kai_settings.grammar],
                novel: [nai_settings.temperature, $('#temp_counter_novel').val(), nai_settings.banned_tokens],
                text: [settings.temp, $('#temp_counter_textgenerationwebui').val(), settings.dynatemp, settings.negative_prompt],
                topK, unknown: Object.hasOwn(settings, 'unlisted') || Object.hasOwn(settings, 'undefined'),
            };
        }, width === 390);
        const phone = width === 390;
        expect(result).toEqual({
            length: phone ? [320, '320', 3072, '3072'] : [256, '256', 2048, '2048'],
            kobold: [phone ? 1.15 : 0.85, phone ? '1.15' : '0.85', 'root ::= "test"'],
            novel: [phone ? 1.5 : 1.4, phone ? '1.50' : '1.40', 'example'],
            text: [phone ? 1.2 : 0.8, phone ? '1.2' : '0.8', !phone, 'test text'],
            topK: [-1, '-1', '-1'], unknown: false,
        });
    }
});

test('parameter groups reuse native inputs and preserve exact values across tabs', async ({ page }) => {
    const input = await page.locator('#temp_openai').elementHandle();
    const parameters = page.locator('#openai-tab-content-parameters');
    const overview = parameters.getByRole('group', { name: 'Parameter groups' });
    await page.locator('#openai-tab-btn-parameters').click();
    await expect(overview.getByRole('button')).toHaveCount(6);
    await expect(parameters.locator('#temp_openai')).toBeHidden();

    await openParameterGroup(page, 'reply');
    await expect(parameters.getByRole('heading', { name: 'Reply & Context' })).toBeFocused();
    await expect(parameters.locator('#openai_max_context')).toBeVisible();
    await expect(parameters.locator('#openai_max_tokens')).toBeVisible();
    const streamingHelp = parameters.locator('.range-block:has(#stream_toggle) > .toggle-description');
    await expect(streamingHelp).toBeHidden();
    await parameters.getByRole('button', { name: 'Show help' }).click();
    await expect(streamingHelp).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overview.getByRole('button', { name: /^Reply & Context/ })).toBeFocused();

    await openParameterGroup(page, 'sampling');
    await expect(parameters.locator('#openai_max_context')).toBeHidden();
    await parameters.locator('#temp_counter_openai').fill('0.82');
    await parameters.locator('#temp_counter_openai').press('Tab');
    expect((await shared(page)).temperature).toBe(0.82);
    await page.locator('#openai-tab-btn-presets').click();
    await page.locator('#openai-tab-btn-parameters').click();
    await expect(overview).toBeVisible();
    await openParameterGroup(page, 'sampling');
    expect(await page.locator('#temp_openai').evaluate((node, original) => node === original, input)).toBe(true);
    await expect(parameters.locator('#temp_counter_openai')).toHaveValue('0.82');
});

test('parameter groups retain native model availability and keep provider warnings visible', async ({ page }) => {
    await page.route('**/api/backends/chat-completions/status', route => route.fulfill({ json: { data: [] } }));
    await page.locator('#openai-tab-btn-parameters').click();
    const parameters = page.locator('#openai-tab-content-parameters');
    await openParameterGroup(page, 'tools');
    await expect(parameters.locator('#openai_enable_web_search')).toBeHidden();
    await page.evaluate(() => $('#chat_completion_source').val('openrouter').trigger('change'));
    await expect(parameters.locator('#openai_enable_web_search')).toBeVisible();
    await expect(parameters.locator('[data-i18n="openrouter_web_search_fee"]')).toBeVisible();
    await parameters.getByRole('button', { name: 'All parameters' }).click();
    await openParameterGroup(page, 'reply');
    await expect(parameters.locator('#openrouter_max_prompt_cost')).toBeVisible();
    await parameters.getByRole('button', { name: 'All parameters' }).click();
    await openParameterGroup(page, 'reasoning');
    await expect(parameters.locator('#openai_reasoning_effort')).toBeVisible();
    await expect(parameters.locator('#tool_reasoning_mode')).toBeVisible();
    await page.evaluate(() => $('#chat_completion_source').val('cohere').trigger('change'));
    await expect(parameters.getByText('No controls in this section for the selected provider.')).toBeVisible();
    await page.evaluate(() => $('#chat_completion_source').val('custom').trigger('change'));
    await expect(parameters.locator('#openai_reasoning_effort')).toBeVisible();
    await expect(parameters.getByText('No controls in this section for the selected provider.')).toBeHidden();
});

test('native prompt edit form stays within the drawer and saves roles, content and depth normally', async ({ page, presetProfile }) => {
    await page.locator('.chlo-preset-card').filter({ hasText: 'Sola QA' }).locator('.chlo-preset-edit').click();
    const block = page.locator('[data-pm-identifier="voice-qa"]');
    await block.locator('.prompt-manager-edit-action').click();
    const popup = page.locator('#left-nav-panel #completion_prompt_manager_popup');
    await expect(popup).toBeVisible();
    const promptField = popup.locator('#completion_prompt_manager_popup_entry_form_prompt');
    const hint = popup.locator('[external_piece_text]');
    await promptField.evaluate(el => { el.disabled = true; });
    await expect.poll(() => hint.evaluate(el => getComputedStyle(el, '::after').content)).toContain(await hint.getAttribute('external_piece_text'));
    await promptField.evaluate(el => { el.disabled = false; });
    await expect.poll(() => hint.evaluate(el => getComputedStyle(el, '::after').content)).toBe('none');
    await expect(page.locator('#completion_prompt_manager')).toBeHidden();
    await expect(page.locator('#chlo-preset-editor-header')).toBeHidden();
    const panel = await page.locator('#left-nav-panel').boundingBox();
    const editor = await popup.boundingBox();
    expect(editor.x).toBeGreaterThanOrEqual(panel.x);
    expect(editor.x + editor.width).toBeLessThanOrEqual(panel.x + panel.width + 1);
    const field = await page.locator('#completion_prompt_manager_popup_entry_form_prompt').boundingBox();
    expect(field.width).toBeGreaterThanOrEqual(Math.min(700, editor.width - 80));
    await page.locator('#completion_prompt_manager_popup_entry_form_prompt').fill('Native editor instructions.');
    await page.screenshot({ path: path.join(root, '../chlo-native-preset-editor.png') });
    await page.locator('.chlo-inline-prompt-options > summary').click();
    await page.locator('#completion_prompt_manager_popup_entry_form_role').selectOption('assistant');
    await page.locator('#completion_prompt_manager_popup_entry_form_injection_position').selectOption('1');
    await page.locator('#completion_prompt_manager_popup_entry_form_injection_depth').fill('7');
    await page.locator('#completion_prompt_manager_popup_entry_form_save').click();
    await expect(popup).toBeVisible();
    const prompt = await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.prompts.find(prompt => prompt.identifier === 'voice-qa'));
    expect(prompt).toMatchObject({ role: 'assistant', content: 'Native editor instructions.', injection_position: 1, injection_depth: 7 });
    await page.locator('#completion_prompt_manager_popup_entry_form_close').click();
    await openPromptTools(page);
    const response = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await response;
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Sola QA.json'), 'utf8'));
    expect(stored.prompts.find(prompt => prompt.identifier === 'voice-qa')).toMatchObject({ content: 'Native editor instructions.' });
    expect(stored.temperature).toBe((await shared(page)).temperature);
});

test('disabling the existing tab layout restores the original native editor and controls', async ({ page }) => {
    const input = await page.locator('#temp_openai').elementHandle();
    const editor = page.locator('#completion_prompt_manager_popup_entry_form_prompt');
    const originalEditor = await editor.elementHandle();
    await page.evaluate(() => window.ChatCompletionTabs.openAITabManager.setEnabled(false));
    await expect(page.locator('.openai-tab-buttons')).toBeHidden();
    await expect(page.locator('#chlo-preset-collection')).toBeHidden();
    await expect(page.locator('#completion_prompt_manager_popup')).toHaveCount(1);
    await expect(page.locator('#completion_prompt_manager_list')).toHaveAttribute('data-editor-view', 'order');
    expect(await page.locator('#completion_prompt_manager_list').evaluate(node => $(node).sortable('option', 'disabled'))).toBe(false);
    expect(await page.locator('#temp_openai').evaluate((node, original) => node === original, input)).toBe(true);
    await page.locator('[data-pm-identifier="voice-qa"] .prompt-manager-edit-action').click();
    await expect(page.locator('#completion_prompt_manager_popup:popover-open')).toBeVisible();
    await editor.fill('Written in classic layout.');
    await page.locator('#completion_prompt_manager_popup_entry_form_name').press('Enter');
    await page.evaluate(() => window.ChatCompletionTabs.openAITabManager.setEnabled(true));
    await page.locator('#openai-tab-btn-prompts').click();
    await page.locator('[data-pm-identifier="voice-qa"] .prompt-manager-edit-action').click();
    await expect(editor).toHaveValue('Written in classic layout.');
    expect(await editor.evaluate((node, original) => node === original, originalEditor)).toBe(true);
    await expect(page.locator('#left-nav-panel #completion_prompt_manager_popup')).toHaveCount(1);
    await expect(page.locator('#completion_prompt_manager_list')).toHaveAttribute('data-editor-view', 'grouped');
});

for (const width of [1440, 390]) {
    test(`prompt Save and Close retain middle/end list positions at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        await page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' }).locator('.chlo-preset-edit').click();
        await page.evaluate(async () => {
            const { promptManager, oai_settings } = await import('/scripts/openai.js');
            const extra = Array.from({ length: 120 }, (_, i) => ({ identifier: `scroll-qa-${i}`, name: `Scroll block ${i + 1}`, content: `Neutral instructions for block ${i + 1}.`, role: 'system', system_prompt: false, marker: false, injection_position: 0, injection_depth: 4, injection_order: 100, injection_trigger: [] }));
            oai_settings.prompts = oai_settings.prompts.filter(prompt => !prompt.identifier.startsWith('scroll-qa-')).concat(extra);
            const order = promptManager.getPromptOrderForCharacter(promptManager.activeCharacter);
            order.splice(0, order.length, ...order.filter(entry => !entry.identifier.startsWith('scroll-qa-')), ...extra.map(prompt => ({ identifier: prompt.identifier, enabled: true })));
            promptManager.render(false);
        });
        await expect(page.locator('[data-pm-identifier="scroll-qa-119"]')).toHaveCount(1);
        const position = () => page.locator('#left-nav-panel > .scrollableInner').evaluate(node => node.scrollTop);
        const popup = page.locator('#completion_prompt_manager_popup');
        for (const index of [55, 119]) {
            const row = page.locator(`[data-pm-identifier="scroll-qa-${index}"]`);
            // Pointer actions retry if a pending native token refresh replaces the row.
            await row.hover();
            const before = await position();
            const metrics = await page.locator('#completion_prompt_manager').evaluate(node => ({ classes: node.className, height: node.clientHeight, content: node.scrollHeight, overflow: getComputedStyle(node).overflowY, pageHeight: getComputedStyle(node.closest('.openai-tab-content')).height }));
            expect(before, JSON.stringify(metrics)).toBeGreaterThan(1000);
            await row.locator('.prompt-manager-edit-action').click();
            await expect(popup).toBeVisible();
            await expect.poll(position).toBe(0);
            await page.locator('#completion_prompt_manager_popup_entry_form_name').fill(`Scroll block ${index + 1} saved`);
            await page.locator('#completion_prompt_manager_popup_entry_form_prompt').fill(`Edited block ${index + 1}.`);
            await page.locator('#completion_prompt_manager_popup_entry_form_save').click();
            await expect(popup).toBeVisible();
            await page.locator('#completion_prompt_manager_popup_entry_form_close').click();
            await expect(popup).toBeHidden();
            await expect(row.locator('.completion_prompt_manager_prompt_name')).toContainText('saved');
            await expect.poll(position).toBeCloseTo(before, 0);
            expect(await page.evaluate(async id => (await import('/scripts/openai.js')).promptManager.getPromptById(id).content, `scroll-qa-${index}`)).toBe(`Edited block ${index + 1}.`);
            const savedPosition = await position();
            await row.locator('.prompt-manager-edit-action').click();
            await page.locator('#completion_prompt_manager_popup_entry_form_prompt').fill('Discard this unsaved edit.');
            await page.locator('#completion_prompt_manager_popup_entry_form_close').click();
            await page.locator('dialog[open] .popup-button-ok').click();
            await expect(popup).toBeHidden();
            await expect.poll(position).toBeCloseTo(savedPosition, 0);
            expect(await page.evaluate(async id => (await import('/scripts/openai.js')).promptManager.getPromptById(id).content, `scroll-qa-${index}`)).toBe(`Edited block ${index + 1}.`);
        }
    });
}

test('collection, parameters and native prompt form fit a 390px phone viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const view of ['presets', 'parameters', 'prompts']) {
        await page.locator(`#openai-tab-btn-${view}`).click();
        await expect(page.locator(`#openai-tab-content-${view}`)).toHaveClass(/active/);
        const overflow = await page.locator('#left-nav-panel').evaluate(node => ({ scroll: node.scrollWidth, client: node.clientWidth, right: node.getBoundingClientRect().right }));
        expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);
        expect(overflow.right).toBeCloseTo(320, 0);
    }
    await expect(page.locator('#completion_prompt_manager_list .completion_prompt_manager_prompt').first()).toBeVisible();
    await page.locator('[data-pm-identifier="voice-qa"] .prompt-manager-edit-action').click();
    await expect(page.locator('#left-nav-panel #completion_prompt_manager_popup')).toBeVisible();
    const editor = await page.locator('#completion_prompt_manager_popup').boundingBox();
    expect(editor.x + editor.width).toBeLessThanOrEqual(320);
    const prompt = page.locator('#completion_prompt_manager_popup_entry_form_prompt');
    await prompt.fill('Unfinished prompt');
    await dismissTool(page);
    await expect(page.locator('#left-nav-panel')).toBeHidden();
    await openTool(page, 'aiconfig');
    await expect(prompt).toBeVisible();
    await expect(prompt).toHaveValue('Unfinished prompt');
    await page.screenshot({ path: path.join(root, '../chlo-native-preset-phone.png') });
});

test('prompt cards start immediately after the compact toolbar on desktop and phone', async ({ page }) => {
    await page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' }).locator('.chlo-preset-edit').click();
    const title = page.locator('#chlo-preset-editor-title');
    await title.evaluate(node => node.textContent = 'A long preset title that should fit on a single line without pushing the toolbar or the prompt cards down');
    const tools = page.getByRole('button', { name: 'Prompt tools', exact: true });
    const toolsPanel = page.locator('#chlo-prompt-tools-panel');
    for (const [width, view] of [[1440, 'grouped'], [390, 'order'], [320, 'grouped']]) {
        await page.setViewportSize({ width, height: 844 });
        await expect(toolsPanel).toBeHidden();
        await openPromptTools(page);
        await page.locator(`[data-pm-view="${view}"]`).click();
        const list = page.locator('#completion_prompt_manager_list');
        await expect(list).toHaveAttribute('data-editor-view', view);
        await expect(toolsPanel).toBeHidden();
        const drawer = await page.locator('#left-nav-panel').boundingBox();
        const toolbar = await page.locator('#chlo-preset-editor-header .chlo-block-navigation').boundingBox();
        const row = await list.locator('[data-pm-identifier]').first().boundingBox();
        const name = await title.boundingBox();
        const gap = row.y - (toolbar.y + toolbar.height);
        expect(name.height).toBeLessThan(26);
        expect(toolbar.x + toolbar.width).toBeLessThanOrEqual(drawer.x + drawer.width);
        expect(gap).toBeGreaterThanOrEqual(0);
        expect(gap).toBeLessThan(50);
        expect(row.y - drawer.y).toBeLessThan(215);
        expect(toolbar.x).toBeCloseTo(row.x, 0);
        expect(toolbar.width).toBeCloseTo(row.width, 0);
    }
    await tools.focus();
    await tools.press('Enter');
    await expect(toolsPanel).toBeVisible();
    await tools.press('Tab');
    await page.keyboard.press('Escape');
    await expect(toolsPanel).toBeHidden();
    await expect(tools).toBeFocused();
});

test('native import and export remain available and the collection follows the native preset options', async ({ page, presetProfile }) => {
    const preset = JSON.parse(await readFile(path.join(root, 'default/content/presets/openai/Default.json'), 'utf8'));
    const before = await shared(page);
    const parameters = { temperature: 0.85, frequency_penalty: 0.2, presence_penalty: 0, top_p: 0.95, top_k: 64, openai_max_context: 64000, openai_max_tokens: 16384, stream_openai: true, function_calling: false };
    await page.locator('#openai_preset_import_file').setInputFiles({ name: 'Native import QA.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ prompts: preset.prompts, prompt_order: preset.prompt_order, ...parameters })) });
    const card = page.locator('.chlo-preset-card').filter({ hasText: 'Native import QA' });
    await expect(card.locator('.chlo-preset-open')).toHaveAttribute('aria-pressed', 'true');
    const applied = { ...before, temperature: 0.85, topP: 0.95, context: 64000, reply: 16384, stream: true };
    expect(await shared(page)).toEqual(applied);
    await page.locator('#openai-tab-btn-parameters').click();
    await expect(page.locator('#temp_counter_openai')).toHaveValue('0.85');
    await expect(page.locator('#top_p_openai')).toHaveValue('0.95');
    await expect(page.locator('#top_k_openai')).toHaveValue('64');
    await expect(page.locator('#freq_pen_openai')).toHaveValue('0.2');
    await expect(page.locator('#pres_pen_openai')).toHaveValue('0');
    await expect(page.locator('#stream_toggle')).toBeChecked();
    await expect(page.locator('#openai_function_calling')).not.toBeChecked();
    await openParameterGroup(page, 'sampling');
    await page.locator('#temp_counter_openai').fill('0.72');
    await page.locator('#temp_counter_openai').press('Tab');
    await page.locator('#openai-tab-btn-prompts').click();
    await openPromptTools(page);
    const saved = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await saved;
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Native import QA.json'), 'utf8'));
    expect(stored).toMatchObject({ ...parameters, temperature: 0.72 });
    for (const key of ['custom_url', 'custom_model', 'chat_completion_source']) expect(stored).not.toHaveProperty(key);
    await page.locator('#openai-tab-btn-parameters').click();
    await openParameterGroup(page, 'sampling');
    await page.locator('#temp_counter_openai').fill('1');
    await page.locator('#temp_counter_openai').press('Tab');
    await page.locator('#openai-tab-btn-presets').click();
    await card.locator('.chlo-preset-open').click();
    await expect.poll(async () => (await shared(page)).temperature).toBe(0.72);
    // Both the native selector and the collection must apply saved parameters.
    await page.evaluate(async () => {
        const { openai_setting_names, getPresetApplicationPromise } = await import('/scripts/openai.js');
        $('#settings_preset_openai').val(openai_setting_names['Banana QA']).trigger('change');
        await getPresetApplicationPromise();
    });
    await page.locator('#openai-tab-btn-parameters').click();
    await openParameterGroup(page, 'sampling');
    await page.locator('#temp_counter_openai').fill('1');
    await page.locator('#temp_counter_openai').press('Tab');
    await page.evaluate(async () => {
        const { openai_setting_names, getPresetApplicationPromise } = await import('/scripts/openai.js');
        $('#settings_preset_openai').val(openai_setting_names['Native import QA']).trigger('change');
        await getPresetApplicationPromise();
    });
    expect(await shared(page)).toEqual({ ...applied, temperature: 0.72 });
    await page.locator('#openai-tab-btn-presets').click();
    await openPresetTools(page);
    await page.locator('#export_oai_preset').click();
    await expect(page.locator('dialog[open]')).toContainText('export connection data');
    const downloaded = page.waitForEvent('download');
    await page.locator('dialog[open] .popup-button-ok').click();
    const file = await downloaded;
    expect(file.suggestedFilename()).toBe('Native import QA.json');
    const exported = JSON.parse(await readFile(await file.path(), 'utf8'));
    expect(exported.prompts).toEqual(preset.prompts);
    expect(exported).toMatchObject({ ...parameters, temperature: 0.72 });
});

test('the duplicate toolbar is replaced by native actions in their respective pages', async ({ page, presetProfile }) => {
    await expect(page.locator('#chlo-native-preset-toolbar')).toBeHidden();
    await page.locator('.chlo-preset-card').filter({ hasText: 'Sola QA' }).locator('.chlo-preset-open').click();
    await expect(page.locator('#openai-tab-content-presets')).toHaveClass(/active/);
    await openPresetTools(page);
    await expect(page.locator('#chlo-preset-current')).toHaveText('Active: Sola QA');
    for (const id of ['import_oai_preset', 'export_oai_preset']) {
        await expect(page.locator(`#chlo-preset-library-actions #${id}`)).toBeVisible();
        await expect(page.locator(`#${id}`)).toHaveCount(1);
    }
    await expect(page.locator('#chlo-preset-library-actions #delete_oai_preset')).toHaveCount(0);
    await page.locator('#openai-tab-btn-prompts').click();
    await openPromptTools(page);
    for (const selector of ['#update_oai_preset', '[data-preset-manager-rename="openai"]', '#new_oai_preset']) await expect(page.locator(`#chlo-preset-editor-actions ${selector}`)).toBeVisible();
    await expect(page.locator('#chlo-prompt-tools-panel .completion_prompt_manager_header')).toContainText('Total Tokens:');
    await page.locator('.chlo-available-blocks summary').click();
    await expect(page.locator('#completion_prompt_manager_footer_append_prompt')).toBeVisible();
    await expect(page.locator('#prompt-manager-import')).toBeVisible();
    await page.locator('#openai-tab-btn-parameters').click();
    await openParameterGroup(page, 'advanced');
    await page.locator('#chlo-preset-layout-setting summary').click();
    const storedSetting = async () => {
        const settings = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/settings.json'), 'utf8'));
        return settings.extension_settings.ChatCompletionTabs?.enabled;
    };
    await page.locator('#ChatCompletionTabs-enabled').uncheck();
    await expect(page.locator('#chlo-native-preset-toolbar')).toBeVisible();
    await expect(page.locator('#chlo-native-preset-toolbar #update_oai_preset')).toBeVisible();
    await expect(page.locator('#chlo-native-preset-toolbar #delete_oai_preset')).toBeVisible();
    await expect(page.locator('#range_block_openai > .range-block').first().locator('#oai_max_context_unlocked')).toBeVisible();
    await expect.poll(storedSetting).toBe(false);
    await page.reload();
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.locator('[data-rn-key="aiconfig"]').click();
    await expect(page.locator('#settings_preset_openai')).toBeVisible();
    await expect(page.locator('.openai-tab-buttons')).toBeHidden();
    await page.locator('#ChatCompletionTabs-enabled').check();
    await expect(page.locator('#chlo-native-preset-toolbar')).toBeHidden();
    // This worker reuses its fixture directory. Let the debounced save finish.
    await expect.poll(storedSetting).toBe(true);
});

test('both examples are seeded and show real grouped native blocks without replacing shared parameters', async ({ page }) => {
    const before = await shared(page);
    for (const type of ['Legacy', 'Loom']) {
        const card = page.locator('.chlo-preset-card').filter({ hasText: `Chlo - ${type} example` });
        await expect(card).toBeVisible();
        await card.locator('.chlo-preset-edit').click();
        await expect(page.locator('#chlo-preset-editor-title')).toHaveText(`Chlo - ${type} example`);
        await expect(page.locator('.chlo-prompt-section')).toHaveCount(2);
        await expect(page.locator('[data-pm-group="instructions"]')).toContainText('Instructions');
        await expect(page.locator('[data-pm-group="context"]')).toContainText('Context & structure');
        await expect.poll(() => page.evaluate(async () => {
            const { promptManager } = await import('/scripts/openai.js');
            const { promptEditorGroups } = await import('/scripts/chlolirium/presets/presentation.js');
            const grouped = promptEditorGroups(promptManager.getPromptsForCharacter(promptManager.activeCharacter)).flatMap(group => group.prompts.map(prompt => prompt.identifier));
            const rendered = [...document.querySelectorAll('#completion_prompt_manager_list [data-pm-identifier]')].map(row => row.dataset.pmIdentifier);
            return JSON.stringify(grouped) === JSON.stringify(rendered);
        })).toBe(true);
        expect(await shared(page)).toEqual(before);
        await page.screenshot({ path: path.join(root, `../chlo-grouped-${type.toLowerCase()}.png`) });
        await page.locator('#openai-tab-btn-presets').click();
    }
});

test('Prompt order enables native dragging, and toggles and saves preserve the resulting order', async ({ page, presetProfile }) => {
    await page.locator('.chlo-preset-card').filter({ hasText: 'Chlo - Loom example' }).locator('.chlo-preset-edit').click();
    const row = page.locator('[data-pm-identifier="pacing"]');
    await expect(row).toHaveClass(/prompt_disabled/);
    await row.locator('.prompt-manager-toggle-action').click();
    await expect(row).not.toHaveClass(/prompt_disabled/);
    await openPromptTools(page);
    await page.locator('[data-pm-view="order"]').click();
    await expect(page.locator('#completion_prompt_manager_list')).toHaveAttribute('data-editor-view', 'order');
    const start = await row.locator('.drag-handle').boundingBox();
    const end = await page.locator('[data-pm-identifier="voice"]').boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    // Native jQuery sortable enforces a configured drag delay.
    // eslint-disable-next-line playwright/no-wait-for-timeout
    await page.waitForTimeout(150);
    await page.mouse.move(end.x + 20, end.y + 2, { steps: 15 });
    await page.mouse.up();
    await expect(page.locator('#completion_prompt_manager_list [data-pm-identifier]').first()).toHaveAttribute('data-pm-identifier', 'pacing');
    await openPromptTools(page);
    const response = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await response;
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Chlo - Loom example.json'), 'utf8'));
    expect(stored.prompt_order[0].order[0]).toEqual({ identifier: 'pacing', enabled: true });
    expect(stored.prompt_order[0].order.every(entry => typeof entry?.identifier === 'string')).toBe(true);
    expect(stored.prompts.find(prompt => prompt.identifier === 'pacing').chlo_category).toBe('Core instructions');
});

test('grouping wrappers and late instructions preserves saved order and the actual generated request', async ({ page, presetProfile }) => {
    await page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' }).locator('.chlo-preset-edit').click();
    const before = await shared(page);
    const original = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'Editor QA Archivist');
        form.set('description', 'An archivist in a quiet library.');
        form.set('first_mes', 'The reading room is open.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error('Could not create editor QA character');
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Editor QA Archivist'));
        const { promptManager, oai_settings } = await import('/scripts/openai.js');
        const make = (identifier, content, extra = {}) => ({ identifier, name: identifier, content, role: 'system', system_prompt: false, marker: false, injection_position: 0, injection_depth: 4, injection_order: 100, injection_trigger: [], ...extra });
        const extra = [make('editor-state', '{{setvar::editor_voice::Calm}}'), make('editor-open', '{{trim}}<library_context>'), make('editor-close', '</library_context>{{trim}}'), make('editor-reader', 'Editor voice: {{getvar::editor_voice}}.'), make('editor-check', 'Check the current library scene.', { injection_position: 1, injection_depth: 0, injection_order: 20 })];
        oai_settings.prompts.push(...extra);
        const order = promptManager.getPromptOrderForCharacter(promptManager.activeCharacter);
        order.unshift(...extra.slice(0, 4).map(prompt => ({ identifier: prompt.identifier, enabled: true })));
        order.push({ identifier: 'editor-check', enabled: true });
        promptManager.render(false);
        return structuredClone({ prompts: oai_settings.prompts, prompt_order: oai_settings.prompt_order });
    });
    const list = page.locator('#completion_prompt_manager_list');
    await expect(list).toHaveAttribute('data-editor-view', 'grouped');
    await expect(page.locator('[data-pm-identifier="editor-reader"] .chlo-prompt-placement')).toContainText('Send order 4');
    await expect(page.locator('[data-pm-identifier="editor-check"] .chlo-prompt-placement')).toContainText('In chat · depth 0');
    expect(await list.evaluate(node => $(node).sortable('option', 'disabled'))).toBe(false);
    const groupedIds = await list.locator('[data-pm-identifier]').evaluateAll(rows => rows.map(row => row.dataset.pmIdentifier));
    expect(groupedIds.indexOf('editor-reader')).toBeLessThan(groupedIds.indexOf('editor-open'));
    expect(groupedIds.indexOf('editor-check')).toBeLessThan(groupedIds.indexOf('editor-open'));
    await page.screenshot({ path: path.join(root, '../chlo-prompt-editor-grouped.png') });

    const requests = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        requests.push(route.request().postDataJSON());
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: 'The archivist checks the catalogue.' }, finish_reason: 'stop' }] } });
    });
    for (const [view, earlier, later] of [['grouped', 'editor-reader', 'editor-open'], ['order', 'editor-open', 'editor-reader'], ['grouped', 'editor-reader', 'editor-open']]) {
        await openPromptTools(page);
        await page.locator(`[data-pm-view="${view}"]`).click();
        await expect(list).toHaveAttribute('data-editor-view', view);
        const ids = await list.locator('[data-pm-identifier]').evaluateAll(rows => rows.map(row => row.dataset.pmIdentifier));
        expect(ids.indexOf(earlier)).toBeLessThan(ids.indexOf(later));
        await page.evaluate(async () => {
            const script = await import('/script.js');
            script.setOnlineStatus('Connected');
            await script.generateQuietPrompt({ quietPrompt: 'Describe the library briefly.' });
        });
        const current = await page.evaluate(async () => {
            const { oai_settings: s } = await import('/scripts/openai.js');
            return { prompts: s.prompts, prompt_order: s.prompt_order };
        });
        expect(current).toEqual(original);
    }
    expect(requests).toHaveLength(3);
    expect(requests[1].messages).toEqual(requests[0].messages);
    expect(requests[2].messages).toEqual(requests[0].messages);
    expect(requests[0].messages.map(message => message.content).join('\n')).toContain('Editor voice: Calm.');
    expect(requests[0].messages.map(message => message.content).join('\n')).toContain('Check the current library scene.');
    await openPromptTools(page);
    await page.getByRole('checkbox', { name: 'Show group controls' }).check();
    const reader = page.locator('[data-pm-identifier="editor-reader"]');
    await reader.getByRole('combobox', { name: 'Editor group for editor-reader' }).selectOption('context');
    await reader.getByRole('button', { name: 'Move up in editor' }).click();
    await page.evaluate(async () => {
        const script = await import('/script.js');
        script.setOnlineStatus('Connected');
        await script.generateQuietPrompt({ quietPrompt: 'Describe the library briefly.' });
    });
    expect(requests).toHaveLength(4);
    expect(requests[3].messages).toEqual(requests[0].messages);
    await openPromptTools(page);
    const saved = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await saved;
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Banana QA.json'), 'utf8'));
    expect(stored.prompts).toEqual(original.prompts);
    expect(stored.prompt_order).toEqual(original.prompt_order);
    expect(await shared(page)).toEqual(before);
});

test('editor organization persists separately, search opens collapsed matches, and new blocks save in place', async ({ page, presetProfile }) => {
    await page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' }).locator('.chlo-preset-edit').click();
    const original = await page.evaluate(async () => {
        const { oai_settings: s } = await import('/scripts/openai.js');
        return structuredClone({ prompts: s.prompts, order: s.prompt_order });
    });
    await openPromptTools(page);
    await page.getByRole('checkbox', { name: 'Show group controls' }).check();
    const row = page.locator('[data-pm-identifier="voice-qa"]');
    await row.getByRole('combobox', { name: 'Editor group for Narrative voice' }).selectOption('context');
    await expect(row).toHaveAttribute('data-editor-group', 'context');
    await row.getByRole('button', { name: 'Move down in editor' }).click();
    await expect.poll(() => page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.chlo_preset.editor_layout.order)).not.toEqual(original.order[0].order.map(entry => entry.identifier));
    await openPromptTools(page);
    const saved = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await saved;
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Banana QA.json'), 'utf8'));
    expect(stored.prompts).toEqual(original.prompts);
    expect(stored.prompt_order).toEqual(original.order);
    expect(stored.chlo_preset.editor_layout.assignments['voice-qa']).toBe('context');
    await page.locator('[data-pm-group="context"] button').click();
    await expect(row).toBeHidden();
    await page.getByRole('searchbox', { name: 'Find a block' }).fill('Narrative voice');
    await expect(row).toBeVisible();
    await expect(page.locator('#completion_prompt_manager_list [data-pm-identifier]:visible')).toHaveCount(1);
    await row.locator('.chlo-select-prompt').click();
    await page.locator('#completion_prompt_manager_popup_entry_form_prompt').fill('Unsaved editor text.');
    const closeEditor = page.locator('#completion_prompt_manager_popup_entry_form_close');
    await closeEditor.click();
    await expect(page.locator('dialog[open]')).toContainText('Discard unsaved block changes?');
    await page.locator('dialog[open] .popup-button-cancel').click();
    await expect(page.locator('#completion_prompt_manager_popup_entry_form_prompt')).toHaveValue('Unsaved editor text.');
    await page.locator('#completion_prompt_manager_popup_entry_form_save').click();
    await closeEditor.click();
    await page.locator('.chlo-add-block').click();
    await page.locator('#completion_prompt_manager_popup_entry_form_name').fill('New workspace block');
    await page.locator('#completion_prompt_manager_popup_entry_form_prompt').fill('Neutral workspace instructions.');
    await page.locator('#completion_prompt_manager_popup_entry_form_save').click();
    await expect(page.locator('#completion_prompt_manager_popup')).toBeVisible();
    await closeEditor.click();
    await expect(page.getByRole('searchbox', { name: 'Find a block' })).toHaveValue('');
    await expect(page.getByRole('button', { name: 'New workspace block', exact: true })).toBeVisible();
    const created = await page.evaluate(async () => {
        const { oai_settings: s, promptManager: pm } = await import('/scripts/openai.js');
        const prompt = s.prompts.find(item => item.name === 'New workspace block');
        return { prompt, entry: pm.getPromptOrderForCharacter(pm.activeCharacter).find(item => item.identifier === prompt.identifier) };
    });
    expect(created.prompt.content).toBe('Neutral workspace instructions.');
    expect(created.entry.enabled).toBe(true);
});

test('custom prompt sections can be arranged, filled and removed without changing sending order', async ({ page, presetProfile }) => {
    test.setTimeout(75000);
    const openPreset = name => page.locator('.chlo-preset-card').filter({ hasText: name }).locator('.chlo-preset-edit').click();
    const getNativePrompts = () => page.evaluate(async () => {
        const { oai_settings: s } = await import('/scripts/openai.js');
        return { prompts: s.prompts, order: s.prompt_order };
    });
    await openPreset('Banana QA');
    const original = await getNativePrompts();
    const manage = page.getByRole('button', { name: 'Manage sections' });
    const headings = page.locator('[data-pm-group] button');
    await expect(manage).toBeHidden();
    const openManager = async () => {
        await openPromptTools(page);
        await manage.click();
    };
    await openManager();
    const dialog = page.locator('dialog[open]').filter({ hasText: 'Manage sections' });
    const sectionRows = dialog.locator('[data-section-id]');
    const names = dialog.getByRole('textbox', { name: 'Section name' });
    const add = dialog.getByRole('button', { name: 'Add section' });
    const apply = dialog.getByRole('button', { name: 'Apply sections' });
    const row = page.locator('[data-pm-identifier="voice-qa"]');
    await expect(names).toHaveCount(2);
    await names.first().fill('Core instructions');
    await add.click();
    await apply.click();
    await expect(dialog.getByRole('alert')).toHaveText('Enter a name for each section.');
    await names.last().fill('Style & voice');
    await add.click();
    await names.last().fill('Reference notes');
    await expect.poll(() => sectionRows.first().evaluate(el => Boolean($(el.parentElement).data('ui-sortable')))).toBe(true);
    const first = await sectionRows.first().boundingBox();
    await dragHandle(page, sectionRows.last().locator('.chlo-section-drag'), { x: first.x + 8, y: first.y + 3 });
    await expect(names.first()).toHaveValue('Reference notes');
    await apply.click();
    await expect(headings).toHaveText([/Reference notes\s*0/, /Core instructions/, /Context & structure/, /Style & voice\s*0/]);
    await openPromptTools(page);
    await page.getByRole('checkbox', { name: 'Show group controls' }).check();
    const groupPicker = row.getByRole('combobox', { name: 'Editor group for Narrative voice' });
    await groupPicker.selectOption({ label: 'Style & voice' });
    await expect(headings.last()).toHaveText(/Style & voice\s*1/);
    await headings.last().click();
    await expect(row).toBeHidden();
    await page.getByRole('searchbox', { name: 'Find a block' }).fill('Narrative voice');
    await expect(row).toBeVisible();
    await page.getByRole('searchbox', { name: 'Find a block' }).clear();

    await page.setViewportSize({ width: 390, height: 844 });
    await openManager();
    expect(await dialog.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(390);
    await sectionRows.last().getByRole('button', { name: 'Remove section' }).click();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(headings.last()).toHaveText(/Style & voice\s*1/);
    await openManager();
    await sectionRows.last().getByRole('button', { name: 'Remove section' }).click();
    await sectionRows.first().getByRole('button', { name: 'Move section down' }).click();
    await apply.click();
    await expect(headings).toHaveText([/Core instructions/, /Reference notes\s*0/, /Context & structure/]);
    await expect(row).toHaveAttribute('data-editor-group', 'instructions');
    await groupPicker.selectOption({ label: 'Reference notes' });
    await expect(headings.nth(1)).toHaveText(/Reference notes\s*1/);
    expect(await getNativePrompts()).toEqual(original);

    await openPromptTools(page);
    const saved = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await saved;
    const file = path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Banana QA.json');
    const data = JSON.parse(await readFile(file, 'utf8'));
    expect(data.prompts).toEqual(original.prompts);
    expect(data.prompt_order).toEqual(original.order);
    const sections = data.chlo_preset.editor_layout;
    expect(sections.group_order).toEqual(['instructions', sections.assignments['voice-qa'], 'context']);
    await page.reload();
    await page.waitForFunction(() => !document.getElementById('preloader'));
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await openTool(page, 'aiconfig');
    await openPreset('Sola QA');
    await expect(headings).toHaveText([/Instructions/, /Context & structure/]);
    await page.locator('#openai-tab-btn-presets').click();
    await openPreset('Banana QA');
    await expect(headings).toHaveText([/Core instructions/, /Reference notes\s*1/, /Context & structure/]);
    await expect(row).toHaveAttribute('data-editor-group', sections.assignments['voice-qa']);
    await openPromptTools(page);
    await page.locator('[data-pm-view="order"]').click();
    await expect(headings).toHaveCount(0);
    expect(await getNativePrompts()).toEqual(original);
});

test('opening another preset never exposes the previous preset’s prompt buttons', async ({ page }) => {
    const edit = name => page.locator('.chlo-preset-card').filter({ hasText: name }).locator('.chlo-preset-edit').click();
    const pane = page.locator('#openai-tab-content-prompts');
    await edit('Chlo - Loom example');
    await expect(pane.locator('[data-pm-identifier="pacing"]')).toBeVisible();
    await page.locator('#openai-tab-btn-presets').click();
    // Sample the moment the editor actually opens, before a debounced token count can repaint it.
    await pane.evaluate(node => {
        window.firstPresetRows = new Promise(resolve => {
            const observer = new MutationObserver(() => {
                if (!node.classList.contains('active')) return;
                observer.disconnect();
                resolve([...node.querySelectorAll('[data-pm-identifier]')].map(row => row.dataset.pmIdentifier));
            });
            observer.observe(node, { attributes: true, attributeFilter: ['class'] });
        });
    });
    await edit('Sola QA');
    const opened = await page.evaluate(() => window.firstPresetRows);
    expect(opened).not.toContain('pacing');
    await expect(pane.locator('[data-pm-identifier="voice-qa"]')).toBeVisible();
});

test('dragging a divider changes its boundary while every prompt card stays in place', async ({ page, presetProfile }) => {
    await page.setViewportSize({ width: 1440, height: 1800 });
    await page.locator('.chlo-preset-card').filter({ hasText: 'Sola QA' }).locator('.chlo-preset-edit').click();
    const list = page.locator('#completion_prompt_manager_list');
    const row = id => list.locator(`[data-pm-identifier="${id}"]`);
    const cards = () => list.locator('[data-pm-identifier]').evaluateAll(rows => rows.map(row => row.dataset.pmIdentifier));
    await expect(page.locator('#chlo-preset-editor-title')).toBeVisible();
    await expect(page.locator('#chlo-preset-editor-title')).toHaveText('Sola QA');
    await expect(list.locator('[data-pm-identifier]').first()).toHaveAttribute('data-pm-identifier', 'voice-qa');
    const before = await cards();
    const native = await page.evaluate(async () => {
        const { oai_settings: s } = await import('/scripts/openai.js');
        return { prompts: s.prompts, order: s.prompt_order };
    });
    await openPromptTools(page);
    await page.getByRole('button', { name: 'Manage sections' }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByRole('button', { name: 'Add section' }).click();
    await dialog.getByRole('textbox', { name: 'Section name' }).last().fill('Divider notes');
    await dialog.getByRole('button', { name: 'Apply sections' }).click();
    const divider = list.locator('[data-pm-group]').filter({ hasText: 'Divider notes' });
    const handle = divider.locator('.chlo-section-handle');
    await expect(handle).toBeVisible();
    await list.locator('[data-pm-group="context"] button').click();
    const main = await row('main').boundingBox();
    await dragHandle(page, handle, { x: main.x + 14, y: main.y + 4 });
    const above = item => item.evaluate(el => ({ heading: el.previousElementSibling?.textContent, before: el.previousElementSibling?.previousElementSibling?.dataset.pmIdentifier }));
    await expect.poll(() => above(row('main'))).toMatchObject({ heading: expect.stringContaining('Divider notes'), before: 'voice-qa' });
    await expect(list.locator('[data-pm-group="context"] button')).toHaveAttribute('aria-expanded', 'false');
    expect(await cards()).toEqual(before);

    await handle.press('ArrowDown');
    await expect.poll(() => above(row('enhanceDefinitions'))).toMatchObject({ heading: expect.stringContaining('Divider notes'), before: 'main' });
    await expect(handle).toBeFocused();
    expect(await cards()).toEqual(before);

    // The first divider can move too. The card above it stays visibly ungrouped.
    await list.locator('[data-pm-group="instructions"] .chlo-section-handle').press('ArrowDown');
    await expect(row('voice-qa')).toHaveAttribute('data-editor-group', 'ungrouped');
    await expect.poll(() => above(row('main'))).toMatchObject({ heading: expect.stringContaining('Instructions'), before: 'voice-qa' });
    expect(await cards()).toEqual(before);

    await openPromptTools(page);
    const saved = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await saved;
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Sola QA.json'), 'utf8'));
    expect(stored.prompts).toEqual(native.prompts);
    expect(stored.prompt_order).toEqual(native.order);
    expect(stored.chlo_preset.editor_layout.order).toEqual(before);
    expect(stored.chlo_preset.editor_layout.assignments['voice-qa']).toBe('ungrouped');
});

test('a separator can be inserted at a specific prompt without moving either neighboring block', async ({ page, presetProfile }) => {
    await page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' }).locator('.chlo-preset-edit').click();
    await openPromptTools(page);
    await page.getByRole('button', { name: 'Manage sections' }).click();
    const manage = page.locator('dialog[open]');
    await manage.getByRole('button', { name: 'Add section' }).click();
    await manage.getByRole('textbox', { name: 'Section name' }).last().fill('Optional modules');
    await manage.getByRole('button', { name: 'Apply sections' }).click();
    const list = page.locator('#completion_prompt_manager_list');
    await expect(list.locator('[data-pm-group] button').last()).toHaveText(/Optional modules\s*0/);
    const ids = () => list.locator('[data-pm-identifier]').evaluateAll(rows => rows.map(row => row.dataset.pmIdentifier));
    const before = await ids();
    const original = await page.evaluate(async () => {
        const { oai_settings: s } = await import('/scripts/openai.js');
        return { prompts: s.prompts, order: s.prompt_order };
    });
    const anchor = list.locator('[data-pm-identifier="main"]');
    const insertAbove = anchor.getByRole('button', { name: 'Insert section above this block' });
    await expect(insertAbove).toBeHidden();
    await openPromptTools(page);
    await page.getByRole('checkbox', { name: 'Show group controls' }).check();
    await insertAbove.press('Enter');
    const dialog = page.locator('dialog[open]').filter({ hasText: 'Insert section above this block' });
    await expect(dialog).toContainText('“Main Prompt” and the next');
    await dialog.getByRole('combobox', { name: 'Section to insert' }).selectOption({ label: 'Optional modules' });
    await dialog.getByRole('button', { name: 'Insert section', exact: true }).click();
    const above = row => row.evaluate(el => ({ heading: el.previousElementSibling?.textContent, previous: el.previousElementSibling?.previousElementSibling?.dataset.pmIdentifier }));
    await expect.poll(() => above(anchor)).toMatchObject({ heading: expect.stringContaining('Optional modules'), previous: 'voice-qa' });
    expect(await ids()).toEqual(before);

    await page.setViewportSize({ width: 320, height: 844 });
    const search = page.getByRole('searchbox', { name: 'Find a block' });
    await search.fill('Enhance Definitions');
    const nestedAnchor = list.locator('[data-pm-identifier="enhanceDefinitions"]');
    await nestedAnchor.getByRole('button', { name: 'Insert section above this block' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Section to insert' })).toBeHidden();
    await dialog.getByRole('textbox', { name: 'Section name' }).fill('Style notes');
    await dialog.getByRole('button', { name: 'Insert section', exact: true }).click();
    await search.clear();
    await expect.poll(() => above(nestedAnchor)).toMatchObject({ heading: expect.stringContaining('Style notes'), previous: 'main' });
    expect(await ids()).toEqual(before);
    await openPromptTools(page);
    const saved = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await saved;
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Banana QA.json'), 'utf8'));
    expect(stored.prompts).toEqual(original.prompts);
    expect(stored.prompt_order).toEqual(original.order);
    const layout = stored.chlo_preset.editor_layout;
    const sectionNames = new Map(layout.groups.map(group => [group.id, group.label]));
    expect(layout.group_order.map(id => sectionNames.get(id))).toEqual(['Instructions', 'Optional modules', 'Style notes', 'Context & structure']);
    expect(sectionNames.get(layout.assignments.main)).toBe('Optional modules');
    expect(sectionNames.get(layout.assignments.enhanceDefinitions)).toBe('Style notes');
});

test('Loom import uses the same Import control and rejects unsupported macros before saving', async ({ page, presetProfile }) => {
    const before = await shared(page);
    const loom = JSON.parse(await readFile(path.join(root, 'tests/fixtures/chlolirium/loom-example.loom'), 'utf8'));
    await page.locator('#openai_preset_import_file').setInputFiles({ name: 'Loom import QA.loom', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(loom)) });
    const card = page.locator('.chlo-preset-card').filter({ hasText: 'Loom import QA' });
    await expect(card.locator('.chlo-preset-open')).toHaveAttribute('aria-pressed', 'true');
    expect(await shared(page)).toEqual(before);
    await card.locator('.chlo-preset-edit').click();
    await expect(page.locator('[data-pm-identifier="continuity"] .chlo-prompt-placement')).toContainText('Reply guidance');
    const selected = await page.locator('#chlo-preset-editor-title').textContent();
    loom.blocks[1].content = '{{loom::unsupported}}';
    await page.locator('#openai_preset_import_file').setInputFiles({ name: 'Unsupported QA.loom', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(loom)) });
    await expect(page.locator('.toast-error')).toContainText('Nothing was imported');
    await expect(page.locator('#chlo-preset-editor-title')).toHaveText(selected);
    await expect(page.locator('.chlo-preset-card').filter({ hasText: 'Unsupported QA' })).toHaveCount(0);
    await expect(readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Unsupported QA.json'))).rejects.toThrow();
});

test('card deletion confirms the named inactive preset and leaves the active settings alone', async ({ page, presetProfile }) => {
    const name = 'Delete & keep active QA';
    const active = await page.evaluate(async name => {
        const { oai_settings, saveChatCompletionPromptPreset } = await import('/scripts/openai.js');
        await saveChatCompletionPromptPreset(name, { ...oai_settings, temp_openai: 0.19 });
        return oai_settings.preset_settings_openai;
    }, name);
    const before = await shared(page);
    const card = page.getByRole('article', { name, exact: true });
    const remove = card.getByRole('button', { name: `Delete ${name}` });
    const dialog = page.locator('dialog[open]');
    const file = path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings', `${name}.json`);
    await expect(card.locator('.chlo-preset-open')).toHaveAttribute('aria-pressed', 'false');
    await remove.press('Enter');
    await expect(dialog.getByRole('heading')).toHaveText(`Delete “${name}”?`);
    await dialog.locator('.popup-button-cancel').click();
    await expect(card).toBeVisible();
    expect(await readFile(file, 'utf8')).toBeTruthy();

    await page.route('**/api/presets/delete', route => route.fulfill({ status: 500, body: 'Unavailable' }), { times: 1 });
    await remove.click();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('.toast-warning')).toContainText('Preset was not deleted from server');
    await expect(card).toBeVisible();

    await remove.click();
    const request = page.waitForRequest('**/api/presets/delete');
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    expect((await request).postDataJSON()).toEqual({ apiId: 'openai', name });
    await expect(card).toHaveCount(0);
    await expect(page.getByRole('article', { name: active, exact: true }).locator('.chlo-preset-open')).toHaveAttribute('aria-pressed', 'true');
    await expect(readFile(file, 'utf8')).rejects.toHaveProperty('code', 'ENOENT');
    expect(await shared(page)).toEqual(before);
});

test('cover upload saves an inactive preset without switching it and survives rename, save-as and export', async ({ page, presetProfile }) => {
    const before = await shared(page);
    const active = await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.preset_settings_openai);
    const card = page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' });
    await card.locator('.chlo-preset-cover').click();
    const imageDialog = page.getByRole('dialog', { name: 'Preset image' });
    await expect(imageDialog.getByText('No image selected')).toBeVisible();
    const data = await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 80; canvas.height = 100;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ae9595'; ctx.fillRect(0, 0, 80, 100);
        ctx.fillStyle = '#403938'; ctx.fillRect(12, 12, 56, 76);
        return canvas.toDataURL('image/png').split(',')[1];
    });
    await page.getByLabel('Choose preset image').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') });
    await expect(imageDialog.getByRole('img', { name: 'Preset cover' })).toBeVisible();
    await expect(page.locator('.chlo-preset-cover-dialog [role="status"]')).toHaveText('');
    const response = page.waitForResponse('**/api/presets/save');
    await page.locator('dialog[open] .popup-button-ok').click();
    await response;
    await expect(card.locator('img')).toBeVisible();
    const cover = await card.locator('img').getAttribute('src');
    expect(cover).toMatch(/^data:image\/jpeg;base64,/);
    expect(await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings.preset_settings_openai)).toBe(active);
    expect(await shared(page)).toEqual(before);
    await card.locator('.chlo-preset-edit').click();
    await openPromptTools(page);
    await page.locator('#new_oai_preset').click();
    await page.locator('dialog[open] textarea').fill('Cover copy QA');
    await page.locator('dialog[open] .popup-button-ok').click();
    await expect(page.locator('#chlo-preset-editor-title')).toHaveText('Cover copy QA');
    await openPromptTools(page);
    await page.locator('[data-preset-manager-rename="openai"]').click();
    await page.locator('dialog[open] textarea').fill('Cover renamed QA');
    await page.locator('dialog[open] .popup-button-ok').click();
    await expect(page.locator('#chlo-preset-editor-title')).toHaveText('Cover renamed QA');
    await expect.poll(async () => JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Cover renamed QA.json'), 'utf8')).chlo_preset.cover).toBe(cover);
    await page.locator('#openai-tab-btn-presets').click();
    await expect(page.locator('.chlo-preset-card').filter({ hasText: 'Cover renamed QA' }).locator('img')).toHaveAttribute('src', cover);
    await openPresetTools(page);
    await page.locator('#export_oai_preset').click();
    const downloaded = page.waitForEvent('download');
    await page.locator('dialog[open] .popup-button-ok').click();
    const file = await downloaded;
    const exported = JSON.parse(await readFile(await file.path(), 'utf8'));
    expect(exported.chlo_preset.cover).toBe(cover);
    await page.screenshot({ path: path.join(root, '../chlo-preset-cover.png') });
    await page.getByRole('button', { name: 'Delete Cover renamed QA', exact: true }).click();
    await expect(page.locator('dialog[open]')).toContainText('Another preset will be selected');
    await page.locator('dialog[open]').getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('.chlo-preset-card').filter({ hasText: 'Cover renamed QA' })).toHaveCount(0);
    await expect(page.locator('.chlo-preset-card .chlo-preset-open[aria-pressed="true"]')).toHaveCount(1);
});

test('a saved image loads on reload, and removing it restores the book tile', async ({ page, presetProfile }) => {
    const card = page.locator('.chlo-preset-card').filter({ hasText: 'Sola QA' });
    await expect(card.locator('img')).toBeVisible();
    await card.locator('.chlo-preset-cover').click();
    await page.getByRole('button', { name: 'Remove image', exact: true }).click();
    await page.locator('dialog[open] .popup-button-ok').click();
    await expect(card.locator('img')).toHaveCount(0);
    await expect(card.locator('.fa-book-open')).toBeVisible();
    await expect.poll(async () => JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Sola QA.json'), 'utf8')).chlo_preset.cover).toBe('');
});

test('invalid image input cannot save, and cancelling leaves the preset file intact', async ({ page, presetProfile }) => {
    const file = path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Banana QA.json');
    const before = await readFile(file, 'utf8');
    await page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' }).locator('.chlo-preset-cover').click();
    await page.getByLabel('Choose preset image').setInputFiles({ name: 'invalid.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>') });
    await expect(page.locator('.chlo-preset-cover-dialog [role="status"]')).toContainText('Choose a PNG');
    await page.locator('dialog[open] .popup-button-ok').click();
    await expect(page.locator('dialog[open]')).toBeVisible();
    await page.locator('dialog[open] .popup-button-cancel').click();
    expect(await readFile(file, 'utf8')).toBe(before);
});

test('stateful Loom import generates through native controls with either macro engine and keeps preset regex scoped', async ({ page, presetProfile }) => {
    test.setTimeout(75000);
    const before = await shared(page);
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'Loom QA Actor');
        form.set('first_mes', 'A quiet afternoon.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error('Could not create Loom QA character');
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Loom QA Actor'));
    });
    await page.locator('#openai_preset_import_file').setInputFiles(path.join(root, 'tests/fixtures/chlolirium/loom-stateful.loom'));
    await expect(page.locator('dialog[open]')).toContainText('regex');
    await page.locator('dialog[open] .popup-button-ok').click();
    const card = page.locator('.chlo-preset-card').filter({ hasText: 'loom-stateful' });
    await expect(card.locator('.chlo-preset-open')).toHaveAttribute('aria-pressed', 'true');
    await card.locator('.chlo-preset-edit').click();
    await expect(page.locator('[data-pm-identifier="state"]')).toBeVisible();
    expect(await shared(page)).toEqual(before);
    const requests = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        requests.push(route.request().postDataJSON());
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: '((OOC hello)) <panel>Weather</panel>' }, finish_reason: 'stop' }] } });
    });
    for (const [engine, mind, widget, toggles, count] of [
        [false, 'Calm', true, [], 1],
        [true, 'Alternate', false, ['widget', 'calm', 'riot'], 2],
    ]) {
        for (const id of toggles) await page.locator(`[data-pm-identifier="${id}"] .prompt-manager-toggle-action`).click();
        await page.evaluate(async engine => {
            (await import('/scripts/power-user.js')).power_user.experimental_macro_engine = engine;
            const script = await import('/script.js');
            script.setOnlineStatus('Connected');
            document.getElementById('send_textarea').value = 'Continue the afternoon.';
            await script.Generate('normal');
        }, engine);
        expect(requests).toHaveLength(count);
        const messages = requests.at(-1).messages;
        const text = messages.map(message => message.content).join('\n');
        expect(messages.every(message => message.content.trim().length > 0)).toBe(true);
        expect(text).toContain(`Voice: ${mind}.`);
        expect(text.includes('Weather: clear.')).toBe(widget);
        expect(text).not.toContain('{{');
        const post = messages.filter(message => /POST_(SYSTEM|USER)_/.test(message.content));
        expect(post.map(message => message.role)).toEqual(['system', 'user', 'system']);
        expect(post.map(message => message.content)).toEqual(['POST_SYSTEM_A', 'POST_USER_B', 'POST_SYSTEM_C']);
        const regex = await page.evaluate(async () => {
            const { getRegexedString, regex_placement, getScriptsByType, SCRIPT_TYPES } = await import('/scripts/extensions/regex/engine.js');
            const source = '((OOC hi)) <panel>Weather</panel>';
            return {
                count: getScriptsByType(SCRIPT_TYPES.PRESET).length,
                display: getRegexedString(source, regex_placement.AI_OUTPUT, { isMarkdown: true, depth: 0 }),
                recent: getRegexedString(source, regex_placement.AI_OUTPUT, { isPrompt: true, depth: 0 }),
                old: getRegexedString(source, regex_placement.AI_OUTPUT, { isPrompt: true, depth: 2 }),
                state: SillyTavern.getContext().chatMetadata.chlo_loom_variables,
            };
        });
        expect(regex.count).toBe(2);
        expect(regex.display).toContain(`mind="${mind}"`);
        expect(regex.recent).toContain('<panel>');
        expect(regex.old).not.toContain('<panel>');
        expect(regex.state).toEqual({ mind });
    }
    await page.locator('[data-rn-key="regex"]').click();
    const regexDrawer = page.locator('#chlo-regex-drawer');
    await regexDrawer.getByRole('group', { name: 'Filter scripts by scope' }).getByRole('button', { name: 'Preset', exact: true }).click();
    await regexDrawer.getByText('Notes / Active mind note', { exact: true }).locator('xpath=ancestor::section[1]')
        .locator('.chlo-regex-section-toggle').click();
    await regexDrawer.getByRole('button', { name: 'Notes / Active mind note', exact: true }).click();
    const regexEditor = regexDrawer.locator('form.chlo-regex-inline-editor');
    await expect(regexEditor.locator('.regex_script_name')).toBeVisible();
    await expect(regexEditor.locator('select[name="substitute_regex"] option[value="1"]')).toHaveJSProperty('disabled', true);
    await regexEditor.locator('.regex_script_name').fill('Edited Loom note');
    await regexEditor.getByText('Advanced options', { exact: true }).click();
    await regexEditor.locator('#regex_test_mode_toggle').click();
    await regexEditor.locator('#regex_test_input').fill('((OOC hello');
    await expect(regexEditor.locator('#regex_test_output')).toContainText('mind="Alternate"');
    const regexSaved = page.waitForResponse('**/api/presets/save');
    await regexEditor.getByRole('button', { name: 'Save script' }).click();
    await regexSaved;
    await page.locator('[data-rn-key="aiconfig"]').click();
    await page.locator('#openai-tab-btn-prompts').click();
    await openPromptTools(page);
    await page.locator('#update_oai_preset').click();
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/loom-stateful.json'), 'utf8'));
    expect(stored.chlo_preset.loom_compat).toBe(1);
    expect(stored.extensions.regex_scripts).toHaveLength(2);
    expect(stored.extensions.regex_scripts[0]).toMatchObject({ scriptName: 'Edited Loom note', chlo_loom: { version: 1, mode: 'escaped' } });
    expect(await shared(page)).toEqual(before);
    await page.evaluate(async () => (await import('/script.js')).saveMetadata());
    await page.reload();
    await page.waitForFunction(() => !document.getElementById('preloader'));
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.evaluate(async () => {
        document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click());
        const ctx = SillyTavern.getContext();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Loom QA Actor'));
    });
    expect(await page.evaluate(() => SillyTavern.getContext().chatMetadata.chlo_loom_variables)).toEqual({ mind: 'Alternate' });
    await page.locator('[data-rn-key="aiconfig"]').click();
    await page.locator('#openai-tab-btn-presets').click();
    await page.locator('.chlo-preset-card').filter({ hasText: 'Banana QA' }).locator('.chlo-preset-open').click();
    const ordinary = await page.evaluate(async () => {
        const { getScriptsByType, SCRIPT_TYPES, getRegexedString, regex_placement } = await import('/scripts/extensions/regex/engine.js');
        return { count: getScriptsByType(SCRIPT_TYPES.PRESET).length, text: getRegexedString('((OOC hi))', regex_placement.AI_OUTPUT, { isMarkdown: true }) };
    });
    expect(ordinary).toEqual({ count: 0, text: '((OOC hi))' });
});

test('visible grouped handles reorder and regroup blocks without modifying native sending order', async ({ page, presetProfile }) => {
    await page.setViewportSize({ width: 1440, height: 1800 });
    await page.locator('.chlo-preset-card').filter({ hasText: 'Chlo - Loom example' }).locator('.chlo-preset-edit').click();
    const original = await page.evaluate(async () => {
        const { oai_settings: s } = await import('/scripts/openai.js');
        return structuredClone({ prompts: s.prompts, order: s.prompt_order });
    });
    const row = page.locator('[data-pm-identifier="continuity"]');
    await expect(row.locator('.drag-handle')).toBeVisible();
    const widget = await page.locator('#completion_prompt_manager_list').evaluate(node => $(node).data('ui-sortable').uuid);
    const first = await page.locator('[data-pm-identifier][data-editor-group="instructions"]').first().boundingBox();
    await dragHandle(page, row.locator('.drag-handle'), { x: first.x + 25, y: first.y + 2 });
    await expect(page.locator('#completion_prompt_manager_list [data-pm-identifier]').first()).toHaveAttribute('data-pm-identifier', 'continuity');
    await expect.poll(() => page.locator('#completion_prompt_manager_list').evaluate(node => $(node).data('ui-sortable')?.uuid)).not.toBe(widget);
    const context = await page.locator('[data-pm-identifier="charDescription"]').boundingBox();
    await dragHandle(page, row.locator('.drag-handle'), { x: context.x + 25, y: context.y + context.height - 3 });
    await expect(row).toHaveAttribute('data-editor-group', 'context');
    const current = await page.evaluate(async () => {
        const { oai_settings: s } = await import('/scripts/openai.js');
        return { prompts: s.prompts, order: s.prompt_order, layout: s.chlo_preset.editor_layout };
    });
    expect(current.prompts).toEqual(original.prompts);
    expect(current.order).toEqual(original.order);
    expect(current.layout.assignments.continuity).toBe('context');
    await page.getByRole('searchbox', { name: 'Find a block' }).fill('No matching text');
    expect(await page.locator('#completion_prompt_manager_list').evaluate(node => $(node).sortable('option', 'disabled'))).toBe(true);
    await page.getByRole('searchbox', { name: 'Find a block' }).clear();
    expect(await page.locator('#completion_prompt_manager_list').evaluate(node => $(node).sortable('option', 'disabled'))).toBe(false);
    await openPromptTools(page);
    const saved = page.waitForResponse('**/api/presets/save');
    await page.locator('#update_oai_preset').click();
    await saved;
    const stored = JSON.parse(await readFile(path.join(presetProfile.dataRoot, 'default-user/OpenAI Settings/Chlo - Loom example.json'), 'utf8'));
    expect(stored.prompts).toEqual(original.prompts);
    expect(stored.prompt_order).toEqual(original.order);
    expect(stored.chlo_preset.editor_layout.assignments.continuity).toBe('context');
});

test('preset rows can be reordered and retain their library order after a reload', async ({ page }) => {
    const cards = page.locator('#chlo-preset-cards .chlo-preset-card');
    const firstName = await cards.first().getAttribute('data-name');
    const before = await shared(page);
    await cards.first().locator('.chlo-preset-drag').focus();
    await cards.first().locator('.chlo-preset-drag').press('ArrowDown');
    await expect(cards.nth(1)).toHaveAttribute('data-name', firstName);
    const second = await cards.nth(1).boundingBox();
    await dragHandle(page, cards.first().locator('.chlo-preset-drag'), { x: second.x + 12, y: second.y + second.height - 3 });
    await expect(cards.first()).toHaveAttribute('data-name', firstName);
    const expected = await cards.evaluateAll(nodes => nodes.map(node => node.dataset.name));
    expect(await shared(page)).toEqual(before);
    await page.reload();
    await page.waitForFunction(() => !document.getElementById('preloader'));
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.evaluate(() => document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click()));
    await page.locator('[data-rn-key="aiconfig"]').click();
    expect(await cards.evaluateAll(nodes => nodes.map(node => node.dataset.name))).toEqual(expected);
});

test('renaming a reordered preset keeps its place in the library after reload', async ({ page }) => {
    const cards = page.locator('#chlo-preset-cards .chlo-preset-card');
    const order = () => cards.evaluateAll(rows => rows.map(row => row.dataset.name));
    const first = await cards.first().getAttribute('data-name');
    await cards.first().locator('.chlo-preset-drag').press('ArrowDown');
    const expected = await order();
    expect(expected[1]).toBe(first);
    await cards.nth(1).locator('.chlo-preset-edit').click();
    await openPromptTools(page);
    await page.locator('[data-preset-manager-rename="openai"]').click();
    await page.locator('dialog[open] textarea').fill('Reordered QA');
    await page.locator('dialog[open] .popup-button-ok').click();
    await expect(page.locator('#chlo-preset-editor-title')).toHaveText('Reordered QA');
    await page.locator('#openai-tab-btn-presets').click();
    expected[1] = 'Reordered QA';
    await expect.poll(order).toEqual(expected);
    await page.reload();
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await expect.poll(order).toEqual(expected);
});

test('refreshing the configuration preserves keyboard focus on the active preset tool', async ({ page }) => {
    await page.getByRole('button', { name: 'Preset tools', exact: true }).click();
    const action = page.locator('#export_oai_preset');
    await action.focus();
    await expect(action).toBeFocused();
    await page.evaluate(() => {
        for (let i = 0; i < 3; i++) window.ChatCompletionTabs.openAITabManager.refreshTabs();
    });
    await expect(action).toBeFocused();
});

test('provider switching preserves shared settings and a named proxy survives reload and deletion', async ({ page }) => {
    const drawer = page.locator('#rm_api_block');
    const source = drawer.getByLabel('Chat Completion Source');
    const proxy = drawer.locator('#openai_proxy_preset');
    const proxyName = 'Workshop "A"';
    const initial = await shared(page);
    await page.route('**/api/backends/chat-completions/status', route => route.fulfill({ json: { data: [] } }));
    await page.locator('[data-rn-key="api"]').click();
    await expect(source).toHaveValue('custom');
    await source.selectOption('openai');
    await drawer.getByText('Reverse Proxy', { exact: true }).click();
    await drawer.locator('#openai_reverse_proxy_name').fill(proxyName);
    await drawer.locator('#openai_reverse_proxy').fill('http://127.0.0.1:9');
    const saved = page.waitForResponse('**/api/settings/save');
    await drawer.getByRole('button', { name: 'Save Proxy' }).click();
    await expect(proxy).toHaveValue(proxyName);
    await saved;
    await page.reload();
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.locator('[data-rn-key="api"]').click();
    await expect(source).toHaveValue('openai');
    await drawer.getByText('Reverse Proxy', { exact: true }).click();
    await expect(proxy).toHaveValue(proxyName);
    await drawer.getByRole('button', { name: 'Delete Proxy' }).click();
    await expect(proxy.locator('option', { hasText: proxyName })).toHaveCount(0);
    await source.selectOption('custom');
    await expect(drawer.locator('#custom_model_id')).toHaveValue(initial.model);
    expect(await shared(page)).toEqual(initial);
});

test('Guided Generations uses one native view and sends guide and reply requests', async ({ page }) => {
    test.setTimeout(60_000);
    const requests = [];
    await page.route('**/api/backends/chat-completions/generate', async route => {
        const data = route.request().postDataJSON();
        requests.push(data);
        const prompt = data.messages.map(message => message.content).join('\n');
        let text = 'The archivist opens the door.';
        if (prompt.includes('Qa proofread')) text = 'Proofread draft.';
        else if (prompt.includes('pure thought only')) text = 'The archivist remembers the key.';
        else if (prompt.includes('Identify every logical')) text = 'The archivist unlocks the side door.';
        else if (prompt.includes('Use the side door')) text = 'The archivist opens the side door.';
        if (prompt.includes('QA continuation')) text = 'The lamp stays lit.';
        if (prompt.includes('QA tracker analysis')) text = 'One key found.';
        if (prompt.includes('QA tracker update')) text = 'Keys: 2';
        await route.fulfill({ json: { choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }] } });
    });
    const before = await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        const form = new FormData();
        form.set('ch_name', 'Guided QA Archivist');
        form.set('description', 'An archivist in a quiet library.');
        form.set('first_mes', 'The reading room is open.');
        const response = await fetch('/api/characters/create', { method: 'POST', headers: ctx.getRequestHeaders({ omitContentType: true }), body: form });
        if (!response.ok) throw new Error('Could not create Guided Generations QA character');
        await ctx.getCharacters();
        await ctx.selectCharacterById(ctx.characters.findIndex(card => card.name === 'Guided QA Archivist'), { switchMenu: false });
        const script = await import('/script.js');
        script.setOnlineStatus('Connected');
        const { oai_settings } = await import('/scripts/openai.js');
        return structuredClone(oai_settings);
    });

    const dialog = page.locator('#chlo-guided-generations');
    const open = async tab => {
        await openTool(page, 'extensions');
        await page.locator('#chlo-guided-generations-settings').click();
        await dialog.getByRole('button', { name: tab, exact: true }).click();
    };
    const close = () => page.locator('#chlo-extensions-close-inspector').click();
    const composer = page.locator('#send_textarea');
    await open('Settings');
    await dialog.getByText('Composer shortcuts', { exact: true }).click();
    await dialog.getByRole('checkbox', { name: 'Show shortcuts in the composer' }).check();
    await dialog.getByText('Automatic guides', { exact: true }).click();
    await dialog.getByRole('checkbox', { name: 'Thinking', exact: true }).check();
    await dialog.getByRole('checkbox', { name: 'Show guide notes in chat' }).uncheck();
    await dialog.getByText('Prompt templates', { exact: true }).click();
    await dialog.getByText('Spellchecker', { exact: true }).last().click();
    const spellcheck = dialog.getByRole('region', { name: 'Settings' }).getByLabel('Prompt', { exact: true }).filter({ visible: true });
    await spellcheck.fill('Qa proofread {{input}}');
    await expect(dialog.getByRole('checkbox', { name: 'Use prompts.json' }).filter({ visible: true })).not.toBeChecked();
    await close();
    await expect(page.locator('.chlo-gg-shortcuts').getByRole('button', { name: 'Guided Response', exact: true })).toBeVisible();

    await composer.fill('Draft to proofread.');
    await open('Tools');
    await dialog.getByRole('button', { name: 'Spellchecker', exact: true }).click();
    await expect(composer).toHaveValue('Proofread draft.');
    expect(requests[0].messages).toEqual(expect.arrayContaining([{ role: 'user', content: 'Qa proofread Draft to proofread.' }]));
    expect(requests[0].messages.map(message => message.content).join('\n')).not.toContain('An archivist in a quiet library.');

    await composer.fill('Guide the reply | with a quiet ending.');
    await open('Generation');
    await dialog.getByRole('button', { name: 'Guided Response', exact: true }).click();
    await expect(page.locator('#chat .mes_text').last()).toContainText('The archivist opens the door.');
    await expect(composer).toHaveValue('Guide the reply | with a quiet ending.');
    expect(requests).toHaveLength(3);
    const replyPrompt = requests[2].messages.map(message => message.content).join('\n');
    expect(replyPrompt).toContain('Guide the reply | with a quiet ending.');
    expect(replyPrompt).toContain('The archivist remembers the key.');
    const guideCount = page.locator('#chlo-gg-guides-button .chlo-gg-count');
    await expect(guideCount).toHaveText('1');
    expect(await page.evaluate(async () => (await import('/scripts/openai.js')).oai_settings)).toEqual(before);

    await page.setViewportSize({ width: 390, height: 844 });
    await open('Persistent guides');
    await expect(dialog.getByRole('button', { name: 'Stat Tracker', exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Flush guides', exact: true })).toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds.width).toBeLessThan(390);
    expect(bounds.height).toBeLessThan(844);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#chlo-guided-generations')).toHaveCount(1);
    await expect(page.locator('#chlo-guided-generations-settings')).toBeFocused();
    await page.locator('#chlo-extensions-close').click();

    await open('Settings');
    await dialog.getByRole('checkbox', { name: 'Separated Thinking after replies and swipes' }).check();
    await close();
    await composer.fill('Use the side door.');
    await open('Generation');
    await dialog.getByRole('button', { name: 'Guided Swipe', exact: true }).click();
    await expect(page.locator('#chat .mes_text').last()).toContainText('The archivist unlocks the side door.', { timeout: 15_000 });
    const swipes = await page.evaluate(() => SillyTavern.getContext().chat.at(-1).swipes);
    expect(swipes).toEqual([
        'The archivist opens the door.',
        'The archivist opens the side door.',
        'The archivist unlocks the side door.',
    ]);
    expect(requests).toHaveLength(5);
    await expect(composer).toHaveValue('Use the side door.');

    await composer.fill('QA continuation | Keep it short.');
    await open('Generation');
    await dialog.getByRole('button', { name: 'Guided Continue', exact: true }).click();
    await expect(page.locator('#chat .mes_text').last()).toContainText('The lamp stays lit.');
    expect(requests[5].messages.map(message => message.content).join('\n')).toContain('QA continuation | Keep it short.');
    await open('Generation');
    await dialog.getByRole('button', { name: 'Undo last continuation', exact: true }).click();
    await expect(page.locator('#chat .mes_text').last()).toHaveText('The archivist unlocks the side door.');

    await open('Persistent guides');
    await dialog.getByRole('button', { name: 'Stat Tracker', exact: true }).click();
    const tracker = page.locator('.gg-popup').filter({ has: page.getByRole('heading', { name: 'Tracker Configuration' }) });
    await tracker.getByRole('checkbox', { name: 'Enable Tracker', exact: true }).check();
    await tracker.locator('#trackerMessageCount').fill('2');
    await tracker.locator('#trackerGuidePrompt').fill('QA tracker analysis');
    await tracker.locator('#trackerTrackerPrompt').fill('QA tracker update');
    await tracker.getByRole('button', { name: 'Run Stat Tracker', exact: true }).click();
    await expect.poll(() => page.evaluate(() => SillyTavern.getContext().chatMetadata.script_injects?.tracker?.value)).toContain('Keys: 2');
    await expect(guideCount).toHaveText('2');
    expect(requests).toHaveLength(8);
    await expect(page.locator('#chat .mes_text').last()).toContainText('Keys: 2');
});
