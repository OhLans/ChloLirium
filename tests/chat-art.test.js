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
