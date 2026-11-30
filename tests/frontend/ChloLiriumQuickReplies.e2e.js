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
    const fixture = path.join(user, 'extensions', 'classic-fixture');
    await mkdir(fixture, { recursive: true });
    await writeFile(path.join(fixture, 'manifest.json'), JSON.stringify({ display_name: 'Classic drawer fixture', js: 'index.js', loading_order: 90 }));
    await writeFile(path.join(fixture, 'index.js'), `
        const drawer = document.createElement('div');
        drawer.id = 'stqrd--qrDrawer';
        drawer.innerHTML = '<div class="drawer-toggle"><i class="drawer-icon closedIcon"></i></div><div id="stqrd--drawer-v2" class="drawer-content closedDrawer">Classic quick replies</div>';
        document.querySelector('#chlo-quick-replies-button').after(drawer);
    `);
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
    const rail = page.locator('#rn-left-rail [data-rn-key="quickreplies"]');
    await rail.click();
    await expect(page.locator('#chlo-quick-replies-drawer')).toBeVisible();
}

test('desktop opens a centered library with a separate detail, and can open the installed classic drawer', async ({ page }) => {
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
    await drawer.getByRole('button', { name: 'Classic drawer' }).click();
    await expect(page.locator('#stqrd--drawer-v2')).toHaveClass(/openDrawer/);
});

test('desktop keeps the composer launcher docked above the input', async ({ page }) => {
    await openApp(page, 1920, 1000);
    const composer = page.locator('#send_form');
    const launch = page.getByRole('button', { name: 'Run a quick reply' });
    const sheet = page.getByRole('dialog', { name: 'Quick Replies' });
    await launch.click();
    const bounds = await sheet.boundingBox();
    const formBounds = await composer.boundingBox();
    expect(bounds.x).toBeCloseTo(formBounds.x, 0);
    expect(bounds.y + bounds.height).toBeLessThan(formBounds.y);
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(launch).toBeFocused();
});

test('phone shows one management page at a time and runs only explicitly selected visible replies', async ({ page }) => {
    const drawer = await openApp(page, 390, 844);
    const composer = page.locator('#send_textarea');
    const launch = page.getByRole('button', { name: 'Run a quick reply' });
    const sheet = page.getByRole('dialog', { name: 'Quick Replies' });
    const documentWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    await composer.pressSequentially('Draft stays here');
    await expect(composer).toHaveValue('Draft stays here');
    await launch.click();
    await expect(sheet).toBeVisible();
    const sheetBounds = await sheet.boundingBox();
    expect(sheetBounds.width).toBeCloseTo(390, 0);
    expect(sheetBounds.y + sheetBounds.height).toBeCloseTo(844, 0);
    await expect(sheet.getByRole('combobox').locator('option')).toHaveText(['Chat Styles']);
    await expect(sheet.getByRole('button', { name: 'Run Background only' })).toHaveCount(0);
    await expect(composer).toHaveValue('Draft stays here');

    await sheet.getByRole('button', { name: 'Manage sets' }).click();
    await expect(sheet).toBeHidden();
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
    await expect(composer).toHaveValue('Draft stays here');

    await launch.click();
    await sheet.getByRole('button', { name: 'Run Keep it brief' }).click();
    await expect(sheet).toBeHidden();
    await expect(composer).toHaveValue('Keep the next reply brief. ');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(documentWidth);
});
