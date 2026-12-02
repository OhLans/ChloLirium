/** A tab may reload inside the debounce interval. Keep only its unsaved group fields, scoped to its account. */
export function createGroupSaveRecovery(saves, getOwner, getStorage = () => window.sessionStorage) {
    let owner = null, journalExists = false, restoring = false;
    const key = () => 'chlo.group-autosave.v1:' + encodeURIComponent(owner);

    function checkpoint() {
        if (!saves.hasPending() && !journalExists) return true;
        if (!owner || owner !== getOwner()) return false;
        try {
            const storage = getStorage();
            const records = saves.checkpoint();
            if (records.length) storage.setItem(key(), JSON.stringify(records));
            else storage.removeItem(key());
            journalExists = records.length > 0;
            return true;
        } catch {
            // In private mode or at quota, keep the live draft and let beforeunload warn instead.
            return false;
        }
    }

    function restoreOnce(groups) {
        const account = getOwner();
        if (!account || owner) return;
        owner = account;
        try {
            const raw = getStorage().getItem(key());
            if (!raw) return;
            journalExists = true;
            restoring = true;
            saves.restore(groups, JSON.parse(raw));
        } catch (error) {
            console.warn('Could not read the group settings recovery record', error);
        } finally {
            restoring = false;
            if (journalExists) checkpoint();
        }
    }

    return { checkpoint, restoreOnce, changed() { if (journalExists && !restoring) checkpoint(); } };
}
