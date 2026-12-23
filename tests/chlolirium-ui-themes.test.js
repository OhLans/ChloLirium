import { themeAtelier } from '../public/scripts/chlolirium/moonlit-echoes/src/services/atelier.js';
import { describe, expect, test } from '@jest/globals';
import { appearanceSnapshot, readThemeImport, resolveLeftRailBackground, resolveThemeAppearance, themeAppearanceKey } from '../public/scripts/chlolirium/user-settings/theme-data.js';

describe('Unified UI theme format', () => {
    const controls = [
        { varId: 'customThemeColor', default: 'blue' },
        { varId: 'blur', default: 8 },
        { varId: 'rawCustomCss', default: '' },
    ];

    test('saves appearance without the retired master switch or legacy catalog', () => {
        const current = { enabled: false, useOriginalAvatarImages: true, blur: 0, customThemeColor: 'rose', rawCustomCss: '', presets: { Old: {} }, activePreset: 'Old' };
        const snapshot = appearanceSnapshot(current, controls);
        expect(snapshot).toEqual({ useOriginalAvatarImages: true, blur: 0, customThemeColor: 'rose', rawCustomCss: '' });
        const combined = JSON.parse(JSON.stringify({ name: 'Combined', font_scale: 1.2, [themeAppearanceKey]: snapshot }));
        expect(readThemeImport(combined)).toEqual({ name: 'Combined', appearance: snapshot, legacyAppearance: false });
        expect(resolveThemeAppearance(combined, { customThemeColor: 'orange' })).toEqual(snapshot);
    });

    test('numeric slider values from older profiles survive the first theme save', () => {
        const sliders = [{ type: 'slider', varId: 'blur', default: '3' }];
        expect(appearanceSnapshot({ blur: 12 }, sliders).blur).toBe('12');
        expect(appearanceSnapshot({ blur: 0 }, sliders).blur).toBe('0');
    });

    test('older presets cannot turn off native appearance on import or selection', () => {
        const settings = { enabled: false, useOriginalAvatarImages: false, rawCustomCss: '' };
        const expected = { useOriginalAvatarImages: false, rawCustomCss: '' };
        const unified = { name: 'Unified', [themeAppearanceKey]: settings };
        expect(readThemeImport(unified).appearance).toEqual(expected);
        expect(readThemeImport({ moonlitEchoesPreset: true, presetName: 'Legacy', settings }).appearance).toEqual(expected);
        expect(resolveThemeAppearance(unified, null)).toEqual(expected);
        expect(resolveThemeAppearance({ name: 'Legacy' }, settings)).toEqual(expected);
        expect(settings.enabled).toBe(false);
    });

    test('loads a same-name legacy pairing when a native theme does not have extended values', () => {
        const original = { name: 'Glimmer', font_scale: 1.1 };
        const legacy = { customThemeColor: 'rose', blur: 4 };
        expect(resolveThemeAppearance(original, legacy)).toBe(legacy);
        expect(resolveThemeAppearance(original, null)).toBeNull();
        expect(appearanceSnapshot({ blur: 'bad' }, controls, legacy)).toMatchObject({ blur: 4, customThemeColor: 'rose' });
    });

    test('restores the shared rail tint while preserving user-customized themes', () => {
        expect(resolveLeftRailBackground({})).toBe('top-bar');
        expect(resolveLeftRailBackground({ chloLeftRailTint: 'rgba(26, 23, 22, 0.58)' })).toBe('top-bar');
        expect(resolveLeftRailBackground({ chloLeftRailTint: '#2d3641' })).toBe('custom');
        expect(resolveLeftRailBackground({ chloLeftRailTint: '#2d3641', chloLeftRailBackgroundMode: 'top-bar' })).toBe('top-bar');
    });

    test('recognizes both old export formats and rejects a malformed appearance payload', () => {
        const old = { moonlitEchoesPreset: true, presetName: '[Moonlit] Glimmer', settings: { blur: 5 } };
        expect(readThemeImport(old)).toEqual({ name: 'Glimmer', appearance: { blur: 5 }, legacyAppearance: true });
        expect(readThemeImport({ name: 'Ordinary' })).toEqual({ name: 'Ordinary', appearance: null, legacyAppearance: false });
        expect(() => readThemeImport({ name: 'Bad', [themeAppearanceKey]: [] })).toThrow('Invalid extended appearance');
    });
});

test('theme layers keep resets and legacy surfaces but exclude saved looks and unknown fields', () => {
    const live = {
        presets: [{ name: 'Private' }], styles: { 3: { surface: 'cards' } },
        canvas: { 2: { measure: 73, dropCap: false } },
        overrides: { 3: { cards: {}, air: { bold: true, unknown: 'test' } }, 2: { canvas: { pageBlur: 0 } } },
    };
    const saved = themeAtelier(live);
    live.overrides[3].air.bold = false;
    expect(saved).toEqual({
        styles: { 3: { surface: 'cards' } }, canvas: { 2: { measure: 73, dropCap: false } },
        overrides: { 3: { cards: {}, air: { bold: true } }, 2: { canvas: { pageBlur: 0 } } },
    });
    expect(themeAtelier()).toEqual({ styles: {}, canvas: {}, overrides: {} });
});
