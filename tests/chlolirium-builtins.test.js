import { describe, test, expect, jest } from '@jest/globals';
import { integratedFeatures, isIntegratedExtension, migrateNativeInterfaceSettings } from '../public/scripts/chlolirium/legacy-extensions.js';

jest.unstable_mockModule('../public/scripts/i18n.js', () => ({ t: (strings, ...values) => String.raw({ raw: strings }, ...values) }));
const { themeCustomSettings } = await import('../public/scripts/chlolirium/moonlit-echoes/src/config/theme-settings.js');
const { defaultSettings, ensureSettingsStructure } = await import('../public/scripts/chlolirium/moonlit-echoes/src/config/default-settings.js');

describe('Native interface migration', () => {
    for (const feature of integratedFeatures) {
        test(`${feature.id} excludes its former bundle and standalone copy from extension loading`, () => {
            expect(isIntegratedExtension(feature.id, {})).toBe(true);
            expect(isIntegratedExtension(`third-party/${feature.folders[0]}`, {})).toBe(true);
            expect(isIntegratedExtension('third-party/unrelated-extension', {})).toBe(false);
        });
    }

    test('a renamed installed copy is recognized by its manifest title', () => {
        expect(isIntegratedExtension('third-party/MyIdentityCopy', { display_name: 'Identity Switch' })).toBe(true);
    });

    test('unchecked standalone copies do not disable core features; obsolete bundle flags are cleaned once', () => {
        const legacy = 'third-party/SillyTavern-MoonlitEchoesTheme';
        const settings = {
            disabledExtensions: [legacy, ...integratedFeatures.map(f => f.id), 'third-party/Other'],
            chloliriumBuiltinsMigrated: integratedFeatures.map(f => f.id),
            SillyTavernMoonlitEchoesTheme: { enabled: false, rawCustomCss: '#chat { width: 950px; }' },
            identitySwitch: { numCards: 7 },
        };
        const theme = structuredClone(settings.SillyTavernMoonlitEchoesTheme);
        expect(migrateNativeInterfaceSettings(settings)).toBe(true);
        expect(settings.disabledExtensions).toEqual([legacy, 'third-party/Other']);
        expect(settings.chloliriumBuiltinsMigrated).toBeUndefined();
        expect(settings.SillyTavernMoonlitEchoesTheme).toEqual(theme);
        expect(settings.identitySwitch).toEqual({ numCards: 7 });
        expect(migrateNativeInterfaceSettings(settings)).toBe(false);
    });

    test('fresh settings do not acquire extension flags', () => {
        const settings = {};
        expect(migrateNativeInterfaceSettings(settings)).toBe(false);
        expect(settings).toEqual({});
    });
});

describe('Moonlit Echoes settings preservation', () => {
    test('upstream and native controls retain their default, preset entry, and stable setting key', () => {
        const keys = themeCustomSettings.map(control => control.varId);
        expect(keys.filter(key => !key.startsWith('chlo'))).toHaveLength(55);
        expect(keys).not.toContain('enableMobile-send_form');
        expect(keys).not.toContain('fixTabletMenuLayout');
        expect(keys).not.toContain('customCSS-ChatGradientBlur');
        expect(keys).not.toContain('enableMobile-horizontal_hotswap');
        for (const control of themeCustomSettings) {
            expect(defaultSettings[control.varId]).toEqual(control.default);
            expect(defaultSettings.presets[defaultSettings.activePreset][control.varId]).toEqual(control.default);
        }
    });

    test('migration removes the old master switch and preserves all appearance choices', () => {
        const preset = { customThemeColor: 'rgba(174,149,149,1)', customTopBarColor: 'rgba(30,30,30,0.5)', hideAvatarBorder: false };
        const settings = {
            activePreset: 'My Courtyard',
            presets: { 'My Courtyard': preset },
            customThemeColor: 'rgba(174,149,149,1)',
            rawCustomCss: '#chat { max-width: 950px; }',
            useOriginalAvatarImages: true,
        };
        const before = structuredClone(settings);
        settings.enabled = false;
        preset.enabled = false;
        expect(ensureSettingsStructure(settings)).toBe(true);
        expect(settings).toEqual(before);
        expect(ensureSettingsStructure(settings)).toBe(false);
    });

    test('legacy ungrouped settings seed a preset using existing values', () => {
        const settings = { customThemeColor: 'rgba(174,149,149,1)' };
        ensureSettingsStructure(settings);
        expect(settings.presets[settings.activePreset].customThemeColor).toBe(settings.customThemeColor);
    });
});
