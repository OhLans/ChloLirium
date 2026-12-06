import { buildTrackerPrompt, calendarDays, flashbackEntries, foldTrackerUpdate, parseTimeline, readFlashbackIds,
    readTrackerUpdate, trackerFormat, witnessedClock } from '../public/scripts/chlolirium/story-tracker/model.js';

const row = (text, role = 'character') => [{ index: 4, role, text }];
const clock = { date: '2017-08-30', time: '23:50' };
const cue = quote => ({ message: 4, quote });

test('preserves author dates, including elapsed days across a time skip and separate future plans', () => {
    const { state } = parseTimeline({
        format: trackerFormat, name: 'Story', clock: { date: '2017-08-30' },
        events: [
            { date: '2017-08-30', text: 'Final day.' },
            { date: '2017-08-09', text: 'Opening day.' },
            { date: '2017-08-21', text: 'Trip began.' },
            { date: '2017-08-30', time: '17:00', kind: 'plan', text: 'Evening flight.' },
        ],
    });
    expect(state.events.map(entry => entry.date)).toEqual(['2017-08-09', '2017-08-21', '2017-08-30', '2017-08-30']);
    expect(calendarDays(state.events[1].date, state.clock.date)).toBe(9);
    expect(buildTrackerPrompt(state, [])).toContain('"calendarDaysSinceFirstEvent":21');
    expect(buildTrackerPrompt(state, [])).toContain('"plans":[{"date":"2017-08-30","time":"17:00"');
    expect(() => parseTimeline({ format: trackerFormat, name: 'Story', clock: { date: '2017-02-29' }, events: [] })).toThrow();
    expect(() => parseTimeline({ format: trackerFormat, name: 'Story', clock: { date: '2017-08-30' },
        events: [{ date: '2017-08-31', text: 'Future treated as past' }] })).toThrow(/ahead/);
});

test('advances from a directly narrated transition, preserving precision and rejecting future talk and recollections', () => {
    const later = row('Thirty minutes later, the bell rang.');
    expect(witnessedClock(clock, later, cue('Thirty minutes later'))).toEqual({ date: '2017-08-31', time: '00:20' });
    expect(witnessedClock({ date: clock.date }, later, cue('Thirty minutes later'))).toEqual({ date: clock.date, relativeMinutes: 30 });
    expect(witnessedClock(clock, row('The next morning, we boarded.'), cue('The next morning'))).toEqual({ date: '2017-08-31', part: 'morning' });
    expect(witnessedClock(clock, row('The next morning is when we will be leaving.'), cue('The next morning'))).toBeNull();
    expect(witnessedClock(clock, row('“The next morning,” he said.'), cue('The next morning'))).toBeNull();
    expect(witnessedClock(clock, row('I remembered last winter. Thirty minutes later, the bell rang.'), cue('Thirty minutes later'))).toBeNull();
    expect(witnessedClock(clock, row('September 8, 2026: calendar note.'), cue('September 8, 2026'))).toBeNull();
    expect(witnessedClock(clock, row('September 1, 2017. I unlocked the door.', 'user'), cue('September 1, 2017'))).toEqual({ date: '2017-09-01' });
    expect(witnessedClock(clock, row('Three days later, the bell rang.'), cue('Three days later'))).toBeNull();
    expect(witnessedClock(clock, row('Three days later, we left.', 'user'), cue('Three days later'))).toEqual({ date: '2017-09-02', time: '23:50' });
});

test('selects only enabled non-constant flashbacks and never places widget thoughts in the writing prompt', () => {
    const entries = flashbackEntries({ entries: {
        a: { comment: 'Old story', content: 'Memory text.' },
        b: { comment: 'Another story', content: 'Different memory.' },
        c: { comment: 'Pinned', content: 'A regular constant.', constant: true },
        d: { comment: 'Omitted', content: 'Disabled.', disable: true },
    } });
    expect(readFlashbackIds('{"ids":["d","a","a","wrong"]}', entries).map(row => row.id)).toEqual(['a']);
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [],
        cast: { present: ['Reader', 'Visitor'], known: ['Guide'] } });
    const text = 'Thirty minutes later, the bell rang.';
    const update = readTrackerUpdate(JSON.stringify({ clock: cue('Thirty minutes later'), event: { ...cue(text), text: 'The bell rang.' },
        present: null, bonds: [{ ...cue(text), pair: ['Reader', 'Visitor'], spark: 1 }],
        thoughts: [{ who: 'Reader', thought: 'Private thought.', inferred: true }] }), state, row(text));
    const next = foldTrackerUpdate(state, update);
    expect(next.thoughts[0].thought).toBe('Private thought.');
    expect(next.cast.known).toContain('Guide');
    expect(next.bonds[0].spark).toBe(1);
    const writer = buildTrackerPrompt(next, [entries[0]]);
    expect(writer).toContain('Memory text.');
    expect(writer).toContain('The bell rang.');
    expect(writer).not.toContain('Private thought.');
    expect(writer).not.toContain('Different memory.');
});
