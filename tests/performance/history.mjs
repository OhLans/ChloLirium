import { measureStartup } from './startup.mjs';

// Match the glass profile used for the Journal transition measurements.
export function configureHistory(settings) {
    Object.assign(settings.power_user, {
        chat_truncation: 100, fast_ui_mode: false, chat_display: 3,
        chat_appearance: { surface: { 3: 'cards' } }, blur_strength: 8,
        blur_tint_color: 'rgba(41, 39, 38, 0.6)', bot_mes_blur_tint_color: 'rgba(52, 48, 44, 0.22)',
        user_mes_blur_tint_color: 'rgba(62, 54, 51, 0.2)',
    });
    settings.extension_settings.SillyTavernMoonlitEchoesTheme = {
        customTopBarColor: 'rgba(32, 31, 30, 0.64)', sheldBackgroundColor: 'rgba(38, 36, 34, 0.68)',
        sheldBlurStrength: 12, mobileSheldBlurStrength: 3,
    };
}

export async function measureHistory(page, url, windowed) {
    await measureStartup(page, url);
    await page.evaluate(async () => {
        document.querySelectorAll('dialog[open] .popup-button-ok').forEach(button => button.click());
        const app = await import('/script.js');
        await app.getCharacters();
        const id = app.characters.findIndex(c => c.avatar === 'Archive-0.png');
        if (id < 0) throw Error('Missing fixture character');
        await app.unshallowCharacter(String(id));
        await app.updateRemoteChatName(id, 'Chapter-0');
        await document.fonts.ready;
    });
    await page.locator('.recentChat[data-file="Chapter-0"]').first().waitFor({ state: 'attached' });
    const samples = await page.evaluate(async enabled => {
        const app = await import('/script.js');
        const chat = document.getElementById('chat');
        if (chat.classList.contains('chlo-render-window') !== enabled) throw Error('Unexpected layout policy');
        const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
        const measure = async (count, tick) => {
            const intervals = [];
            let start = await frame();
            for (let i = 0; i < count; i++) {
                tick(i);
                const now = await frame();
                intervals.push(Math.round(now - start));
                start = now;
            }
            return intervals;
        };
        const results = [];
        for (const count of [100, 200, 400, 800]) {
            const start = performance.now();
            if (count === 100) {
                document.querySelector('.recentChat[data-file="Chapter-0"]').click();
                do {
                    await frame();
                    if (performance.now() - start > 30000) throw Error('Opening the fixture timed out');
                } while (!chat.querySelector('.last_mes') || document.querySelector('.chlo-transition'));
            } else {
                await app.showMoreMessages(count / 2);
                await frame();
                await frame();
            }
            const elapsedMs = Math.round(performance.now() - start);
            await new Promise(resolve => setTimeout(resolve, 350));
            const rows = [...chat.querySelectorAll(':scope > .mes')];
            if (app.chat.length !== 800 || rows.length !== count || rows.some((row, i) => Number(row.getAttribute('mesid')) !== 800 - count + i)) {
                throw Error('History length or order changed');
            }
            chat.scrollTop = chat.scrollHeight;
            await frame();
            await frame();
            const active = rows.filter(row => row.querySelector('.mes_text').checkVisibility({ contentVisibilityAuto: true })).length;
            if (!active || (enabled ? active === count : active !== count)) throw Error('Unexpected visible subtree count ' + active);
            const last = app.chat.at(-1);
            // Change the rendered preview without sending, saving or mutating the source.
            const updateMs = await measure(14, i => {
                app.updateMessageBlock(799, { ...last, mes: last.mes + ' word'.repeat(i + 1) });
                app.scrollChatToBottom({ waitForFrame: true });
            });
            app.updateMessageBlock(799, last);
            chat.scrollTop = chat.scrollHeight;
            const scrollMs = await measure(24, () => { chat.scrollTop -= 160; });
            chat.scrollTop = chat.scrollHeight;
            await frame();
            await frame();
            results.push({ count, active, elapsedMs, updateMs, scrollMs });
        }
        return results;
    }, windowed);
    return { windowed, samples };
}
