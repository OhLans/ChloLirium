import { flashbackTurn, recentFlashbacks, recordFlashbacks, shortlistFlashbacks } from '../public/scripts/chlolirium/memory/flashback-state.js';
import { flashbackEntries, readFlashbackIds } from '../public/scripts/chlolirium/story-tracker/model.js';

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
