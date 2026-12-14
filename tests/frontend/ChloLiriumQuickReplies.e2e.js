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
    return page.locator('#chlo-quick-replies-drawer');
}

async function openDrawer(page) {
    await page.locator('#rn-left-rail [data-rn-key="quickreplies"]:visible, #chlo-quick-replies-button > .drawer-toggle:visible').click();
    await expect(page.locator('#chlo-quick-replies-drawer')).toBeVisible();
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
        await library.locator('.chlo-qr-trash').first().click();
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
    const chat = page.locator('#sheld');
    const centeredAt = (await chat.boundingBox()).x;
    await openDrawer(page);
    expect((await chat.boundingBox()).x).toBeCloseTo(centeredAt, 0);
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
    expect((await chat.boundingBox()).x).toBeCloseTo(centeredAt, 0);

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
    expect(detailBounds.width).toBeCloseTo(390, 0);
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
    await drawer.getByRole('button', { name: 'Close Quick Replies', exact: true }).click();
    await expect(drawer).toBeHidden();
    await expect(composer).toHaveValue('');

    await expect(quickReplies.getByRole('button')).toHaveCount(1);
    const barToggle = page.locator('#qr_toggle_button');
    await barToggle.click();
    await expect(quickReplies).toBeHidden();
    await expect(barToggle).toHaveAccessibleName('Show Quick Reply buttons');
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
        settings.extension_settings[guidedKey] = { integrateQrBar: true, showImpersonate1stPerson: true, showSimpleSendButton: false };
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
    const actions = guided.getByRole('button');
    expect(await actions.evaluateAll(buttons => buttons.map(b => b.title))).toEqual(['Simple Send', 'Guided Swipe', 'Guided Response']);
    await expect(replies.locator('.qr--button-label')).toHaveText(labels);
    const menus = replies.locator('.qr--button');
    const tops = await menus.evaluateAll(buttons => buttons.map(b => b.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    expect((await guided.boundingBox()).x).toBeGreaterThan((await menus.last().boundingBox()).x);
    expect((await page.locator('#chlo-composer-shortcuts').boundingBox()).height).toBeLessThan(42);
    await menus.last().locator('.qr--button-expander').click();
    await expect(page.locator('.ctx-menu')).toBeVisible();
    await page.locator('.ctx-blocker').click();
    await expect(page.locator('.ctx-menu')).toBeHidden();
    await expect(draft).toHaveValue('Keep my draft');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(actions.last()).toBeInViewport();
    await menus.last().scrollIntoViewIfNeeded();
    await expect(menus.last()).toBeInViewport();
    await expect(actions.first()).toBeInViewport();
    const saved = page.waitForRequest(request => request.url().endsWith('/api/settings/save')
        && request.postDataJSON().extension_settings.quickReplyV2.isBarCollapsed);
    await toggle.click();
    await expect(guided).toBeHidden();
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
    await expect(actions).toHaveCount(3);
    await expect(draft).toHaveValue('Keep my draft');

    await page.locator('#extensions-settings-button > .drawer-toggle').click();
    await page.locator('#chlo-guided-generations-settings').click();
    await dialog.locator('[data-setting="integrateQrBar"]').uncheck();
    await expect(guided).toBeHidden();
    await expect(toggle).toBeHidden();
    await expect(page.locator('#chlo-composer-shortcuts')).toBeHidden();
});
