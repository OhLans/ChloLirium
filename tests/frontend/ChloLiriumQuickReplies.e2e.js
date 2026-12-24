import { dismissTool, openDefaultChat, openTool, showMessageBar } from './frontent-test-utils.js';
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
let dataRoot, server, url;
test.use({ video: 'off' });

test.beforeAll(async () => {
    test.setTimeout(60000);
    dataRoot = await mkdtemp(path.join(tmpdir(), 'chlo-quick-replies-'));
    const user = path.join(dataRoot, 'default-user');
    const sets = path.join(user, 'QuickReplies');
    await mkdir(sets, { recursive: true });
    const settings = JSON.parse(await readFile(path.join(root, 'default/content/settings.json'), 'utf8'));
    settings.firstRun = false;
    settings.extension_settings.quickReplyV2 = {
        isEnabled: true,
        config: { setList: [{ set: 'Chat Styles', isVisible: true }, { set: 'Private Tools', isVisible: false }] },
    };
    await writeFile(path.join(user, 'settings.json'), JSON.stringify(settings));
    await writeFile(path.join(sets, 'Chat Styles.json'), JSON.stringify({
        version: 2, name: 'Chat Styles', disableSend: true,
        qrList: [
            { id: 1, label: 'Keep it brief', message: 'Keep the prose brief.' },
            { id: 2, label: 'Background only', message: 'Not a public button.', isHidden: true },
        ],
    }));
    await writeFile(path.join(sets, 'Private Tools.json'), JSON.stringify({
        version: 2, name: 'Private Tools', disableSend: true,
        qrList: [{ id: 1, label: 'Invisible assignment', message: 'Do not show this by default.' }],
    }));
    const fixture = path.join(user, 'extensions', 'SillyTavern-QuickRepliesDrawer');
    const renamed = path.join(user, 'extensions', 'renamed-drawer-backup');
    await mkdir(fixture, { recursive: true });
    await mkdir(renamed, { recursive: true });
    for (const dir of [fixture, renamed]) {
        await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ display_name: 'Quick Replies Dwarven', js: 'index.js', loading_order: 90 }));
        await writeFile(path.join(dir, 'index.js'), 'document.body.dataset.legacyDrawerLoaded = "true";');
    }
    const port = 19000 + Math.floor(Math.random() * 10000);
    url = `http://127.0.0.1:${port}`;
    let serverLog = '';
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

async function openApp(page, width, height) {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    await page.waitForFunction(() => !document.getElementById('preloader'));
    await page.waitForFunction(async () => (await import('/scripts/events.js')).eventSource.autoFireLastArgs.has('app_ready'));
    await page.evaluate(() => document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click()));
    await showMessageBar(page);
    return page.locator('#chlo-quick-replies-drawer');
}

async function openDrawer(page) {
    await openTool(page, 'quickreplies');
    await expect(page.locator('#chlo-quick-replies-drawer')).toBeVisible();
}

async function returnToComposer(page, drawer) {
    await drawer.getByRole('button', { name: 'Close Quick Replies', exact: true }).click();
    await expect(drawer).toBeHidden();
    if (page.viewportSize().width <= 1000) {
        await expect(page.locator('#cm-sidebar')).toBeVisible();
        await dismissTool(page);
    }
}

async function seedSet(name, labels) {
    const file = path.join(dataRoot, 'default-user', 'QuickReplies', name + '.json');
    await writeFile(file, JSON.stringify({
        version: 2, name, disableSend: true,
        qrList: labels.map((label, index) => ({ id: index + 1, label, message: label + ' text' })),
    }));
    return file;
}

for (const width of [1440, 390]) {
    test('library deletes sets and individual replies together at ' + width, async ({ page }) => {
        const prefix = 'Cleanup ' + width;
        const group = await seedSet(prefix + ' group', ['One', 'Two']);
        const single = await seedSet(prefix + ' single', ['Only']);
        const mixed = await seedSet(prefix + ' mixed', ['Keep me', 'Remove me', 'Remove too']);
        const drawer = await openApp(page, width, 844);
        await openDrawer(page);
        const library = drawer.locator('#chlo-qr-main-scroll');
        const search = drawer.getByRole('searchbox');
        await search.fill(prefix);
        await expect(library.locator('.chlo-qr-trash')).toHaveCount(3);
        const dialog = page.locator('dialog[open]');
        const row = library.locator('.chlo-qr-item').first();
        const open = row.locator('[data-qr-set]');
        const trash = row.getByRole('button', { name: 'Delete set' });
        await open.hover();
        await expect(trash).toHaveCSS('opacity', '1');
        const rowTint = await trash.evaluate(button => getComputedStyle(button).backgroundColor);
        await expect(dialog).toHaveCount(0);
        await open.click();
        await expect(drawer.locator('#chlo-qr-detail-title')).toHaveText(prefix + ' group');
        await expect(dialog).toHaveCount(0);
        await drawer.getByRole('button', { name: 'Back', exact: true }).click();
        await trash.hover();
        await expect(trash).not.toHaveCSS('background-color', rowTint);
        await expect(dialog).toHaveCount(0);
        await trash.click();
        await expect(dialog).toContainText(prefix + ' group');
        await expect(dialog).toContainText('2 replies');
        await dialog.locator('.popup-button-cancel').click();
        await expect(drawer.locator('#chlo-qr-detail')).toBeHidden();
        await drawer.getByRole('button', { name: 'Select', exact: true }).click();
        const check = name => library.getByRole('checkbox', { name, exact: true });
        await check('Select ' + prefix + ' group').check();
        await check('Select ' + prefix + ' single').check();
        await library.getByRole('button', { name: 'Show replies in ' + prefix + ' mixed' }).click();
        await check('Select Remove me').check();
        await library.getByRole('button', { name: 'Hide replies in ' + prefix + ' mixed' }).click();
        await expect(check('Select ' + prefix + ' mixed')).toHaveJSProperty('indeterminate', true);
        await search.fill('Remove too');
        await check('Select Remove too').check();
        const remove = drawer.getByRole('button', { name: 'Delete (4)' });
        await remove.click();
        for (const target of [prefix + ' group', prefix + ' single', 'Remove me', 'Remove too']) await expect(dialog).toContainText(target);
        await expect(dialog).not.toContainText('Keep me');
        await dialog.locator('.popup-button-cancel').click();
        await expect(check('Select Remove too')).toBeChecked();
        await remove.click();
        await dialog.locator('.popup-button-ok').click();
        await expect(drawer.getByRole('button', { name: 'Select', exact: true })).toBeVisible();
        await expect(readFile(group)).rejects.toMatchObject({ code: 'ENOENT' });
        await expect(readFile(single)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(JSON.parse(await readFile(mixed, 'utf8')).qrList.map(q => q.label)).toEqual(['Keep me']);
        await openApp(page, width, 844);
        await openDrawer(page);
        await search.fill(prefix);
        await expect(library.locator('[data-qr-set]')).toHaveCount(1);
        await library.getByText(prefix + ' mixed').click();
        await expect(drawer.locator('#chlo-qr-detail')).toContainText('Keep me');
        await expect(drawer.locator('#chlo-qr-detail')).not.toContainText('Remove me');
    });
}

test('trash removes the intended row and refreshes the active set and composer', async ({ page }) => {
    const file = await seedSet('Tools for revision', ['Preserve', 'Discard']);
    const drawer = await openApp(page, 1440, 900);
    await page.evaluate(() => {
        const api = window.quickReplyApi;
        api.settings.config.addSet(api.getSetByName('Tools for revision'));
    });
    const bar = page.locator('#qr--bar');
    await expect(bar).toContainText('Discard');
    await openDrawer(page);
    const library = drawer.locator('#chlo-qr-main-scroll');
    await drawer.getByRole('searchbox').fill('Discard');
    await expect(library).toContainText('1 of 2 replies');
    await library.getByText('Tools for revision').click();
    const detail = drawer.locator('#chlo-qr-detail');
    const dialog = page.locator('dialog[open]');
    await detail.locator('.chlo-qr-trash').click();
    await expect(dialog).toContainText('Discard');
    await expect(dialog).not.toContainText('Preserve');
    await dialog.locator('.popup-button-ok').click();
    await expect(bar).not.toContainText('Discard');
    await expect(bar).toContainText('Preserve');
    expect(JSON.parse(await readFile(file, 'utf8')).qrList.map(q => q.label)).toEqual(['Preserve']);
    await drawer.getByRole('searchbox').fill('Tools for revision');
    await library.locator('.chlo-qr-trash').click();
    await expect(dialog).toContainText('1 reply');
    await page.route('**/api/quick-replies/delete', async route => {
        await page.evaluate(() => {
            window.pendingEdit = window.quickReplyApi.getSetByName('Tools for revision').save();
        });
        await route.continue();
    });
    await dialog.locator('.popup-button-ok').click();
    await expect(detail).toBeHidden();
    await page.evaluate(() => window.pendingEdit);
    await expect(bar).not.toContainText('Preserve');
    await expect(bar).toContainText('Keep it brief');
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
    await drawer.getByRole('button', { name: 'Active sets' }).click();
    await expect(library).not.toContainText('Tools for revision');
    await expect(library).toContainText('Chat Styles');
});

test('changing a batch during confirmation requires reviewing it again', async ({ page }) => {
    const file = await seedSet('In progress', ['Original']);
    const drawer = await openApp(page, 1440, 900);
    await openDrawer(page);
    await drawer.getByRole('searchbox').fill('In progress');
    const library = drawer.locator('#chlo-qr-main-scroll');
    await library.getByText('In progress').click();
    await drawer.getByRole('button', { name: 'Select', exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    await library.getByLabel('Select In progress').check();
    const remove = drawer.getByRole('button', { name: 'Delete (1)' });
    await remove.click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toContainText('1 reply');
    await page.evaluate(async () => {
        const set = window.quickReplyApi.getSetByName('In progress');
        set.addQuickReply({ label: 'New addition', message: 'Keep this' });
        await set.save();
    });
    await dialog.locator('.popup-button-ok').click();
    await expect(library).toContainText('2 replies');
    expect(JSON.parse(await readFile(file, 'utf8')).qrList.map(q => q.label)).toEqual(['Original', 'New addition']);
    await remove.click();
    await expect(dialog).toContainText('2 replies');
    await dialog.locator('.popup-button-cancel').click();
    await drawer.getByRole('button', { name: 'Cancel' }).click();
    await expect(drawer.locator('#chlo-qr-detail')).toContainText('New addition');
});

test('select all is filtered and a failed deletion stays selected for retry', async ({ page }) => {
    const first = await seedSet('Batch Alpha', ['First']);
    const second = await seedSet('Batch Bravo', ['Second']);
    const drawer = await openApp(page, 390, 844);
    await openDrawer(page);
    const library = drawer.locator('#chlo-qr-main-scroll');
    await drawer.getByRole('searchbox').fill('Batch ');
    await drawer.getByRole('button', { name: 'Select', exact: true }).click();
    await drawer.getByRole('button', { name: 'Select all' }).click();
    const dialog = page.locator('dialog[open]');
    await page.route('**/api/quick-replies/delete', route => route.request().postDataJSON().name === 'Batch Bravo'
        ? route.fulfill({ status: 500 }) : route.continue());
    await drawer.getByRole('button', { name: 'Delete (2)' }).click();
    await dialog.locator('.popup-button-ok').click();
    await expect(library.getByText('Batch Alpha')).toHaveCount(0);
    await expect(library.getByLabel('Select Batch Bravo')).toBeChecked();
    await expect(readFile(first)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(JSON.parse(await readFile(second, 'utf8')).name).toBe('Batch Bravo');
    await page.unroute('**/api/quick-replies/delete');
    await drawer.getByRole('button', { name: 'Delete (1)' }).click();
    await dialog.locator('.popup-button-ok').click();
    await expect(library.getByText('Batch Bravo')).toHaveCount(0);
    await drawer.getByRole('searchbox').fill('');
    await expect(library.getByText('Chat Styles')).toBeVisible();
});

test('desktop opens a centered library with a separate detail and no duplicate drawer or composer shortcut', async ({ page }) => {
    const drawer = await openApp(page, 1920, 1000);
    // Measure the artwork without its deliberate cursor parallax.
    await page.locator('.homePause[aria-label="Pause motion"]').click();
    const wallpaper = page.locator('.homeVista');
    const centeredAt = (await wallpaper.boundingBox()).x;
    await openDrawer(page);
    expect((await wallpaper.boundingBox()).x).toBeCloseTo(centeredAt, 0);
    const search = drawer.getByRole('searchbox');
    await search.fill('brief');
    await expect(drawer.getByRole('button', { name: /Private Tools/ })).toHaveCount(0);
    const matchedSet = drawer.getByRole('button', { name: /Chat Styles/ });
    await matchedSet.click();
    await expect(drawer.getByRole('button', { name: /Keep it brief/ })).toBeVisible();
    await expect(drawer.getByRole('button', { name: /Background only/ })).toHaveCount(0);
    await expect(matchedSet).toBeVisible();
    await drawer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(matchedSet).toBeFocused();
    expect((await wallpaper.boundingBox()).x).toBeCloseTo(centeredAt, 0);

    await drawer.getByRole('button', { name: 'Active sets' }).click();
    await expect(drawer.getByRole('checkbox', { name: 'Show buttons for Chat Styles' })).toBeChecked();
    await expect(drawer.getByRole('checkbox', { name: 'Show buttons for Private Tools' })).not.toBeChecked();
    await drawer.getByRole('button', { name: 'This chat' }).click();
    await expect(drawer.getByText('Open a chat to assign sets here.')).toBeVisible();
    await drawer.getByLabel('More Quick Replies actions').click();
    await expect(drawer.getByRole('button', { name: 'Import sets' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Classic drawer' })).toHaveCount(0);
    expect(await page.locator('body').getAttribute('data-legacy-drawer-loaded')).toBeNull();
    await expect(page.getByRole('button', { name: 'Run a quick reply' })).toHaveCount(0);
});

test('deleting a legacy drawer does not bring back its backup or remove the native drawer', async ({ page }) => {
    await openApp(page, 1920, 1000);
    async function discovered() {
        return page.evaluate(async () => (await (await fetch('/api/extensions/discover')).json())
            .filter(entry => /quick-reply|QuickRepliesDrawer|renamed-drawer-backup/i.test(entry.name)));
    }
    expect(await discovered()).toEqual([]);
    const result = await page.evaluate(async () => {
        const { getRequestHeaders } = await import('/script.js');
        const request = async (action, data) => (await fetch(`/api/extensions/${action}`, {
            method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(data),
        })).status;
        return {
            deleted: await request('delete', { extensionName: 'SillyTavern-QuickRepliesDrawer' }),
            install: await request('install', { url: 'https://github.com/LenAnderson/SillyTavern-QuickRepliesDrawer.git' }),
        };
    });
    expect(result).toEqual({ deleted: 200, install: 409 });
    await openApp(page, 1920, 1000);
    expect(await discovered()).toEqual([]);
    await openDrawer(page);
    await expect(page.getByRole('button', { name: /Chat Styles/ })).toBeVisible();
});

test('phone edits one page at a time and keeps the existing Quick Reply buttons', async ({ page }) => {
    const drawer = await openApp(page, 390, 844);
    const composer = page.locator('#send_textarea');
    const quickReplies = page.locator('#qr--bar');
    const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    await openDrawer(page);
    const matchingSet = drawer.getByRole('button', { name: /Chat Styles/ });
    await matchingSet.click();
    await expect(drawer.getByRole('searchbox')).toBeHidden();
    const detailBounds = await drawer.locator('#chlo-qr-detail').boundingBox();
    expect(detailBounds.width).toBeCloseTo((await drawer.boundingBox()).width, 0);
    expect(detailBounds.width).toBeLessThanOrEqual(390 - 44);
    await drawer.getByRole('button', { name: /Keep it brief/ }).click();
    const reply = drawer.getByLabel('Reply text');
    await expect(reply).toHaveValue('Keep the prose brief.');
    await reply.fill('Unsaved draft');
    await drawer.getByRole('button', { name: 'Cancel' }).click();
    await drawer.getByRole('button', { name: /Keep it brief/ }).click();
    await expect(reply).toHaveValue('Keep the prose brief.');
    await reply.fill('Keep the next reply brief.');
    const saved = page.waitForResponse(response => response.url().endsWith('/api/quick-replies/save') && response.ok(), { timeout: 5000 });
    await drawer.getByRole('button', { name: 'Save reply' }).click();
    await saved;
    await drawer.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(matchingSet).toBeFocused();
    await returnToComposer(page, drawer);
    await expect(composer).toHaveValue('');

    await expect(quickReplies.getByRole('button')).toHaveCount(1);
    const barToggle = page.locator('#qr_toggle_button');
    await barToggle.click();
    await expect(quickReplies).toBeHidden();
    await expect(barToggle).toHaveAccessibleName('Show composer shortcuts');
    await barToggle.click();
    await quickReplies.getByRole('button', { name: 'Keep it brief' }).click();
    await expect(composer).toHaveValue('Keep the next reply brief. ');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(documentWidth);
});

test('installed add-ons see the live native Quick Reply store through their original module URLs', async ({ page }) => {
    await openApp(page, 1280, 900);
    const result = await page.evaluate(async () => {
        const old = '/scripts/extensions/quick-reply';
        const current = '/scripts/chlolirium/quick-replies';
        const [legacy, native, oldSets, newSets] = await Promise.all([
            import(old + '/index.js'), import(current + '/engine.js'),
            import(old + '/src/QuickReplySet.js'), import(current + '/src/QuickReplySet.js'),
        ]);
        const pairs = [
            [old + '/html/qrEditor.html', current + '/html/qrEditor.html'],
            [old + '/style.css', current + '/editor.css'],
            ['/css/mobile-styles.css', '/design/mobile-styles.css'],
        ];
        const equalAssets = await Promise.all(pairs.map(async paths => {
            const [a, b] = await Promise.all(paths.map(url => fetch(url)));
            return a.ok && b.ok && (await a.text()) === (await b.text());
        }));
        return {
            sameApi: Boolean(native.quickReplyApi) && legacy.quickReplyApi === native.quickReplyApi,
            sameSets: oldSets.QuickReplySet === newSets.QuickReplySet && oldSets.QuickReplySet.list.some(set => set.name === 'Chat Styles'),
            equalAssets,
        };
    });
    expect(result).toEqual({ sameApi: true, sameSets: true, equalAssets: [true, true, true] });
});

test('one chevron folds the guided shortcuts and multiple reply sets without losing the draft', async ({ page }) => {
    const labels = ['Status', 'Prefill', 'Style', 'Enhance', 'Output', 'Format', 'Chat Styles'];
    const guidedKey = 'GuidedGenerations-Extension';
    await page.route('**/api/settings/get', async route => {
        const response = await route.fetch();
        const data = await response.json();
        const settings = JSON.parse(data.settings);
        settings.extension_settings[guidedKey] = { integrateQrBar: true, showGuidedToolsMenu: true, showImpersonate1stPerson: true, showSimpleSendButton: false };
        const names = ['Menus', 'More menus'];
        settings.extension_settings.quickReplyV2 = {
            isEnabled: true, isBarCollapsed: true, showPopoutButton: false,
            config: { setList: names.map(set => ({ set, isVisible: true })) },
        };
        data.quickReplyPresets.push(...names.map((name, index) => ({
            version: 2, name, disableSend: true,
            qrList: (index ? labels.slice(-1) : labels.slice(0, -1)).map((label, i) => ({
                id: i + 1, label, message: label, icon: 'fa-message', showLabel: true, contextList: [{ set: 'Private Tools' }],
            })),
        })));
        await route.fulfill({ response, json: { ...data, settings: JSON.stringify(settings) } });
    });
    await openApp(page, 1920, 1000);
    const toggle = page.locator('#qr_toggle_button');
    const replies = page.locator('#qr--bar');
    const guided = page.locator('.chlo-gg-shortcuts');
    const group = page.getByRole('group', { name: 'Guided Generations menus' });
    const guides = group.getByRole('button', { name: 'Persistent Guides' });
    const tools = group.getByRole('button', { name: 'Guided Generations Tools' });
    const draft = page.locator('#send_textarea');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(replies).toBeHidden();
    await expect(guided).toBeHidden();
    await draft.click();
    await draft.fill('Keep my draft');
    await expect(draft).toHaveValue('Keep my draft');
    await toggle.click();
    await expect(guided.getByRole('button', { name: /Impersonate/ })).toBeVisible();
    await expect(guided.getByRole('button', { name: 'Simple Send' })).toBeHidden();

    const rail = page.locator('#rn-left-rail [data-rn-key="extensions"]');
    await rail.click();
    await page.locator('#chlo-guided-generations-settings').click();
    const dialog = page.locator('#chlo-guided-generations');
    await dialog.getByText('Composer shortcuts', { exact: true }).click();
    await dialog.getByRole('button', { name: 'Use only these three' }).click();
    await page.locator('#chlo-extensions-close-inspector').click();
    const actions = guided.locator('[data-shortcut]:visible');
    await expect(guides).toBeVisible();
    expect(await actions.evaluateAll(buttons => buttons.map(b => b.title))).toEqual(['Simple Send', 'Guided Swipe', 'Guided Response']);
    await expect(replies.locator('.qr--button-label')).toHaveText(labels);
    const menus = replies.locator('.qr--button');
    const tops = await menus.evaluateAll(buttons => buttons.map(b => b.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    async function checkOrder() {
        const [book, bookmark, bar, buttons] = await Promise.all([guides, tools, replies, guided].map(item => item.boundingBox()));
        expect(book.x + book.width).toBeLessThanOrEqual(bookmark.x);
        expect(bookmark.x + bookmark.width).toBeLessThan(bar.x);
        expect(bar.x + bar.width).toBeLessThan(buttons.x);
        await expect(group).toHaveCSS('border-inline-end-width', '1px');
        await expect(guided).toHaveCSS('border-inline-start-width', '1px');
    }
    await checkOrder();
    expect((await page.locator('#chlo-composer-shortcuts').boundingBox()).height).toBeLessThan(42);
    await menus.last().locator('.qr--button-expander').click();
    await expect(page.locator('.ctx-menu')).toBeVisible();
    await page.locator('.ctx-blocker').click();
    await expect(page.locator('.ctx-menu')).toBeHidden();
    await expect(draft).toHaveValue('Keep my draft');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(actions.last()).toBeInViewport();
    await checkOrder();
    await menus.last().scrollIntoViewIfNeeded();
    await expect(menus.last()).toBeInViewport();
    await expect(actions.first()).toBeInViewport();
    const saved = page.waitForRequest(request => request.url().endsWith('/api/settings/save')
        && request.postDataJSON().extension_settings.quickReplyV2.isBarCollapsed);
    await toggle.click();
    await expect(guided).toBeHidden();
    await expect(group).toBeHidden();
    await expect(replies).toBeHidden();
    expect((await saved).postDataJSON().extension_settings[guidedKey]).toMatchObject({
        showSimpleSendButton: true, showImpersonate1stPerson: false, integrateQrBar: true,
    });
    await page.evaluate(() => {
        const settings = window.quickReplyApi.settings;
        settings.isEnabled = false;
        settings.save();
    });
    await toggle.click();
    await expect(replies).toHaveCount(0);
    await expect(group).toHaveCSS('border-inline-end-width', '0px');
    await expect(guided).toHaveCSS('border-inline-start-width', '0px');
    await expect(actions).toHaveCount(3);
    await expect(draft).toHaveValue('Keep my draft');

    await openTool(page, 'extensions');
    await page.locator('#chlo-guided-generations-settings').click();
    await dialog.locator('[data-setting="integrateQrBar"]').uncheck();
    await expect(actions).toHaveCount(0);
    await expect(guides).toBeVisible();
    await expect(toggle).toBeVisible();
    await dialog.getByLabel('Show Persistent Guides').uncheck();
    await expect(tools).toBeVisible();
    await dialog.getByLabel('Show Guided Generations Tools').uncheck();
    await expect(group).toBeHidden();
    await expect(guided).toBeHidden();
    await expect(toggle).toBeHidden();
    await expect(page.locator('#chlo-composer-shortcuts')).toBeHidden();
});

async function openMenuApp(page, width, height) {
    const drawer = await openApp(page, width, height);
    // The composer folding test can leave the shared profile collapsed or disabled.
    await page.evaluate(() => {
        const settings = window.quickReplyApi.settings;
        settings.isEnabled = true;
        settings.isBarCollapsed = false;
        settings.save();
    });
    return drawer;
}

for (const width of [1670, 390]) {
    test('build a single style menu from live commands and use it at ' + width, async ({ page }) => {
        test.setTimeout(75000);
        const drawer = await openMenuApp(page, width, 844);
        const editor = drawer.locator('#chlo-qr-detail');
        const name = 'Style menu ' + width;
        const styles = ['Echo', 'Whisper', 'Hush', 'Ripple', 'Tide'];
        const file = path.join(dataRoot, 'default-user', 'QuickReplies', name + '.json');
        await openDrawer(page);
        await drawer.getByRole('button', { name: 'New set' }).click();
        await editor.getByLabel('Name', { exact: true }).fill(name);
        await editor.getByLabel('Display', { exact: true }).selectOption('global');
        await editor.getByLabel('Show active selection').check();
        await editor.getByRole('button', { name: 'Choose icon' }).click();
        const picker = page.locator('.chlo-qr-picker');
        await expect(picker.locator('.fa-solid')).toHaveCount(0);
        await expect(picker.getByText('Lucide')).toBeVisible();
        await expect(picker.getByText('Custom SVGs')).toBeVisible();
        await picker.locator('input').fill('world info');
        await picker.getByRole('button', { name: 'world info' }).click();
        await expect(picker).toHaveCount(0);
        await editor.getByRole('button', { name: 'Add item', exact: true }).click();
        await editor.getByLabel('Search commands').fill('style');
        for (const style of styles) {
            await editor.getByRole('checkbox', { name: '/' + style.toLowerCase() + 'style', exact: true }).check();
        }
        await editor.getByLabel('Search commands').fill('whisper');
        await editor.getByRole('button', { name: 'Add 5 items' }).click();
        await expect(editor.getByLabel('Button label')).toHaveCount(5);
        const tools = editor.locator('.chlo-qr-tools summary').first();
        await tools.click();
        const actions = editor.locator('.chlo-qr-set-options').first();
        expect((await actions.boundingBox()).width).toBeGreaterThan(240);
        await tools.click();
        await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(await editor.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThan(2);
        await editor.getByRole('button', { name: 'Save set' }).click();
        const bar = page.locator('#qr--bar .chlo-qr-trigger').last();
        await expect(bar).toBeAttached();
        const saved = JSON.parse(await readFile(file, 'utf8'));
        expect(saved.presentation).toMatchObject({ layout: 'menu', icon: 'cl-svg-world-info', showActive: true });
        expect(saved.qrList.map(reply => reply.label)).toEqual(styles);
        expect(saved.qrList.map(reply => reply.message)).toEqual(styles.map(label => '/' + label.toLowerCase() + 'style'));
        expect(new Set(saved.qrList.map(item => item.id)).size).toBe(5);
        await editor.getByRole('button', { name: 'Back' }).click();
        await returnToComposer(page, drawer);
        await page.locator('#send_textarea').fill('Keep this draft');
        await bar.locator('button').click();
        await page.getByRole('menuitem', { name: 'Whisper' }).click();
        await expect(page.locator('#chat_display')).toHaveValue('4');
        await expect(bar).toHaveText('Whisper');
        await expect(page.locator('#send_textarea')).toHaveValue('Keep this draft');
        await bar.locator('button').click();
        await expect(page.getByRole('menuitem', { name: 'Whisper' })).toHaveAttribute('aria-current', 'true');
        await page.keyboard.press('Escape');
        await expect(page.locator('.chlo-qr-dropdown')).toHaveCount(0);
        await page.evaluate(() => {
            const select = document.getElementById('chat_display');
            select.value = '3';
            select.dispatchEvent(new Event('change'));
        });
        await expect(bar).toHaveText('Echo');
        await expect.poll(() => page.evaluate(name => window.quickReplyApi.settings.config.setList.some(link => link.set.name === name), name)).toBe(true);
        await openApp(page, width, 844);
        expect(await page.evaluate(name => window.quickReplyApi.settings.config.setList.some(link => link.set.name === name), name)).toBe(true);
        await expect(bar.locator('.chlo-qr-glyph').first()).toHaveAttribute('style', /world-info\.svg/);
    });
}

test('existing linked replies retain IDs, chains, hidden actions and advanced icon editing', async ({ page }) => {
    test.setTimeout(75000);
    const name = 'Nested styles';
    const file = path.join(dataRoot, 'default-user', 'QuickReplies', name + '.json');
    const original = {
        version: 2, name, idIndex: 12, injectInput: false, onlyBorderColor: true, color: '#b99898',
        qrList: [
            { id: 8, label: 'Styles', title: 'Style picker', icon: 'fa-message', showLabel: true, message: '', contextList: [{ set: 'Private Tools', isChained: true }] },
            { id: 12, label: 'Helper', isHidden: true, automationId: 'private-test', executeBeforeGeneration: true, message: '/pass value' },
        ],
    };
    await writeFile(file, JSON.stringify(original));
    const drawer = await openMenuApp(page, 1440, 900);
    await page.evaluate(name => {
        const api = window.quickReplyApi;
        window.originalReply = api.getSetByName(name).qrList[0];
        api.settings.config.addSet(api.getSetByName(name));
    }, name);
    const bar = page.locator('#qr--bar');
    await bar.getByRole('button', { name: 'Styles' }).click();
    await page.getByRole('menuitem', { name: 'Invisible assignment' }).click();
    await expect(page.locator('#send_textarea')).toHaveValue('Do not show this by default. ');
    await openDrawer(page);
    await drawer.getByText(name, { exact: true }).click();
    const editor = drawer.locator('#chlo-qr-detail');
    await editor.getByLabel('Layout').selectOption('menu');
    await editor.getByRole('button', { name: 'Save set' }).click();
    await expect(bar.locator('.chlo-qr-trigger').filter({ hasText: name })).toBeVisible();
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved).toMatchObject(original);
    expect(await page.evaluate(name => window.quickReplyApi.getSetByName(name).qrList[0] === window.originalReply, name)).toBe(true);
    await editor.locator('.chlo-qr-tools summary').first().click();
    await editor.getByRole('button', { name: 'Advanced editor' }).click();
    await expect(page.locator('#qr--modal-message')).toBeVisible();
    await expect(page.locator('#qr--autoExec')).toBeVisible();
    const modal = page.locator('#qr--modalEditor');
    await modal.evaluate(el => el.classList.add('qr--isExecuting'));
    await expect(page.locator('#qr--autoExec')).toBeHidden();
    await modal.evaluate(el => el.classList.remove('qr--isExecuting'));
    await expect(page.locator('#qr--autoExec')).toBeVisible();
    await expect(page.locator('#qr--ctxEditor .qr--ctxItem')).toHaveCount(1);
    await page.locator('#qr--modal-icon').click();
    const picker = page.locator('.chlo-qr-picker');
    await picker.locator('input').fill('moon');
    const changed = page.waitForResponse(response => response.url().endsWith('/api/quick-replies/save') && response.ok());
    await picker.getByRole('button', { name: 'moon', exact: true }).click();
    await changed;
    expect(JSON.parse(await readFile(file, 'utf8')).qrList[0].icon).toBe('cl-icon-moon');
    await page.locator('dialog[open] .popup-button-ok').click();
    await bar.getByRole('button', { name }).click();
    await expect(page.getByRole('menuitem', { name: 'Helper' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Styles' }).click();
    await expect(page.getByRole('menuitem', { name: 'Invisible assignment' })).toBeVisible();
});

test('draft edits survive a failed save, and layout changes keep the same script and ID', async ({ page }) => {
    test.setTimeout(70000);
    const name = 'Script tools';
    const file = await seedSet(name, ['First', 'Second']);
    const drawer = await openMenuApp(page, 1440, 900);
    const editor = drawer.locator('#chlo-qr-detail');
    await openDrawer(page);
    await drawer.getByText(name, { exact: true }).click();
    await editor.getByLabel('Layout').selectOption('split');
    await editor.getByLabel('Display').selectOption('global');
    await editor.getByText('Advanced settings', { exact: true }).click();
    await editor.getByLabel('Insert text without sending').uncheck();
    await editor.getByRole('button', { name: 'Add item', exact: true }).click();
    await editor.getByRole('button', { name: 'Script', exact: true }).click();
    await editor.getByLabel('Button label').fill('Return a value');
    const script = '/pass first |\n/pass second';
    await editor.getByLabel('STscript').fill(script);
    await editor.getByRole('button', { name: 'Add item', exact: true }).click();
    await editor.getByLabel('Default action').selectOption({ label: 'Return a value' });
    await editor.locator('.chlo-qr-tools summary').last().click();
    await editor.getByRole('button', { name: 'Move up' }).click();
    const save = editor.getByRole('button', { name: 'Save set' });
    await page.route('**/api/quick-replies/save', route => route.fulfill({ status: 500 }), { times: 1 });
    await save.click();
    await expect(page.locator('.toast-error')).toBeVisible();
    expect(JSON.parse(await readFile(file, 'utf8')).qrList).toHaveLength(2);
    await expect(editor.getByLabel('Button label').nth(1)).toHaveValue('Return a value');
    await save.click();
    const bar = page.locator('#qr--bar');
    await expect(bar.getByRole('button', { name: 'Return a value' })).toBeVisible();
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.qrList.map(reply => reply.id)).toEqual([1, 3, 2]);
    expect(saved.qrList[1].message).toBe(script);
    expect(await page.evaluate(() => window.executeQuickReplyByName('Script tools.Return a value'))).toBe('second');
    await editor.getByLabel('Layout').selectOption('hidden');
    await save.click();
    await expect(bar.getByRole('button', { name: 'Return a value' })).toHaveCount(0);
    expect(await page.evaluate(() => window.executeQuickReplyByName('Script tools.Return a value'))).toBe('second');
});

test('text and linked submenus work together and a duplicate survives reload', async ({ page }) => {
    test.setTimeout(65000);
    const drawer = await openMenuApp(page, 1670, 900);
    const editor = drawer.locator('#chlo-qr-detail');
    const button = name => editor.getByRole('button', { name, exact: true });
    const add = button('Add item');
    await openDrawer(page);
    await drawer.getByRole('button', { name: 'New set' }).click();
    await editor.getByLabel('Name', { exact: true }).fill('Draft snippets');
    await editor.getByLabel('Display').selectOption('global');
    await editor.getByText('Advanced settings', { exact: true }).click();
    await editor.getByLabel('Insert text without sending').check();
    await add.click();
    await button('Text').click();
    await editor.getByLabel('Button label').fill('Opening');
    await editor.getByLabel('Reply text').fill('It stopped raining.');
    await add.click();
    await add.click();
    await button('Submenu').click();
    await editor.getByLabel('Linked set').selectOption('Private Tools');
    await editor.getByLabel('Button label').fill('More choices');
    await add.click();
    await button('Save set').click();

    const trigger = page.locator('#qr--bar').getByRole('button', { name: 'Draft snippets' });
    await trigger.click();
    await page.getByRole('menuitem', { name: 'Opening' }).click();
    await expect(page.locator('#send_textarea')).toHaveValue('It stopped raining. ');
    await trigger.click();
    await page.getByRole('menuitem', { name: 'More choices' }).click();
    await page.getByRole('menuitem', { name: 'Invisible assignment' }).click();
    await expect(page.locator('#send_textarea')).toHaveValue('Do not show this by default. ');

    await editor.getByLabel('Button label').first().fill('Discard me');
    await button('Cancel').click();
    await drawer.locator('#chlo-qr-main-scroll').getByText('Draft snippets', { exact: true }).click();
    await expect(editor.getByLabel('Button label').first()).toHaveValue('Opening');
    await editor.locator('.chlo-qr-set-more summary').click();
    await button('Duplicate set').click();
    await page.locator('dialog[open] .popup-button-ok').click();
    await expect(drawer.getByText('Draft snippets (Copy)', { exact: true })).toBeVisible();
    await openApp(page, 1670, 900);
    expect(await page.evaluate(() => {
        const get = name => window.quickReplyApi.getSetByName(name);
        return ['Draft snippets', 'Draft snippets (Copy)'].map(name => {
            const set = get(name);
            return [set.presentation.layout, set.qrList[0].label, set.qrList[1].contextList[0].set === get('Private Tools')];
        });
    })).toEqual([['menu', 'Opening', true], ['menu', 'Opening', true]]);
});

async function guidedMenuSettings(page) {
    await openTool(page, 'extensions');
    await page.locator('#chlo-guided-generations-settings').click();
    const settings = page.locator('.chlo-gg-menus');
    await expect(settings).toBeVisible();
    return settings;
}

async function closeGuidedSettings(page) {
    await page.locator('#chlo-extensions-close-inspector').click();
    if (page.viewportSize().width <= 1000) await dismissTool(page);
}

for (const width of [1440, 390]) {
    test('Guided menus follow the shortcut arrow and preserve guides and drafts at ' + width, async ({ page }) => {
        test.setTimeout(90000);
        const key = 'GuidedGenerations-Extension';
        // Start with a pre-menu profile and a collapsed Quick Replies row.
        await page.route('**/api/settings/get', async route => {
            const response = await route.fetch();
            const data = await response.json();
            const settings = JSON.parse(data.settings);
            settings.extension_settings[key] = { integrateQrBar: false, depthPromptState: 7 };
            settings.extension_settings.quickReplyV2.isEnabled = width === 1440;
            settings.extension_settings.quickReplyV2.isBarCollapsed = true;
            await route.fulfill({ response, json: { ...data, settings: JSON.stringify(settings) } });
        }, { times: 1 });
        await openApp(page, width, 844);
        await openDefaultChat(page);
        const button = page.locator('#chlo-gg-guides-button');
        const badge = button.locator('.chlo-gg-count');
        const tools = page.locator('#chlo-gg-tools-button');
        const menu = page.locator('#chlo-gg-guides-menu');
        const draft = page.locator('#send_textarea');
        const run = script => page.evaluate(script => SillyTavern.getContext().executeSlashCommandsWithOptions(script), script);
        const row = page.locator('#chlo-composer-shortcuts');
        const toggle = page.locator('#qr_toggle_button');
        await expect(row).toBeHidden();
        await expect(button).toBeHidden();
        await expect(toggle).toHaveAccessibleName('Show composer shortcuts');
        await toggle.click();
        await expect(row.locator('#chlo-gg-guides-button')).toBeVisible();
        await expect(badge).toBeVisible();
        await expect(tools).toBeHidden();
        await expect(badge).toHaveText('0');
        await draft.fill('Still writing');
        await button.click();
        await expect(menu).toBeVisible();
        await expect(menu.getByText('Edit guides')).toBeInViewport();
        const menuBox = await menu.boundingBox();
        expect(menuBox.y + menuBox.height).toBeLessThanOrEqual((await page.locator('#send_form').boundingBox()).y);
        await menu.getByRole('button', { name: 'Custom guide', exact: true }).click();
        await expect(page.locator('#editGuidesPopup')).toBeVisible();
        await page.locator('#newGuideName').fill('scene');
        await page.locator('#createGuideButton').click();
        await page.locator('#editGuideTextarea').fill('The door is open.');
        await page.locator('#editGuideSaveButton').click();
        await expect(badge).toHaveText('1');
        await run('/inject id=unrelated position=chat Keep me | /inject id=rules position=chat Rule | /inject id=thinking position=none Disabled');
        await expect(badge).toHaveText('2');
        await button.click();
        await expect(menu).toBeVisible();
        await toggle.click();
        await expect(menu).toBeHidden();
        await expect(button).toBeHidden();
        await expect(badge).toBeHidden();
        await expect(draft).toHaveValue('Still writing');
        await run('/flushinject rules');
        await toggle.click();
        await expect(badge).toHaveText('1');
        await run('/inject id=rules position=chat Rule');
        await expect(badge).toHaveText('2');
        await button.press('Enter');
        await expect(menu.getByRole('button').first()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(button).toBeFocused();
        await expect(menu).toBeHidden();
        await button.click();
        await menu.getByText('Show guides').click();
        const list = page.locator('.chlo-gg-guide-list');
        await expect(list).toContainText('The door is open.');
        await expect(list).toContainText('Inactive');
        await expect(list).not.toContainText('Keep me');
        await page.locator('dialog[open] .popup-button-ok').click();
        await button.click();
        await menu.getByText('Edit guides').click();
        await expect(page.locator('#editGuideSelect')).not.toContainText('unrelated');
        await page.locator('#editGuideSelect').selectOption({ label: 'rules' });
        await page.locator('#editGuidePosition').selectOption({ label: 'Inactive' });
        await page.locator('#editGuideSaveButton').click();
        await expect(badge).toHaveText('1');

        const settings = await guidedMenuSettings(page);
        const count = settings.getByLabel('Show active guide count');
        await count.uncheck();
        await expect(badge).toBeHidden();
        await settings.getByLabel('Show Guided Generations Tools').check();
        await settings.getByLabel('Show Persistent Guides').uncheck();
        await expect(count).toBeDisabled();
        await expect(button).toBeHidden();
        await expect(tools).toBeVisible();
        await settings.getByLabel('Show Persistent Guides').check();
        await expect(count).not.toBeChecked();
        await count.check();
        await closeGuidedSettings(page);
        await expect(badge).toHaveText('1');
        await expect(draft).toHaveValue('Still writing');
        await button.click();
        await tools.click();
        await expect(menu).toBeHidden();
        const toolsMenu = page.locator('#chlo-gg-tools-menu');
        await expect(toolsMenu).toBeVisible();
        await toggle.click();
        await expect(toolsMenu).toBeHidden();
        await expect(button).toBeHidden();
        await expect(tools).toBeHidden();
        await toggle.click();
        await expect(row.locator('#chlo-gg-tools-button')).toBeVisible();
        await tools.click();
        await toolsMenu.getByText('Clear Input').click();
        await expect(draft).toHaveValue('');
        await tools.click();
        await toolsMenu.getByText('Recover Input').click();
        await expect(draft).toHaveValue('Still writing');

        // Switch to a different saved chat and back. Neither its guides nor its menu state should leak.
        const { original, avatar } = await page.evaluate(async () => {
            const ctx = SillyTavern.getContext();
            await ctx.saveMetadata();
            return { original: ctx.chatId, avatar: ctx.characters[ctx.characterId].avatar };
        });
        const other = 'No guides ' + width;
        await writeFile(path.join(dataRoot, 'default-user/chats', path.parse(avatar).name, other + '.jsonl'), [
            { chat_metadata: { integrity: 'other-chat' } }, { name: 'Seraphina', mes: 'A new story.' },
        ].map(row => JSON.stringify(row)).join('\n'));
        const switchChat = name => page.evaluate(file => SillyTavern.getContext().openCharacterChat(file), name);
        await button.click();
        await switchChat(other);
        await expect(menu).toBeHidden();
        await expect(badge).toHaveText('0');
        await switchChat(original);
        await expect(badge).toHaveText('1');
        await button.click();
        await menu.getByText('Flush guides').click();
        const popup = page.locator('dialog.popup[open]').filter({ hasText: 'Remove a persistent guide' });
        await expect(popup.locator('select')).not.toContainText('unrelated');
        await popup.locator('select').selectOption({ label: 'All persistent guides' });
        await popup.locator('.popup-button-ok').click();
        await expect(badge).toHaveText('0');
        expect(await page.evaluate(() => Object.keys(SillyTavern.getContext().chatMetadata.script_injects))).toEqual(['unrelated']);
        await run('/flushinject unrelated');
        const saved = await guidedMenuSettings(page);
        await saved.getByLabel('Show Persistent Guides').uncheck();
        await closeGuidedSettings(page);
        await toggle.click();
        await expect.poll(async () => JSON.parse(await readFile(path.join(dataRoot, 'default-user/settings.json'), 'utf8')).extension_settings).toMatchObject({
            [key]: { depthPromptState: 7, showGuidedToolsMenu: true, showPersistentGuidesMenu: false, showGuideCount: true, integrateQrBar: false },
            quickReplyV2: { isBarCollapsed: true },
        });
        await openApp(page, width, 844);
        await expect(tools).toBeHidden();
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await toggle.click();
        await expect(button).toBeHidden();
        await expect(tools).toBeVisible();
    });
}
