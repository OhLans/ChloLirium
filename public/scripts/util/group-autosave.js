// Group definitions are JSON on disk. Chat transcripts are saved by a different path.
const copy = value => JSON.parse(JSON.stringify(value));
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const serverFields = new Set(['id', 'chat_size', 'date_last_chat', 'date_added', 'create_date', 'chat_metadata', 'past_metadata', '__proto__', 'constructor', 'prototype']);

function changes(base, group, sending = null) {
    const fields = [];
    for (const key of new Set([...Object.keys(base), ...Object.keys(group), ...Object.keys(sending || {})])) {
        if (serverFields.has(key)) continue;
        const from = base[key], to = group[key];
        if (equal(from, to) && (!sending || equal(sending[key], to))) continue;
        const field = { key, from, to };
        if (sending) field.sending = { value: sending[key] };
        fields.push(field);
    }
    return fields;
}

// Apply the user's fields to the latest file while detecting edits to the same field.
function mergeFields(group, fields) {
    let different = false, conflict = false;
    for (const field of fields) {
        if (!field || typeof field.key !== 'string' || serverFields.has(field.key)) continue;
        const value = group[field.key];
        if (equal(value, field.to)) continue;
        if (!equal(value, field.from) && !(field.sending && equal(value, field.sending.value))) conflict = true;
        if (Object.hasOwn(field, 'to') && field.to !== undefined) group[field.key] = field.to;
        else delete group[field.key];
        different = true;
    }
    return { different, conflict };
}

function replaceContents(group, saved) {
    for (const key of Object.keys(group)) if (!Object.hasOwn(saved, key)) delete group[key];
    Object.assign(group, saved);
}

/** Coalesce edits per group, serialize its writes, and protect edits while a library read is outstanding. */
export function createGroupAutosave({ delay, write, refresh, changed, report }) {
    const baseline = new WeakMap(), revisions = new WeakMap();
    const pending = new Map();
    const deleting = new Set();
    const reads = new Set();

    function protect(id, value) {
        for (const read of reads) read.set(id, value);
    }

    function startRead() {
        const read = new Map(Array.from(pending, ([id, entry]) => [id, entry.group]));
        reads.add(read);
        return read;
    }

    function fromRead(read, group, revision) {
        if (read.has(group.id)) return read.get(group.id); // null means deletion was confirmed during this read
        baseline.set(group, copy(group));
        revisions.set(group, revision);
        return group;
    }

    function entryFor(group) {
        let entry = pending.get(group.id);
        if (!entry) {
            entry = { group, version: 0, reload: false, error: '', timer: null, busy: null, sending: null };
            pending.set(group.id, entry);
        }
        entry.group = group;
        protect(group.id, group);
        return entry;
    }

    async function drain(entry) {
        const id = entry.group.id;
        let rebases = 0;
        while (!deleting.has(id)) {
            const version = entry.version;
            try {
                entry.sending = copy(entry.group);
                const revision = await write(entry.sending, revisions.get(entry.group));
                revisions.set(entry.group, revision);
                baseline.set(entry.group, entry.sending);
            } catch (error) {
                if (error.status === 404) {
                    pending.delete(id);
                    protect(id, null);
                    changed();
                    report(entry.group, 'missing', error);
                    if (!deleting.has(id)) await refresh();
                    return false;
                }
                if (error.status === 412 && error.current && error.revision) {
                    const fields = changes(baseline.get(entry.group) || {}, entry.group);
                    const remote = copy(error.current);
                    for (const key of ['chat_size', 'date_last_chat', 'date_added', 'create_date']) {
                        if (Object.hasOwn(entry.group, key)) remote[key] = entry.group[key];
                    }
                    baseline.set(entry.group, copy(remote));
                    revisions.set(entry.group, error.revision);
                    const { different, conflict } = mergeFields(remote, fields);
                    replaceContents(entry.group, remote);
                    if (!different) {
                        pending.delete(id);
                        changed();
                        if (entry.reload && !deleting.has(id)) await refresh();
                        return true;
                    }
                    if (!conflict && ++rebases <= 1) continue;
                    entry.error = conflict ? 'conflict' : 'failed';
                    changed();
                    if (!deleting.has(id)) report(entry.group, entry.error, error);
                    return false;
                }
                if (entry.version !== version && !deleting.has(id)) continue;
                entry.error = 'failed';
                changed();
                if (!deleting.has(id)) report(entry.group, 'failed', error);
                return false;
            } finally {
                entry.sending = null;
            }
            if (entry.version !== version) continue;
            pending.delete(id);
            changed();
            if (entry.reload && !deleting.has(id)) await refresh();
            return true;
        }
        return false;
    }

    function flush(entry) {
        clearTimeout(entry.timer);
        if (!entry.busy) {
            // Install the promise before starting callbacks; a refresh may re-enter the group domain.
            entry.busy = Promise.resolve().then(() => drain(entry)).finally(() => { entry.busy = null; });
        }
        return entry.busy;
    }

    function queue(group, immediate, reload) {
        const entry = entryFor(group);
        entry.version++;
        entry.reload ||= reload;
        if (deleting.has(group.id) || entry.error === 'conflict') {
            // Retain edits during deletion in case it fails; only explicit retry may override a conflict.
            changed();
            return false;
        }
        entry.error = '';
        changed();
        if (immediate) return flush(entry);
        if (!entry.busy) {
            clearTimeout(entry.timer);
            entry.timer = setTimeout(() => { void flush(entry); }, delay);
        }
        return true;
    }

    function retry(id) {
        const entry = pending.get(id);
        if (!entry || deleting.has(id)) return false;
        entry.error = '';
        changed();
        return flush(entry);
    }

    async function remove(id, performDelete) {
        if (deleting.has(id)) return false;
        deleting.add(id);
        const entry = pending.get(id);
        clearTimeout(entry?.timer);
        try {
            if (entry?.busy) await entry.busy;
            await performDelete();
            pending.delete(id);
            protect(id, null);
            changed();
            return true;
        } finally {
            deleting.delete(id);
            // A failed deletion must not cancel an edit the user still intends to keep.
            const retained = pending.get(id);
            if (retained && !retained.error) queue(retained.group, false, retained.reload);
        }
    }

    // Only the fields the user changed enter the tab's recovery journal. No derived metadata or transcripts.
    function checkpoint() {
        const records = [];
        for (const [id, entry] of pending) {
            const fields = changes(baseline.get(entry.group) || {}, entry.group, entry.sending);
            if (fields.length) records.push({ id, fields, error: entry.error });
        }
        return records;
    }

    function restore(groups, records) {
        if (!Array.isArray(records)) return;
        const byId = new Map(groups.map(group => [group.id, group]));
        for (const record of records) {
            const group = byId.get(record?.id);
            if (!group || pending.has(group.id) || !Array.isArray(record.fields)) continue;
            const { different, conflict } = mergeFields(group, record.fields);
            if (!different) continue;
            const entry = entryFor(group);
            entry.error = conflict || record.error === 'conflict' ? 'conflict' : record.error === 'failed' ? 'failed' : '';
            if (!entry.error) queue(group, false, false);
            else report(group, entry.error);
        }
    }

    function discard(id) {
        const entry = pending.get(id);
        if (!entry?.error || entry.busy || deleting.has(id)) return false;
        clearTimeout(entry.timer);
        pending.delete(id);
        const saved = baseline.get(entry.group);
        if (saved) {
            replaceContents(entry.group, copy(saved));
            protect(id, entry.group);
        }
        changed();
        return true;
    }

    return {
        queue, retry, remove, discard, startRead, fromRead, endRead: read => reads.delete(read),
        checkpoint, restore, hasPending: () => pending.size > 0, errorFor: id => pending.get(id)?.error || '',
    };
}
