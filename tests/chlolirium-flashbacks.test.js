import { flashbackCueChanges, flashbackTurn, recentFlashbacks, recordFlashbacks, shortlistFlashbacks } from '../public/scripts/chlolirium/memory/flashback-state.js';
import { buildTrackerBlocks, flashbackEntries, readFlashbackIds } from '../public/scripts/chlolirium/story-tracker/model.js';
import { buildTrackerAgentPrompt, flashbackInstructions } from '../public/scripts/chlolirium/story-tracker/prompts.js';

test('direct, implicit and situational matches are optional background for the writer', () => {
    const instructions = flashbackInstructions(1);
    expect(instructions).toContain('one genuinely useful past memory');
    expect(instructions).toMatch(/direct reference/i);
    expect(instructions).toMatch(/implicit/i);
    expect(instructions).toMatch(/situational/i);
    expect(instructions).toContain('{"ids":[]}');
    expect(buildTrackerAgentPrompt('flashbacks', { flashbacks: 'My selection rule' })).toMatch(/^My selection rule/);
    const state = { clock: {}, events: [], thoughts: [], bonds: [], cast: {} };
    const block = [{ title: 'The orchard', era: 'Last spring', text: 'They picked apples.' }];
    const prompt = buildTrackerBlocks(state, block)['chlo-tracker-flashbacks'];
    expect(prompt).toContain('Last spring');
    expect(prompt).toContain('unspoken');
    expect(buildTrackerBlocks(state, [])['chlo-tracker-flashbacks']).toBe('');
});

test('a cue import only offers changed, valid cues for matching IDs and titles', () => {
    const row = { uid: 7, comment: 'Gift', chloFlashback: { when: 'Old cue', paused: true } };
    const current = { entries: { 7: row } };
    const incoming = { ...row, chloFlashback: { when: 'New cue' } };
    expect(flashbackCueChanges(current, { entries: { 7: incoming } })).toEqual([
        { id: '7', title: 'Gift', before: 'Old cue', when: 'New cue' },
    ]);
    for (const invalid of [row, null, { ...incoming, uid: 1 }, { ...incoming, comment: 'Other' },
        { ...row, chloFlashback: { when: ' ' } }, { ...row, chloFlashback: { when: 'a'.repeat(321) } }]) {
        expect(flashbackCueChanges(current, { entries: { 7: invalid, 8: incoming } })).toEqual([]);
    }
    expect(row.chloFlashback).toEqual({ when: 'Old cue', paused: true });
});

test('a situation can surface a late flashback without keys and only eligible IDs count', () => {
    const entries = Array.from({ length: 92 }, (_, uid) => ({ uid, comment: 'Common', content: 'Morning tea' }));
    entries[90].chloFlashback = { when: 'When asked about the cracked blue tin' };
    entries[91].chloFlashback = { paused: true, when: 'When asked about the cracked blue tin' };
    const shortlist = shortlistFlashbacks(flashbackEntries({ entries }), [{ text: 'Do you remember the cracked tin?' }]);
    expect(shortlist).toHaveLength(72);
    expect(shortlist[0].id).toBe('90');
    expect(readFlashbackIds('{"ids":["91","90","90","1"]}', shortlist, 1)).toEqual([shortlist[0]]);
    expect(readFlashbackIds('{"ids":[]}', shortlist)).toEqual([]);
});

test('only submitted flashbacks count, swipes replace the turn and edits invalidate its record', () => {
    const metadata = {};
    const chat = [{ is_user: true, mes: 'A new turn' }];
    const item = { book: 'Orchard', uid: '4', title: 'The orchard', reason: 'Flashbacks', text: 'Private' };
    recordFlashbacks(metadata, flashbackTurn(chat), [{ reason: 'Story Memory' }]);
    expect(recentFlashbacks(metadata, chat, 'Orchard')).toEqual([]);
    recordFlashbacks(metadata, flashbackTurn(chat), [item]);
    chat.push({ mes: 'Swipe' }, { is_system: true, is_user: true });
    recordFlashbacks(metadata, flashbackTurn(chat), [{ ...item, uid: '2' }]);
    expect(recentFlashbacks(metadata, chat, 'Orchard')).toEqual([{ book: 'Orchard', uid: '2', title: item.title, age: 0 }]);
    expect(recentFlashbacks(metadata, chat, 'Another book')).toEqual([]);
    chat.push({ is_user: true, mes: 'The next day' });
    expect(recentFlashbacks(metadata, chat, 'Orchard')[0].age).toBe(1);
    chat[0].mes = 'Revised';
    expect(recentFlashbacks(metadata, chat, 'Orchard')).toEqual([]);
});
