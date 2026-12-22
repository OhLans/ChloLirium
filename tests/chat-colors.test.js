import { cleanLook, resolveLook } from '../public/scripts/chlolirium/moonlit-echoes/src/services/atelier.js';
import { chatColors } from '../public/scripts/chlolirium/moonlit-echoes/src/services/chat-colors.js';

const prefs = {
    chat_display: 3, main_text_color: 'rgb(220, 220, 210)', quote_text_color: '#ffc0cb',
    user_mes_blur_tint_color: 'rgba(255, 0, 0, 0.2)', bot_mes_blur_tint_color: 'rgba(0, 0, 0, 0.25)',
};
const colors = look => chatColors(look, prefs, 'rgba(40, 40, 40, 0.75)');

test('legacy tints mix only card RGB, speaker overrides are independent, and zero wins', () => {
    const look = { surface: 'cards' };
    expect(colors(look).values).toMatchObject({
        personaTint: '#532020', characterTint: '#1e1e1e', personaOpacity: 75, characterOpacity: 75,
    });
    const manual = { ...look, personaTint: '#e0b0c0', personaOpacity: 0, characterOpacity: 52 };
    expect(colors(manual).fills).toEqual({ persona: 'rgba(224, 176, 192, 0)', character: 'rgba(30, 30, 30, 0.52)' });
    for (const patch of [{ opacity: 0 }, { glass: false }, { surface: 'air' }, { surface: 'canvas', wash: 45, opacity: 0 }]) {
        expect(colors({ ...manual, ...patch }).fills).toEqual({ persona: 'transparent', character: 'transparent' });
    }
});

test('Tide and Bubbles inherit panel hue and keep explicit role colors without any built-in brown', () => {
    for (const wash of [30, 33]) {
        const look = { surface: 'canvas', wash };
        const plain = chatColors(look, {}, 'rgba(23, 45, 67, 0.75)');
        expect(plain.values).toMatchObject({ personaTint: '#172d43', characterTint: '#172d43' });
        expect(plain.fills.persona).toBe(plain.fills.character);
        expect(plain.sources.personaTint).toBe('Panel');
        expect(colors(look).sources.personaTint).toBe('Theme tint');
        expect(colors({ ...look, tint: '#234567' }).values).toMatchObject({ personaTint: '#234567', characterTint: '#234567' });
        expect(colors({ ...look, tint: '#234567', personaTint: '#552244' }).values.personaTint).toBe('#552244');
    }
});

test('one Canvas message fill honors a zero bubble opacity and independent role colors', () => {
    const canvas = { surface: 'canvas', wash: 0, characterOpacity: 33, characterTint: '#604030' };
    expect(colors(canvas).values).toMatchObject({ opacity: 75, personaOpacity: 0, characterOpacity: 33 });
    expect(colors(canvas).fills.character).toBe('rgba(96, 64, 48, 0.33)');
    expect(colors({ ...canvas, wash: 55 }).values.personaOpacity).toBe(55);
    expect(colors({ ...canvas, wash: 55 }).values.characterOpacity).toBe(33);
});

test('old accent splits by field without overwriting shared values or saved looks', () => {
    const settings = { ...prefs, chat_appearance: { surface: { 3: 'cards' }, atelier: cleanLook({ ink: '#ffddaa', accent: '#aabbcc' }) },
        chat_atelier: { overrides: { 3: { cards: { nameInk: '#eeeedd', characterOpacity: 0 }, air: { accent: '#f0d7b8' } } } } };
    expect(resolveLook(settings)).toMatchObject({ ink: '#ffddaa', nameInk: '#eeeedd', quoteInk: '#aabbcc', characterOpacity: 0 });
    settings.chat_appearance.surface[3] = 'air';
    expect(resolveLook(settings)).toMatchObject({ ink: '#ffddaa', nameInk: '#f0d7b8', quoteInk: '#f0d7b8' });
    expect(settings.chat_atelier.overrides[3].air).toEqual({ accent: '#f0d7b8' });
    expect(cleanLook({ quoteInk: 'red', nameInk: 'url(foo)', personaTint: 'var(--x)', characterTint: '#123', characterOpacity: -12, personaOpacity: 110 }))
        .toEqual({ characterOpacity: 0, personaOpacity: 100 });
});

test('dark Paper lettering follows theme text on dark and open surfaces without erasing intentional colors', () => {
    const paper = cleanLook({ ink: '#36291F', accent: '#733f31', surface: 'cards', fontSize: 17 });
    expect(colors(paper).overrides).toEqual({});
    expect(colors(paper).values).toMatchObject({ ink: '#dcdcd2', nameInk: '#dcdcd2', quoteInk: '#ffc0cb' });
    expect(colors({ ...paper, tint: '#f7ebd8' }).overrides).toMatchObject({ ink: '#36291F', quoteInk: '#733f31' });
    expect(colors({ ...paper, surface: 'air' }).suppressed).toHaveLength(3);
    expect(colors({ ...paper, ink: '#eacebc' }).overrides).toEqual({ ink: '#eacebc' });
    expect(colors({ ink: '#36291f' }).overrides).toEqual({ ink: '#36291f' });
    expect(paper.ink).toBe('#36291F');
});
