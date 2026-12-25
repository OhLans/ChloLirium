import { cleanCanvas, cleanLook, effectiveAppearance, layers, preview, resolveLook } from '../public/scripts/chlolirium/moonlit-echoes/src/services/atelier.js';
import { readFileSync } from 'node:fs';
import { chatSurfaceChoices, chatSurfaceForStyle, chatStyleClasses, normalizeChatAppearance, resolveChatStyle, selectChatStyle, selectChatSurface } from '../public/scripts/chlolirium/moonlit-echoes/src/services/chat-controls.js';
import { artwork, decoration, designs, normalizeChatArt } from '../public/scripts/chlolirium/moonlit-echoes/src/services/chat-art.js';

test('style ids stay stable and old Flat settings resolve to Hush', () => {
    expect(resolveChatStyle(0)).toBe(5);
    expect(resolveChatStyle(-1)).toBe(5);
    expect(resolveChatStyle(9)).toBe(5);
    expect(chatStyleClasses.slice(1)).toEqual(['bubblechat', 'documentstyle', 'echostyle', 'whisperstyle', 'hushstyle', 'ripplestyle', 'tidestyle', 'veilstyle']);
    const legacy = normalizeChatAppearance({ hideAvatars: { 0: true }, surface: { 3: 'cards' } }, 0);
    expect(legacy.hideAvatars[5]).toBe(true);
    expect(chatSurfaceForStyle(legacy, 4)).toBe('canvas');
    expect(chatSurfaceForStyle(legacy, 3)).toBe('cards');
    expect(chatSurfaceForStyle(legacy, 8)).toBe('cards');
});

test('mobile visibility accepts only individual controls and leaves older themes unchanged', () => {
    expect(normalizeChatAppearance({}, 3)).not.toHaveProperty('phoneHidden');
    expect(normalizeChatAppearance({ phoneHidden: 'tokens' }, 3)).not.toHaveProperty('phoneHidden');
    const saved = normalizeChatAppearance({ phoneHidden: ['swipes', 'tokens', 'tokens', 'reading', 'other'] }, 3);
    expect(saved.phoneHidden).toEqual(['tokens', 'swipes']);
    expect(normalizeChatAppearance(JSON.parse(JSON.stringify(saved)), 5).phoneHidden).toEqual(saved.phoneHidden);
});

test('fresh settings enable glass, with independent Canvas choices for illustrated layouts', () => {
    const { power_user: power } = JSON.parse(readFileSync(new URL('../default/content/settings.json', import.meta.url), 'utf8'));
    expect(power.fast_ui_mode).toBe(false);
    const fresh = normalizeChatAppearance(null, power.chat_display);
    expect(fresh.dim).toBe(21);
    for (const id of [3, 4, 6, 8]) {
        expect(chatSurfaceForStyle(fresh, id)).toBe('cards');
        fresh.surface[id] = 'canvas';
        expect(chatSurfaceForStyle(normalizeChatAppearance(fresh, id), id)).toBe('canvas');
    }
    for (const id of [1, 5, 7]) expect(chatSurfaceForStyle(fresh, id)).toBe('cards');
    expect(chatSurfaceForStyle(fresh, 2)).toBe('canvas');
});

test('frames and crops round trip as independent theme settings', () => {
    const prefs = normalizeChatAppearance(null, 3);
    prefs.decorations.character = decoration('character', { design: 'Frost', play: 'hover', speed: 175 });
    prefs.illustrations[6].persona = artwork(6, { zoom: 142, opacity: 77, flip: true });
    expect(prefs.illustrations[4].persona.source).toBe('roses');
    expect(prefs.illustrations[4].character.source).toBe('magnolias');
    expect(prefs.illustrations[6].character.zoom).toBe(100);
    expect(prefs.illustrations[3].persona.zoom).toBe(100);
    expect(prefs.decorations.persona.design).toBe('Butterfly');
    expect(normalizeChatAppearance(JSON.parse(JSON.stringify(prefs)), 3)).toEqual(prefs);
    for (const design of designs) expect(decoration('character', { design }).design).toBe(design);
});

test('imported themes cannot supply remote CSS, markup, broken sizes or oversized frame data', () => {
    const value = { design: 'Custom', image: 'data:image/svg+xml;base64,YQ==', flip: 1, x: -99, speed: 0, scale: Infinity, source: 'url(https://example.org)', color: 'var(--x)' };
    const prefs = normalizeChatArt({ decorations: { persona: value }, illustrations: { 8: { persona: value } } });
    expect(prefs.decorations.persona).toMatchObject({ design: 'Butterfly', image: '', speed: 30, color: '#ffb6a7', scale: 100 });
    expect(prefs.illustrations[8].persona).toMatchObject({ source: 'portrait', x: 0, flip: false, image: '' });
    expect(artwork(8, { image: 'data:image/png;base64,' + 'a'.repeat(350001) }).image).toBe('');
});

test('all seven named layouts preserve all three surfaces without changing Document or legacy defaults', () => {
    for (const style of [1, 3, 4, 5, 6, 7, 8]) {
        for (const surface of ['canvas', 'cards', 'air']) {
            const saved = normalizeChatAppearance({ surface: { [style]: surface, 2: 'air' } }, style);
            const restored = normalizeChatAppearance(JSON.parse(JSON.stringify(saved)), style);
            expect(chatSurfaceForStyle(restored, style)).toBe(surface);
            expect(chatSurfaceForStyle(restored, 2)).toBe('canvas');
            const look = resolveLook({ chat_display: style, chat_appearance: restored });
            expect(look.surface).toBe(surface);
            expect(look.areaOn).toBe(surface === 'air');
        }
    }
});

test('rendering and style switches agree on the fallback for an unrecognized surface', () => {
    expect(chatSurfaceChoices).toEqual([3, 6, 4, 8, 5, 7, 1, 9]);
    const settings = { chat_display: 7, chat_appearance: { surface: { 7: 'unknown', 3: 'air' } },
        chat_atelier: { styles: { 7: { surface: 'unknown', opacity: 0 } } } };
    expect(chatSurfaceForStyle(settings.chat_appearance, 7)).toBe('cards');
    expect(resolveLook(settings)).toMatchObject({ surface: 'cards', opacity: 0 });
    expect(settings.chat_appearance.surface[7]).toBe('unknown');
    selectChatStyle(settings, 3);
    expect(resolveLook(settings).surface).toBe('cards');
    expect(settings.chat_atelier.styles[7]).toEqual({ surface: 'unknown', opacity: 0 });
});

test('explicit style switches carry the rendered surface across conflicting legacy choices without copying appearance', () => {
    const settings = {
        chat_display: 3,
        chat_appearance: normalizeChatAppearance({ surface: { 3: 'cards', 6: 'cards' } }, 3),
        chat_atelier: {
            styles: { 3: { surface: 'air', opacity: 73 }, 6: { surface: 'canvas', spacing: 16 } },
            overrides: { 6: { canvas: { height: 91 }, cards: { height: 80 }, air: { height: 62 } } },
        },
    };
    const original = structuredClone(settings.chat_atelier.overrides);
    expect(resolveLook(settings).surface).toBe('air');
    selectChatStyle(settings, 6);
    expect(resolveLook(settings)).toMatchObject({ surface: 'air', height: 62 });
    expect(settings.chat_atelier.styles[6]).toEqual({ spacing: 16 });
    selectChatSurface(settings, 'cards');
    selectChatStyle(settings, 3);
    expect(resolveLook(settings)).toMatchObject({ surface: 'cards', opacity: 73 });
    selectChatStyle(settings, 6);
    expect(resolveLook(settings)).toMatchObject({ surface: 'cards', height: 80 });
    selectChatSurface(settings, 'canvas');
    expect(resolveLook(settings)).toMatchObject({ surface: 'canvas', height: 91 });
    expect(settings.chat_atelier.overrides).toEqual(original);
});

test('Document renders as Canvas and restores the previous surface even after a theme round trip', () => {
    for (const surface of ['canvas', 'cards', 'air']) {
        const settings = { chat_display: 3, chat_appearance: normalizeChatAppearance({ surface: { 3: surface } }, 3) };
        selectChatStyle(settings, 2);
        settings.chat_appearance = normalizeChatAppearance(JSON.parse(JSON.stringify(settings.chat_appearance)), 2);
        selectChatStyle(settings, 2);
        expect(resolveLook(settings).surface).toBe('canvas');
        expect(selectChatSurface(settings, 'air')).toBe(false);
        selectChatStyle(settings, 7);
        expect(resolveLook(settings).surface).toBe(surface);
        expect(settings.chat_appearance).not.toHaveProperty('surfaceBeforeDocument');
    }
});

test('Atelier inherits field by field by style and ignores obsolete thread overrides', () => {
    const shared = normalizeChatAppearance({ atelier: { areaDim: 55, opacity: 69 } }, 7);
    const settings = { chat_display: 7, chat_appearance: shared, chat_atelier: {
        styles: { 7: { surface: 'air', opacity: 45, areaDim: 0, areaOn: false, height: 62, characterFrame: { design: 'Frost' } } },
        chats: { old: { 7: { opacity: 95 } } }, selected: { old: 3 },
    } };
    try {
        expect(layers(settings).scope).toBe('style');
        expect(resolveLook(settings)).toMatchObject({ areaOn: false, areaDim: 0, surface: 'air', opacity: 45 });
        const result = effectiveAppearance(settings);
        expect(result.decorations.character.design).toBe('Frost');
        expect(result.height).toBe(62);
        expect(shared.height).toBe(100);
        expect(shared.decorations.character.design).toBe('Moonlight');
        Object.assign(preview, { style: 7, scope: 'shared' });
        expect(resolveLook(settings)).toMatchObject({ opacity: 69, areaDim: 55, surface: 'air' });
        preview.scope = '';
        shared.atelier.areaBlur = 17;
        expect(resolveLook(settings)).toMatchObject({ areaBlur: 17, opacity: 45 });
        settings.chat_display = 5;
        expect(layers(settings).scope).toBe('style');
        expect(resolveLook(settings)).toMatchObject({ areaDim: 55, opacity: 69, areaOn: false });
    } finally {
        preview.style = null;
        preview.scope = '';
    }
});

test('Canvas overrides never change the shared layer, older style overrides or other surfaces', () => {
    const shared = normalizeChatAppearance({ atelier: { opacity: 69, fontSize: 18 }, surface: { 1: 'canvas', 7: 'canvas' } }, 7);
    const styles = { 7: { fontSize: 20, para: 15 }, 1: { tint: '#705040' } };
    const canvas = {
        7: { opacity: 0, fontSize: 23, stack: 19, blur: 29, wash: 0, outline: 0, showNames: false, surface: 'cards' },
        1: { opacity: 44, measure: 83, stack: 12, pageBlur: 9 },
        2: { measure: 64, pageBlur: 25, dividers: false, dropCap: false, wash: 12 },
        3: { opacity: 100 },
    };
    const before = JSON.stringify({ shared, styles, canvas });
    const settings = { chat_display: 7, chat_appearance: shared, chat_atelier: { styles, canvas } };
    expect(resolveLook(settings)).toMatchObject({ opacity: 0, fontSize: 23, para: 15, stack: 19, blur: 29, wash: 0, outline: 0, showNames: false, surface: 'canvas' });
    settings.chat_display = 1;
    expect(resolveLook(settings)).toMatchObject({ opacity: 44, fontSize: 18, tint: '#705040', measure: 83 });
    expect(resolveLook(settings)).not.toHaveProperty('stack');
    expect(resolveLook(settings)).not.toHaveProperty('pageBlur');
    settings.chat_display = 2;
    expect(resolveLook(settings)).toMatchObject({ surface: 'canvas', font: 'Lora', measure: 64, pageBlur: 25, dividers: false, dropCap: false });
    expect(resolveLook(settings)).not.toHaveProperty('wash');
    expect(JSON.stringify({ shared, styles, canvas })).toBe(before);
    for (const style of [1, 3, 4, 5, 6, 7, 8]) {
        settings.chat_display = style;
        for (const surface of ['canvas', 'cards', 'air']) {
            if ([1, 7].includes(style) && surface === 'canvas') continue;
            shared.surface[style] = surface;
            const without = { ...settings, chat_atelier: { styles } };
            expect(resolveLook(settings)).toEqual(resolveLook(without));
            expect(resolveLook(settings)).not.toHaveProperty('measure');
            expect(resolveLook(settings).opacity).toBe(69);
        }
    }
});

test('canvas inputs reject malformed values and preserve zero, false and valid limits', () => {
    expect(cleanCanvas({ measure: -4, pageBlur: 90, dropCap: false, ribbon: 'true', surface: 'air' }, 2)).toEqual({ measure: 55, pageBlur: 32, dropCap: false });
    expect(cleanCanvas({ measure: Infinity, wash: '11', outline: 0, stack: -11, blur: 100 }, 7)).toEqual({ outline: 0, stack: 2, blur: 32 });
    expect(cleanCanvas({ measure: 66, outline: 12 }, 8)).toEqual({});
    expect(cleanLook({ measure: 66, outline: 12, dividers: true })).toEqual({});
});

test('saved looks reject untrusted artwork and CSS and clamp visual controls', () => {
    expect(cleanLook({ wall: 'lake', tint: '#123456' }, 3)).toEqual({ tint: '#123456' });
    const values = cleanLook({ wall: 'javascript:alert(0)', ink: 'url(https://example.com)', font: 'hostile',
        surface: 'unknown', areaSoft: -3, areaBlur: 99, opacity: 0, wallpaper: 'private', areaOn: '0',
        characterIcon: { image: 'data:image/svg+xml;base64,AAAA' }, personaArt: { image: 'https://example.org/a.png' } }, 3);
    expect(values).toEqual({ areaSoft: 0, areaBlur: 24, opacity: 0, characterIcon: artwork(3, {}, 'character'), personaArt: artwork(3, {}, 'persona') });
});

test('surface overrides inherit by field and detach independently from legacy settings', () => {
    const base = normalizeChatAppearance({ atelier: { opacity: 73, fontSize: 17, glass: true } }, 3);
    const db = { styles: { 3: { opacity: 68 } }, canvas: { 7: { wash: 53 } }, overrides: {
        3: { canvas: { opacity: 0, glass: false, surface: 'air' }, cards: {} },
        7: { cards: { wash: 11, opacity: 88 }, canvas: { stack: 17 } },
    } };
    const settings = { chat_appearance: base, chat_display: 3, chat_atelier: db };
    const before = JSON.stringify(db);
    const read = (style, surface) => {
        settings.chat_display = style;
        base.surface[style] = surface;
        return resolveLook(settings);
    };
    expect(read(3, 'canvas')).toMatchObject({ opacity: 0, glass: false, fontSize: 17, surface: 'canvas' });
    expect(read(3, 'cards')).toMatchObject({ opacity: 73, glass: true });
    expect(read(3, 'air')).toMatchObject({ opacity: 68, glass: true });
    base.atelier.fontSize = 21;
    base.atelier.opacity = 65;
    expect(read(3, 'canvas')).toMatchObject({ opacity: 0, fontSize: 21 });
    expect(read(3, 'cards')).toMatchObject({ opacity: 65, fontSize: 21 });
    expect(read(7, 'cards')).not.toHaveProperty('wash');
    expect(read(7, 'canvas')).toMatchObject({ opacity: 65, stack: 17, wash: 30 });
    expect(read(1, 'canvas')).toMatchObject({ opacity: 65, wash: 33 });
    expect(JSON.stringify(db)).toEqual(before);
});
