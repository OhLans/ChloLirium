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
