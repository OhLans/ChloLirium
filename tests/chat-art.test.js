import { chatKey, cleanLook, effectiveAppearance, layers, preview, resolveLook } from '../public/scripts/chlolirium/moonlit-echoes/src/services/atelier.js';
import { readFileSync } from 'node:fs';
import { chatSurfaceForStyle, chatStyleClasses, normalizeChatAppearance, resolveChatStyle } from '../public/scripts/chlolirium/moonlit-echoes/src/services/chat-controls.js';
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

test('Atelier overrides inherit field by field and stay with the owner, chapter and style', () => {
    const key = chatKey('author.png', null, 'Chapter.jsonl');
    expect(key).toBe(chatKey('author.png', null, 'Chapter'));
    expect(key).not.toBe(chatKey('other.png', null, 'Chapter'));
    expect(key).not.toBe(chatKey('', 'author.png', 'Chapter'));
    const shared = normalizeChatAppearance({ atelier: { areaDim: 55, opacity: 69 } }, 7);
    const settings = { chat_display: 7, chat_appearance: shared, chat_atelier: {
        styles: { 7: { surface: 'air', opacity: 45, areaDim: 33 } },
        chats: { [key]: { 7: { areaDim: 0, areaOn: false, height: 62, characterFrame: { design: 'Frost' } } } },
    } };
    try {
        preview.active = key;
        expect(layers(settings).scope).toBe('chat');
        expect(resolveLook(settings)).toMatchObject({ areaOn: false, areaDim: 0, surface: 'air', opacity: 45 });
        const result = effectiveAppearance(settings);
        expect(result.decorations.character.design).toBe('Frost');
        expect(result.height).toBe(62);
        expect(shared.height).toBe(100);
        expect(shared.decorations.character.design).toBe('Moonlight');
        preview.scope = 'shared';
        expect(resolveLook(settings)).toMatchObject({ opacity: 69, areaDim: 55, surface: 'cards' });
        preview.scope = '';
        preview.active = chatKey('other.png', null, 'Chapter');
        expect(resolveLook(settings)).toMatchObject({ areaDim: 33, areaOn: true });
        settings.chat_display = 5;
        expect(resolveLook(settings)).toMatchObject({ areaDim: 55, areaOn: false });
    } finally {
        preview.active = preview.scope = '';
    }
});

test('saved looks reject untrusted artwork and CSS and clamp visual controls', () => {
    const values = cleanLook({ wall: 'javascript:alert(0)', ink: 'url(https://example.com)', font: 'hostile',
        surface: 'unknown', areaSoft: -3, areaBlur: 99, opacity: 0, wallpaper: 'private', areaOn: '0',
        characterIcon: { image: 'data:image/svg+xml;base64,AAAA' }, personaArt: { image: 'https://example.org/a.png' } }, 3);
    expect(values).toEqual({ areaSoft: 0, areaBlur: 24, opacity: 0, characterIcon: artwork(3, {}, 'character'), personaArt: artwork(3, {}, 'persona') });
});
