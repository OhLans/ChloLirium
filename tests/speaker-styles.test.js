import { normalizeSpeakerDefaults, normalizeSpeakerOverrides, normalizeSpeakerStyle } from '../public/scripts/chlolirium/speaker-styles/model.js';

test('legacy effects preserve both the chosen effect and the one it disabled', () => {
    expect(normalizeSpeakerDefaults({
        character: { nameEffect: 'shadow', effectColor: '#223344', effectBlur: 9, shadowDistance: 4 },
    })).toEqual({
        persona: {},
        character: { glow: false, shadow: true, glowColor: '#223344', shadowColor: '#223344', glowBlur: 9, shadowBlur: 9, shadowDistance: 4 },
    });
    expect(normalizeSpeakerOverrides({
        persona: { 'guest.png': { nameEffect: 'none' }, 'reader.png': { nameEffect: 'glow' } },
    })).toEqual({ persona: { 'guest.png': { glow: false, shadow: false }, 'reader.png': { glow: true, shadow: false } }, character: {} });
});

test('new effects, size, and gradient can be saved independently of their legacy values', () => {
    const style = normalizeSpeakerStyle({
        nameEffect: 'shadow', effectColor: '#345678', glow: true, shadow: false, gradient: true, nameSize: 400,
        gradientStart: '#FEDABC', gradientEnd: 'invalid', glowBlur: 4, shadowBlur: -8,
    });
    expect(style).toEqual({ glow: true, shadow: false, gradient: true, nameSize: 200, gradientStart: '#fedabc',
        glowColor: '#345678', shadowColor: '#345678', glowBlur: 4, shadowBlur: 0 });
    expect(normalizeSpeakerStyle(style)).toEqual(style);
});
