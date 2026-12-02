import { jest } from '@jest/globals';
import { createGroupAutosave } from '../public/scripts/util/group-autosave.js';
import { createGroupSaveRecovery } from '../public/scripts/util/group-save-recovery.js';

function gate() {
    let finish;
    const promise = new Promise(resolve => { finish = resolve; });
    return { promise, finish };
}

function fixture(overrides = {}) {
    const write = jest.fn(async () => {}), refresh = jest.fn(), changed = jest.fn(), report = jest.fn();
    const saves = createGroupAutosave({ delay: 1000, write, refresh, changed, report, ...overrides });
    const load = raw => {
        const read = saves.startRead();
        try { return saves.fromRead(read, raw); } finally { saves.endRead(read); }
    };
    return { saves, load, write, refresh, report };
}

afterEach(() => jest.useRealTimers());

test('an immediate edit waits behind an older write to the same group without blocking another group', async () => {
    jest.useFakeTimers();
    const started = gate(), release = gate(), sent = [];
    const { saves, load, refresh } = fixture({ write: async group => {
        sent.push([group.id, group.name]);
        if (group.name === 'first') { started.finish(); await release.promise; }
    } });
    const a = load({ id: 'a', name: 'before' }), b = load({ id: 'b', name: 'before' });
    a.name = 'first';
    const first = saves.queue(a, true, true);
    await started.promise;
    a.name = 'second';
    saves.queue(a, false, false);
    a.name = 'last';
    const last = saves.queue(a, true, false);
    b.name = 'separate';
    await saves.queue(b, true, false);
    expect(sent).toEqual([['a', 'first'], ['b', 'separate']]);
    release.finish();
    expect(await Promise.all([first, last])).toEqual([true, true]);
    expect(sent).toEqual([['a', 'first'], ['b', 'separate'], ['a', 'last']]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(saves.hasPending()).toBe(false);
});

test('a late group-list response cannot undo a write or confirmed deletion', async () => {
    const { saves, load } = fixture();
    const stale = saves.startRead();
    try {
        const a = load({ id: 'a', name: 'before' });
        a.name = 'saved';
        await saves.queue(a, true, false);
        expect(saves.fromRead(stale, { id: 'a', name: 'before' }).name).toBe('saved');
        await saves.remove('a', async () => {});
        expect(saves.fromRead(stale, { id: 'a', name: 'before' })).toBeNull();
    } finally { saves.endRead(stale); }
});

test('an edit rejected because another tab deleted the group clears its draft and refreshes the library', async () => {
    const gone = Object.assign(new Error('Group is gone'), { status: 404 });
    const { saves, load, refresh, report } = fixture({ write: async () => { throw gone; } });
    const group = load({ id: 'a', name: 'before' });
    group.name = 'stale edit';
    expect(await saves.queue(group, true, false)).toBe(false);
    expect(saves.checkpoint()).toEqual([]);
    expect(report).toHaveBeenCalledWith(group, 'missing', gone);
    expect(refresh).toHaveBeenCalledTimes(1);
});

test('deletion waits for a sent edit; failed deletion resumes an unsent edit', async () => {
    jest.useFakeTimers();
    const started = gate(), finish = gate(), writes = [];
    const { saves, load } = fixture({ write: async group => {
        writes.push(group.name);
        if (group.name === 'sent') { started.finish(); await finish.promise; }
    } });
    const a = load({ id: 'a', name: 'before' });
    a.name = 'sent';
    const write = saves.queue(a, true, false);
    await started.promise;
    a.name = 'not needed after deletion';
    saves.queue(a, false, false);
    const remove = jest.fn(async () => {});
    const deletion = saves.remove('a', remove);
    expect(remove).not.toHaveBeenCalled();
    finish.finish();
    await Promise.all([write, deletion]);
    expect(writes).toEqual(['sent']);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(saves.hasPending()).toBe(false);

    const b = load({ id: 'b', name: 'before' });
    b.name = 'still wanted';
    saves.queue(b, false, false);
    await expect(saves.remove('b', async () => { throw Error('rejected'); })).rejects.toThrow('rejected');
    await jest.advanceTimersByTimeAsync(1000);
    expect(writes).toEqual(['sent', 'still wanted']);

    const c = load({ id: 'c', name: 'before' });
    const reply = gate();
    const removing = saves.remove('c', async () => { await reply.promise; throw Error('rejected'); });
    c.name = 'typed during deletion';
    saves.queue(c, false, false);
    await jest.advanceTimersByTimeAsync(1000);
    expect(writes).not.toContain(c.name);
    reply.finish();
    await expect(removing).rejects.toThrow('rejected');
    await jest.advanceTimersByTimeAsync(1000);
    expect(writes.at(-1)).toBe(c.name);
    expect(saves.hasPending()).toBe(false);
});

test('recovery saves only changed fields, preserves unrelated remote changes, and never restores a deleted group', async () => {
    jest.useFakeTimers();
    const first = fixture();
    const a = first.load({ id: 'a', name: 'before', members: ['One'], chats: ['private-filename'], chat_size: 1 });
    a.name = 'typed'; a.chat_size = 100;
    first.saves.queue(a, false, false);
    const record = JSON.parse(JSON.stringify(first.saves.checkpoint()));
    expect(record[0].fields.map(f => f.key)).toEqual(['name']);
    const second = fixture();
    const newest = second.load({ id: 'a', name: 'before', members: ['Two'], chats: ['private-filename'], chat_size: 120 });
    second.saves.restore([newest], [...record, { ...record[0], id: 'deleted' }]);
    await jest.advanceTimersByTimeAsync(1000);
    expect(second.write).toHaveBeenCalledTimes(1);
    expect(second.write.mock.calls[0][0]).toEqual({ id: 'a', name: 'typed', members: ['Two'], chats: ['private-filename'], chat_size: 120 });
    second.saves.restore([newest], record);
    expect(second.saves.hasPending()).toBe(false);
});

test('overlapping recovery changes require a choice; ordinary autosave does not silently overwrite the server', async () => {
    jest.useFakeTimers();
    const record = [{ id: 'a', fields: [{ key: 'name', from: 'before', to: 'my edit' }] }];
    const { saves, load, write } = fixture();
    const a = load({ id: 'a', name: 'other edit' });
    saves.restore([a], record);
    expect(saves.errorFor('a')).toBe('conflict');
    expect(a.name).toBe('my edit');
    expect(saves.queue(a, true, false)).toBe(false);
    await jest.advanceTimersByTimeAsync(2000);
    expect(write).not.toHaveBeenCalled();
    expect(saves.discard('a')).toBe(true);
    expect(a.name).toBe('other edit');
    saves.restore([a], record);
    expect(await saves.retry('a')).toBe(true);
    expect(write.mock.calls[0][0]).toEqual({ id: 'a', name: 'my edit' });
});

test('a failed write is recoverable in the same tab and account; blocked storage cannot promise recovery', async () => {
    const first = fixture({ write: async () => { throw Error('offline'); } });
    const store = new Map(), storage = {
        setItem: (key, value) => store.set(key, value), getItem: key => store.get(key), removeItem: key => store.delete(key),
    };
    let account = 'one';
    const journal = createGroupSaveRecovery(first.saves, () => account, () => storage);
    const a = first.load({ id: 'a', name: 'before' });
    journal.restoreOnce([a]);
    a.name = 'unsaved';
    expect(await first.saves.queue(a, true, true)).toBe(false);
    expect(first.refresh).not.toHaveBeenCalled();
    expect(journal.checkpoint()).toBe(true);
    account = 'two';
    expect(journal.checkpoint()).toBe(false);
    const other = fixture(), g2 = other.load({ id: 'a', name: 'not mine' });
    createGroupSaveRecovery(other.saves, () => account, () => storage).restoreOnce([g2]);
    expect(g2.name).toBe('not mine');
    expect(other.saves.hasPending()).toBe(false);
    account = 'one';
    const recovered = fixture(), g1 = recovered.load({ id: 'a', name: 'before' });
    const same = createGroupSaveRecovery(recovered.saves, () => account, () => storage);
    same.restoreOnce([g1]);
    expect(recovered.saves.errorFor('a')).toBe('failed');
    expect(g1.name).toBe('unsaved');
    const blocked = createGroupSaveRecovery(recovered.saves, () => account, () => ({ getItem: () => null, setItem: () => { throw Error('quota'); } }));
    blocked.restoreOnce([g1]);
    expect(blocked.checkpoint()).toBe(false);
    await recovered.saves.retry('a');
    same.changed();
    expect(store.size).toBe(0);
});
