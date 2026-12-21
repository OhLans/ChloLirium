const baseURL = process.env.ST_BASE_URL || process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:8000';

export const testSetup = {
    /**
     * Navigates to the home page without waiting for SillyTavern to load.
     * @param {Object} params
     * @param {import('@playwright/test').Page} params.page
     */
    goST: async ({ page }) => {
        await page.goto('/');
    },

    /**
     * Waits for SillyTavern to fully load by navigating to the home page and waiting for the preloader to disappear.
     * @param {Object} params
     * @param {import('@playwright/test').Page} params.page
     */
    awaitST: async ({ page }) => {
        await page.goto('/');
        if (await testSetup.isLoginPage({ page })) {
            // eslint-disable-next-line playwright/no-networkidle
            await page.waitForLoadState('networkidle');
            // Try accounts from last to first: clicking a password-protected account stays on the login page
            const userSelects = page.locator('#userList .userSelect');
            const userCount = await userSelects.count();
            for (let i = userCount - 1; i >= 0; i--) {
                await userSelects.nth(i).click();
                const loggedIn = await page
                    .waitForURL(url => url.toString().startsWith(baseURL) && url.pathname !== '/login', { timeout: 3000 })
                    .then(() => true, () => false);
                if (loggedIn) {
                    break;
                }
            }
            if (await testSetup.isLoginPage({ page })) {
                throw new Error('Could not log into any account without a password.');
            }
        }
        await page.waitForFunction('document.getElementById("preloader") === null', { timeout: 0 });
    },

    /**
     * Checks if the current page is the login page by looking for a body element with the class 'login'.
     * @param {Object} params
     * @param {import('@playwright/test').Page} params.page
     */
    isLoginPage: async ({ page }) => {
        return await page.locator('body.login').count() > 0;
    },
};

/** Exercise chat docking in a conversation. On Home the same drawers overlay the Journal. */
export async function openDefaultChat(page) {
    await page.evaluate(async () => {
        const ctx = SillyTavern.getContext();
        await ctx.selectCharacterById(ctx.characters.findIndex(c => c.name === 'Seraphina'), { switchMenu: false });
    });
    await page.locator('#chat > .mes').first().waitFor();
    await page.locator('.chlo-transition').waitFor({ state: 'detached' });
}

/** Open the real composer on the Journal when a test needs its chat tools. */
export async function showMessageBar(page) {
    await page.locator('#preloader').waitFor({ state: 'detached' });
    if (await page.locator('#form_sheld').isHidden()) {
        await openJournalOptions(page);
        await page.getByRole('button', { name: 'Show message bar' }).click();
    }
    await page.locator('#send_form').waitFor({ state: 'visible' });
}

export async function openJournalOptions(page) {
    if (page.viewportSize().width > 1000) return page.locator('.homeBrand').click();
    await page.locator('.cm-menu').click();
    await page.locator('#cm-sidebar').getByRole('button', { name: 'Journal options' }).click();
}

/** Exercise the visible route, including the second page and collapsed tray. */
export async function openTool(page, key) {
    if (page.viewportSize().width > 1000) return page.locator(`[data-rn-key="${key}"]`).click();
    if (await page.locator('body.cm-drawer').count()) await dismissTool(page);
    await page.locator('.cm-brand').click();
    if (await page.locator('#chlo-mobile.cm-single').count()) await page.locator('.cm-rows').click();
    const tile = page.locator(`.cm-track [data-tool="${key}"]`);
    if (await tile.locator('..').getAttribute('inert') !== null) await page.locator('.cm-tabs button').nth(1).click();
    await tile.click();
}

export async function dismissTool(page) {
    const { width, height } = page.viewportSize();
    await page.mouse.click(width - 15, Math.round(height / 2));
    await page.locator('.cm-dismiss').waitFor({ state: 'hidden' });
}
