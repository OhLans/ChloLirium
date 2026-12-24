import { applyBondUpdates, bondRoster, bondsInRoster, buildTrackerBlocks, buildTrackerPrompt, calendarDays, defaultTrackerFeatures, flashbackEntries, focusUntrackedBonds, foldTrackerUpdate, privateThoughts,
    parseTimeline, readBondHistory, readFlashbackIds, readRetriedThoughts, readTrackerUpdate, trackerFormat, witnessedClock } from '../public/scripts/chlolirium/story-tracker/model.js';
import { buildTrackerAgentPrompt, trackerAgentResponseFormat } from '../public/scripts/chlolirium/story-tracker/prompts.js';

const row = (text, role = 'character') => [{ index: 4, role, text }];
const clock = { date: '2017-08-30', time: '23:50' };
const cue = quote => ({ message: 4, quote });

test('composes edited tracker agent instructions with the response fields for the enabled sections', () => {
    const features = { ...defaultTrackerFeatures, cast: false, bonds: false };
    const review = buildTrackerAgentPrompt('review', { review: 'Read the accepted reply.', timeline: '', thoughts: 'Keep thoughts short.' }, features);
    expect(review).toBe('Read the accepted reply.\nKeep thoughts short.\nReturn only JSON with these fields: {"clock":null,"event":null,"thoughts":[]}');
    expect(buildTrackerAgentPrompt('history', { history: 'Check the notes for rivals.' }, features))
        .toBe('Check the notes for rivals.\nReturn only JSON with these fields: {"bonds":[]}');
    expect(buildTrackerAgentPrompt('flashbacks', {}, features)).toContain('Select up to two genuinely useful past memories');
    expect(trackerAgentResponseFormat('flashbacks')).toBe('{"ids":["candidate id"]}');
});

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
        thoughts: [{ ...cue('the bell rang'), who: 'Reader', thought: 'I should answer that.', inferred: true }] }), state, row(text));
    const next = foldTrackerUpdate(state, update);
    expect(next.thoughts[0].thought).toBe('I should answer that.');
    expect(next.cast.known).toContain('Guide');
    expect(next.bonds[0].spark).toBe(1);
    const writer = buildTrackerPrompt(next, [entries[0]]);
    expect(writer).toContain('Memory text.');
    expect(writer).toContain('The bell rang.');
    expect(writer).not.toContain('I should answer that.');
    expect(writer).not.toContain('Different memory.');
});

test('omits each disabled feature while keeping the other tracker sections in the writing prompt', () => {
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [],
        cast: { present: ['Reader', 'Visitor'] }, bonds: [{ pair: ['Reader', 'Visitor'], spark: 7 }] });
    state.thoughts = [{ who: 'Visitor', thought: 'Keep looking.', inferred: true }];
    const flashbacks = [{ title: 'The orchard', text: 'An old memory.' }];
    const fields = { timeline: '"clock":', flashbacks: 'An old memory.', cast: '"sceneCast":', thoughts: '"thoughts":', bonds: '"relationships":' };
    for (const [feature, field] of Object.entries(fields)) {
        const filtered = buildTrackerBlocks(state, flashbacks, true, { ...defaultTrackerFeatures, [feature]: false });
        const blocks = Object.values(filtered).join('\n');
        expect(blocks).not.toContain(field);
        for (const other of Object.values(fields).filter(name => name !== field)) expect(blocks).toContain(other);
    }
});

test('preserves disabled tracker data and reviews thoughts independently of the cast', () => {
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [],
        cast: { present: ['Reader', 'Visitor'] }, bonds: [{ pair: ['Reader', 'Visitor'], spark: 7 }] });
    state.thoughts = [{ who: 'Visitor', thought: 'Keep looking.', inferred: true }];
    const line = 'The next morning, the Guide arrived.';
    const features = { timeline: false, cast: false, thoughts: true, bonds: false, flashbacks: false };
    const thought = { who: 'Guide', thought: 'I can help.', inferred: true };
    const snapshot = {
        clock: cue('The next morning'), event: { ...cue(line), text: 'The Guide arrived.' },
        present: ['Guide'], castEvidence: cue(line), bonds: [{ ...cue(line), pair: ['Reader', 'Visitor'], spark: 9 }],
        thoughts: [{ ...cue(line), ...thought }],
    };
    const update = readTrackerUpdate(JSON.stringify(snapshot), state, row(line), features);
    expect(foldTrackerUpdate(state, update)).toEqual({ ...state, thoughts: [thought] });
    expect(readTrackerUpdate(JSON.stringify({ thoughts: snapshot.thoughts }), state, row(line), features)).toEqual(update);

    const saved = readTrackerUpdate(JSON.stringify(snapshot), state, row(line));
    const retry = readTrackerUpdate(JSON.stringify({ thoughts: [] }), state, row(line), features, saved);
    expect(foldTrackerUpdate(state, retry)).toEqual(foldTrackerUpdate(state, saved));
    const emptyReview = readTrackerUpdate(JSON.stringify({ clock: null, bonds: [], thoughts: [] }), state, row(line), defaultTrackerFeatures, saved);
    expect(foldTrackerUpdate(state, emptyReview)).toEqual(foldTrackerUpdate(state, saved));

    const withoutThoughts = readTrackerUpdate(JSON.stringify(snapshot), state, row(line), { ...defaultTrackerFeatures, thoughts: false });
    expect(foldTrackerUpdate(state, withoutThoughts).thoughts).toEqual(state.thoughts);
    expect(buildTrackerBlocks(state, [], false, features)['chlo-tracker-cast']).toBe('');
});

test('only accepts private character thoughts grounded in the selected reply and omits old narrator summaries', () => {
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [],
        cast: { present: ['Guide', 'Reader'] } });
    const line = 'The Guide hesitated. *I know that voice,* she thought.';
    const quote = 'I know that voice';
    const direct = { who: 'Guide', thought: quote, inferred: false };
    const inferred = { who: 'Guide', thought: 'I should keep quiet.', inferred: true };
    const narration = { who: 'Guide', thought: 'She’s determined to keep quiet.', inferred: true };
    const sources = [{ index: 3, role: 'user', speaker: 'Reader', text: 'The station is closed.' }, ...row(line)];
    const update = readTrackerUpdate(JSON.stringify({ clock: null, bonds: [], thoughts: [
        { ...cue(quote), ...direct },
        { ...cue('The Guide hesitated'), ...inferred },
        { ...cue('The Guide hesitated'), ...narration },
        { ...cue('The Guide hesitated'), who: 'Reader', thought: 'I know her.', inferred: true },
        { ...cue('Missing from the reply'), ...inferred },
        { ...cue(quote), who: 'Guide', thought: 'I need to get away.', inferred: false },
        { message: 3, quote: 'station is closed', ...inferred },
    ] }), state, sources);
    expect(foldTrackerUpdate(state, update).thoughts).toEqual([direct, inferred]);
    const legacy = { ...state, thoughts: [narration] };
    expect(buildTrackerBlocks(legacy, [], true)['chlo-tracker-cast']).not.toContain('determined to keep quiet');
    expect(foldTrackerUpdate(state, { ...update, thoughts: [narration] }).thoughts).toEqual([]);
});

test('refreshes the NPC thought and the bond after a player message', () => {
    const previousBond = { pair: ['Guide', 'Reader'], spark: 7, grudge: 3 };
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [],
        cast: { present: ['Guide', 'Reader'] }, bonds: [previousBond] });
    state.thoughts = [{ who: 'Guide', thought: 'I can trust that promise.', inferred: true }];
    const line = 'I told the Guide that I remembered our promise.';
    const sources = [{ index: 4, role: 'user', speaker: 'Reader', text: line }];
    const thought = { who: 'Captain Guide', thought: 'I thought I was the only one who remembered.', inferred: true };
    const update = readTrackerUpdate(JSON.stringify({ clock: null, bonds: [{ ...cue(line), pair: ['Guide', 'Reader'], spark: 9, grudge: 2 }],
        thoughts: [{ ...cue(line), ...thought }, { ...cue(line), who: 'Reader', thought: 'I wonder what she thinks.', inferred: true }],
    }), state, sources);
    const next = foldTrackerUpdate(state, update);
    expect(next.thoughts).toEqual([{ ...thought, who: 'Guide' }]);
    expect(next.bonds).toEqual([{ ...previousBond, spark: 9, grudge: 2 }]);
    expect(next.events).toEqual([]);
});

test('recovers a reply-scoped inference and still checks literal quoted thoughts', () => {
    const [reply] = row('The Guide hesitated. *I know that voice,* she thought.');
    const inferred = { who: 'Guide', thought: 'I should keep quiet.', inferred: true };
    const direct = { who: 'Guide', thought: 'I know that voice', inferred: false };
    const response = JSON.stringify({ thoughts: [
        { ...inferred, who: 'Reader' },
        { ...inferred, thought: 'She’s determined to keep quiet.' },
        { ...inferred, message: 3 },
        { ...direct, ...cue('The Guide hesitated') },
        direct,
        inferred,
        { ...direct, ...cue(direct.thought) },
    ] });
    expect(readRetriedThoughts(response, reply, 'Reader')).toEqual([inferred, direct]);
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [] });
    expect(readTrackerUpdate('{"clock":null,"bonds":[]}', state, [reply]).thoughts).toEqual([]);
});

test('keeps a complete paragraph and strips unfinished text from older saves', () => {
    const firstSentence = 'I should ask Dr. Ishida before I leave.';
    const paragraph = `${firstSentence} I want to hear what happened at the bridge, and I want to settle it in my own mind before I tell the others that everything is under control.`;
    const oversizedSentence = `I am thinking about ${'the keys on the table and '.repeat(11)}where I left my bag.`;
    const verbose = `${paragraph} ${oversizedSentence}`;
    const subject = { who: 'Guide', thought: verbose, inferred: true };
    const line = 'The Guide looked at the door.';
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [], cast: { present: ['Guide'] } });
    const response = thoughts => JSON.stringify({ clock: null, bonds: [], thoughts });
    const source = cue(line);
    const complete = [{ ...subject, thought: paragraph }];
    expect(readTrackerUpdate(response([{ ...subject, ...source }]), state, row(line)).thoughts).toEqual(complete);
    expect(privateThoughts([{ ...subject, thought: verbose.slice(0, 200) }])).toEqual(complete);
    expect(privateThoughts([{ ...subject, thought: `${firstSentence} ${oversizedSentence}`.slice(0, 200) }])).toEqual([{ ...subject, thought: firstSentence }]);

    expect(readTrackerUpdate(response([{ ...subject, ...source, thought: oversizedSentence }]), state, row(line)).thoughts).toEqual([]);
});

test('accepts a quoted message number and typographic quotes in reply evidence', () => {
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [], cast: { present: ['Reader'] } });
    const line = 'The next morning, the Guide returned. *I’ll look for the key,* she thought.';
    const evidence = quote => ({ message: '4', quote });
    const update = readTrackerUpdate(JSON.stringify({
        clock: evidence('The next morning'),
        event: { ...evidence('the Guide returned'), kind: 'event', text: 'The Guide returned.' },
        present: ['Guide'], castEvidence: evidence('the Guide returned'), bonds: [],
        thoughts: [{ ...evidence('I\'ll look for the key'), who: 'Guide', thought: 'I\'ll look for the key', inferred: false }],
    }), state, row(line));
    expect(foldTrackerUpdate(state, update)).toMatchObject({
        clock: { date: '2017-08-31', part: 'morning' },
        events: [{ date: '2017-08-31', kind: 'event', text: 'The Guide returned.' }],
        cast: { present: ['Guide'] },
        thoughts: [{ who: 'Guide', thought: 'I’ll look for the key', inferred: false }],
    });
});

test('logs a new calendar day once and keeps plans separate from same-day scene events', () => {
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock: { date: clock.date, time: '09:00' },
        events: [{ date: clock.date, text: 'Morning arrival.' }, { date: '2017-08-31', time: '17:00', kind: 'plan', text: 'Board the train.' }] });
    const read = (state, line, update) => foldTrackerUpdate(state,
        readTrackerUpdate(JSON.stringify({ clock: null, bonds: [], thoughts: [], ...update }), state, row(line)));
    const line = 'Ten minutes later, the bell rang.';
    const sameDay = read(state, line, { clock: cue('Ten minutes later'), event: { ...cue(line), text: 'A bell rang.' } });
    expect(sameDay.events).toEqual(state.events);
    expect(sameDay.clock.time).toBe('09:10');

    const nextDay = read(sameDay, 'The next morning, we reached the station.', { clock: cue('The next morning') });
    expect(nextDay.events.filter(event => event.kind === 'event')).toEqual([
        { date: clock.date, kind: 'event', text: 'Morning arrival.' },
        { date: '2017-08-31', kind: 'event', text: 'A new story day begins.' },
    ]);
    const legacyEvent = { date: '2017-08-31', kind: 'event', text: 'Another bell rang.' };
    expect(foldTrackerUpdate(nextDay, { clock: null, event: legacyEvent, bonds: [], thoughts: [] }).events).toEqual(nextDay.events);
    expect(nextDay.events.find(event => event.kind === 'plan')).toMatchObject({ time: '17:00', text: 'Board the train.' });
});

test('keeps offscreen and one-sided bonds with absolute scores until a permanent separation is confirmed', () => {
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [], cast: { present: ['Reader'] } });
    const line = 'The Guide still had feelings for the Archivist, who had never shown any interest.';
    const history = readBondHistory(JSON.stringify({ bonds: [{ ...cue(line), pair: ['Guide', 'Archivist'], spark: 12, attractionFrom: ['Guide'] }] }), row(line));
    const established = { ...state, bonds: applyBondUpdates(state.bonds, history) };
    expect(established.bonds).toEqual([{ pair: ['Guide', 'Archivist'], spark: 12, grudge: 0, attractionFrom: ['Guide'] }]);
    const read = (state, line, bonds = []) => foldTrackerUpdate(state,
        readTrackerUpdate(JSON.stringify({ clock: null, bonds, thoughts: [] }), state, row(line)));
    expect(read(established, 'The Reader left the building.').bonds).toEqual(established.bonds);
    const evidence = 'The Guide was still angry with the Archivist.';
    const changes = read(established, evidence, [{ ...cue(evidence), pair: ['Archivist', 'Guide'], grudge: 25 }]);
    expect(changes.bonds[0]).toMatchObject({ spark: 12, grudge: 20, attractionFrom: ['Guide'] });

    const temporary = 'Guide would not meet Archivist again until summer.';
    expect(read(changes, temporary, [{ ...cue('Guide would not meet Archivist again'), pair: ['Guide', 'Archivist'], retire: true }]).bonds).toEqual(changes.bonds);
    const final = 'Guide would never meet Archivist again.';
    const retired = read(changes, final, [{ ...cue(final), pair: ['Guide', 'Archivist'], retire: true }]);
    expect(retired.bonds[0].retired).toBe(true);
    expect(buildTrackerPrompt(retired, [])).not.toContain('"pair":["Guide","Archivist"]');
});

test('records independent sparks, grudges, and neutral bonds for offscreen and minor characters', () => {
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [],
        cast: { present: ['Reader'] }, bonds: [{ pair: ['Scarlet', 'Blue'], spark: 0, grudge: 4 }] });
    const line = 'The Scribe still had a crush on the Courier. The Courier resented the Guide. The Guide and Scribe agreed to work together.';
    const history = readBondHistory(JSON.stringify({ bonds: [
        { ...cue('Scribe still had a crush on the Courier'), pair: ['Scribe', 'Courier'], spark: 8, attractionFrom: ['Scribe'] },
        { ...cue('Courier resented the Guide'), pair: ['Courier', 'Guide'], grudge: 9 },
        { ...cue('Guide and Scribe agreed to work together'), pair: ['Guide', 'Scribe'], spark: 0, grudge: 0 },
        { ...cue('No supporting connection'), pair: ['Reader', 'Courier'], spark: 0 },
    ] }), row(line));
    const bonds = applyBondUpdates(state.bonds, history);
    expect(bonds).toEqual([
        { pair: ['Scarlet', 'Blue'], spark: 0, grudge: 4 },
        { pair: ['Scribe', 'Courier'], spark: 8, grudge: 0, attractionFrom: ['Scribe'] },
        { pair: ['Courier', 'Guide'], spark: 0, grudge: 9 },
        { pair: ['Guide', 'Scribe'], spark: 0, grudge: 0 },
    ]);
    expect(buildTrackerPrompt({ ...state, bonds }, [])).toContain('"pair":["Courier","Guide"],"spark":0,"grudge":9');
});

test('rechecks omitted pairs against their own excerpts and retains separately evidenced scores', () => {
    const cast = { present: ['Guide', 'Reader'], known: ['Guide', 'Reader', 'Courier'] };
    const bonds = [{ pair: ['Guide', 'Reader'], spark: 18, grudge: 0 }];
    const { sources, focusPairs } = focusUntrackedBonds(cast, bonds, [
        { title: 'Courier’s last visit', text: 'Reader didn’t return\n the Courier’s affection.' },
        { title: 'The station argument', text: 'Courier resented the Guide.' },
        { title: 'A later dispute', text: 'Reader still resented the Courier.' },
    ]);
    expect(focusPairs).toEqual([{ pair: ['Reader', 'Courier'], messages: [0, 2] }, { pair: ['Guide', 'Courier'], messages: [1] }]);
    const updates = readBondHistory(JSON.stringify({ bonds: [
        { message: '0', quote: 'Reader didn\'t return the Courier\'s affection', pair: ['Courier', 'Reader'], spark: '6', attractionFrom: ['Courier'] },
        { message: 2, quote: 'Reader still resented the Courier', pair: ['Reader', 'Courier'], grudge: '3' },
        { message: 1, quote: 'Courier resented the Guide', pair: ['Courier', 'Guide'], grudge: 8 },
        { message: 2, quote: 'Reader still resented the Courier', pair: ['Courier', 'Guide'], grudge: 20 },
        { message: 1, quote: 'Courier befriended the Guide', pair: ['Courier', 'Guide'], spark: 9 },
    ] }), sources, focusPairs);
    expect(applyBondUpdates(bonds, updates)).toEqual([
        bonds[0],
        { pair: ['Courier', 'Reader'], spark: 6, grudge: 3, attractionFrom: ['Courier'] },
        { pair: ['Courier', 'Guide'], spark: 0, grudge: 8 },
    ]);
});

test('admits a side character with direct story evidence and keeps author-seeded offscreen pairs in scope', () => {
    const authored = { pair: ['Visitor', 'Guide'], spark: 4, grudge: 0 };
    const { state } = parseTimeline({ format: trackerFormat, name: 'Story', clock, events: [],
        cast: { present: ['Reader'] }, bonds: [authored] });
    const evidence = 'The Courier asked the Reader to dance and blushed at the answer.';
    const features = { ...defaultTrackerFeatures, cast: false };
    const update = readTrackerUpdate(JSON.stringify({ clock: null, thoughts: [], bonds: [
        { ...cue(evidence), pair: ['Courier', 'Reader'], spark: 5, attractionFrom: ['Courier'] },
        { ...cue(evidence), pair: ['Ancestor', 'Reader'], spark: 9 },
    ] }), state, row(evidence), features);
    const next = foldTrackerUpdate(state, update);
    expect(next.bondActors).toEqual(['Visitor', 'Guide', 'Courier', 'Reader']);
    expect(bondsInRoster(next.bonds, bondRoster(next.cast, next.bondActors))).toEqual([
        authored,
        { pair: ['Courier', 'Reader'], spark: 5, grudge: 0, attractionFrom: ['Courier'] },
    ]);
});
