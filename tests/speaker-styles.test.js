import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discardSharedEdits, editSpeaker, loadSharedSpeakers, pendingSpeakers, resolveSpeakers, sharedSpeakers, speakerCollection } from '../public/scripts/chlolirium/speaker-styles/collection.js';
import { readSpeakerStyles, saveThemeFiles } from '../src/storage/speaker-styles.js';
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

test('theme exceptions affect only the selected fields, avatar and role', () => {
    const shared = speakerCollection();
    const local = speakerCollection();
    editSpeaker(shared, 'character', '', { textColor: '#112233', shadow: true });
    editSpeaker(shared, 'character', 'a.png', { glow: true, nameColor: '#987654', nameCss: 'font-weight: 500;' });
    editSpeaker(shared, 'persona', 'a.png', { nameColor: '#aabbcc' });
    editSpeaker(local, 'character', '', { shadow: false });
    editSpeaker(local, 'character', 'a.png', { glow: false, shadowBlur: 0 });
    const combined = resolveSpeakers(shared, local);
    expect(combined.defaults.character).toEqual({ textColor: '#112233', shadow: false });
    expect(combined.speakers.character['a.png']).toEqual({ glow: false, shadowBlur: 0, nameColor: '#987654', nameCss: 'font-weight: 500;' });
    expect(combined.speakers.persona['a.png']).toEqual({ nameColor: '#aabbcc' });
    editSpeaker(local, 'character', 'a.png', { glow: undefined, shadowBlur: undefined });
    expect(local.speakers.character).toEqual({});
    expect(resolveSpeakers(shared, local).speakers.character['a.png'].glow).toBe(true);
});

test('only a successful save commits the speaker styles present at click time', () => {
    loadSharedSpeakers({ defaults: { persona: { nameSize: 85 } } });
    expect(pendingSpeakers()).toBeUndefined();
    editSpeaker(sharedSpeakers, 'persona', '', { nameSize: 120 });
    const submitted = pendingSpeakers();
    editSpeaker(sharedSpeakers, 'persona', '', { nameSize: 130 });
    submitted.commit();
    expect(sharedSpeakers.defaults.persona.nameSize).toBe(130);
    expect(pendingSpeakers().snapshot.defaults.persona.nameSize).toBe(130);
    discardSharedEdits();
    expect(sharedSpeakers.defaults.persona.nameSize).toBe(120);
    expect(pendingSpeakers()).toBeUndefined();
});

test('a failed theme write restores the previous shared file, including its initial absence', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chlo-speakers-'));
    const directories = { root, themes: path.join(root, 'themes') };
    try {
        const first = speakerCollection({ defaults: { character: { nameSize: 90 } } });
        const theme = { name: 'Example' };
        const write = shared => saveThemeFiles(directories, 'Example.json', theme, shared);
        expect(() => write(first)).toThrow();
        expect(readSpeakerStyles(directories)).toBeNull();
        fs.mkdirSync(directories.themes);
        write(first);
        write(undefined);
        expect(readSpeakerStyles(directories)).toEqual(first);
        expect(JSON.parse(fs.readFileSync(path.join(directories.themes, 'Example.json'), 'utf8'))).toEqual(theme);
        directories.themes = path.join(root, 'missing');
        expect(() => write(speakerCollection())).toThrow();
        expect(readSpeakerStyles(directories)).toEqual(first);
    } finally {
        fs.rmSync(root, { force: true, recursive: true });
    }
});

test('a late successful save updates the new theme without erasing its fresh draft', () => {
    loadSharedSpeakers({ speakers: { persona: { 'a.png': { glow: true } } } });
    editSpeaker(sharedSpeakers, 'persona', 'a.png', { glow: undefined, shadow: true, nameColor: '#112233' });
    const submitted = pendingSpeakers();
    discardSharedEdits();
    editSpeaker(sharedSpeakers, 'persona', 'a.png', { nameColor: '#223344' });
    submitted.commit();
    expect(sharedSpeakers.speakers.persona['a.png']).toEqual({ nameColor: '#223344', shadow: true });
    discardSharedEdits();
    expect(sharedSpeakers.speakers.persona['a.png']).toEqual({ nameColor: '#112233', shadow: true });
});
