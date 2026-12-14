import { t } from '../../i18n.js';
import { Popup, POPUP_RESULT } from '../../popup.js';

export const replyName = reply => reply.label || reply.title || t`Untitled reply`;
export const replyCount = count => count === 1 ? t`1 reply` : t`${count} replies`;

// A null value selects the set itself. Choosing replies individually always
// keeps their parent, even if the user checks the last remaining reply.
export class LibrarySelection extends Map {
    get count() {
        let count = 0;
        for (const replies of this.values()) count += replies?.size ?? 1;
        return count;
    }

    check(item, reply, checked) {
        if (!reply) {
            if (checked) this.set(item, null);
            else this.delete(item);
            return;
        }
        const selected = this.get(item);
        if (selected === null && checked) return;
        const replies = selected === null ? new Set(item.qrList) : selected ?? new Set();
        if (checked) replies.add(reply);
        else replies.delete(reply);
        if (replies.size) this.set(item, replies);
        else this.delete(item);
    }
}

export async function confirmDeletion(selection) {
    const targets = [];
    const list = document.createElement('ul');
    list.className = 'chlo-qr-delete-list';
    for (const [item, replies] of selection) {
        targets.push({ item, name: item.name, replies, contents: replies ? null : item.qrList.slice() });
        const line = document.createElement('li');
        const name = document.createElement('strong');
        name.textContent = item.name;
        line.append(name);
        if (replies) {
            for (const reply of replies) {
                const label = document.createElement('div');
                label.textContent = replyName(reply);
                line.append(label);
            }
        } else {
            line.append(' · ', t`Entire set`, ' · ', replyCount(item.qrList.length));
        }
        list.append(line);
    }
    const result = await Popup.show.confirm(t`Delete from Quick Replies?`, list.outerHTML + t`This cannot be undone.`, {
        okButton: t`Delete`, cancelButton: t`Cancel`, defaultResult: POPUP_RESULT.NEGATIVE,
    });
    return result === POPUP_RESULT.AFFIRMATIVE ? targets : null;
}

// One request per affected set. Preserve failed selections so the user can
// retry them without repeating successful writes.
export async function deleteSelection(api, selection, targets) {
    let removedSets = false;
    for (const { item, name, replies, contents } of targets) {
        // A set can be replaced or edited by an add-on while the dialog is open.
        if (api.getSetByName(name) !== item) continue;
        if (contents && (item.qrList.length !== contents.length || contents.some((reply, i) => item.qrList[i] !== reply))) continue;
        try {
            const success = replies ? await item.deleteReplies(replies) : await item.delete();
            if (!success) continue;
            selection.delete(item);
            if (!replies) removedSets = true;
        } catch (error) {
            console.error('Could not update Quick Reply set', item.name, error);
        }
    }
    if (removedSets) {
        api.settingsUi.removeDeletedSets();
        api.settingsUi.rerender();
    }
    if (selection.size) {
        const names = [...selection.keys()].map(item => item.name).join(', ');
        toastr.error(t`Could not delete the selections in ${names}.`, t`Quick Replies`, { escapeHtml: true });
    }
}
