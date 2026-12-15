import { saveMetadata, saveSettings, saveSettingsDebounced } from '../../../script.js';
import { cancelDebouncedMetadataSave } from '../../extensions.js';
import { cancelDebounce } from '../../utils.js';
import { QuickReplySet } from './src/QuickReplySet.js';
import { t } from '../../i18n.js';

export function createDraft(set = new QuickReplySet()) {
    const snapshot = JSON.stringify(set);
    const data = JSON.parse(snapshot);
    const fresh = !set.name;
    data.presentation ??= { layout: fresh ? 'menu' : 'buttons', label: '', icon: '', showLabel: true, showActive: false };
    if (fresh) {
        data.name = '';
        data.presentation.icon = 'cl-svg-character-management';
    }
    const originals = new Map(data.qrList.map((row, i) => [row, set.qrList[i]]));
    const baseline = JSON.stringify(data);
    return {
        set, data, fresh, originals, snapshot,
        assignment: null,
        get dirty() {
            return this.assignment !== null || JSON.stringify(data) !== baseline;
        },
        add(item) {
            data.idIndex = Math.max(data.idIndex || 0, ...data.qrList.map(row => Number(row.id) || 0)) + 1;
            const row = { ...item, id: data.idIndex };
            data.qrList.push(row);
            return row;
        },
    };
}

export async function saveDraft(draft, api, scopes) {
    const { data, set, fresh, assignment } = draft;
    if (fresh) {
        data.name = data.name.trim();
        if (!data.name || /[\\/:*?"<>|]/.test(data.name) || data.name.length > 200) {
            toastr.warning(t`Enter a valid set name.`);
            return false;
        }
        if (api.listSets().some(name => name.toLowerCase() === data.name.toLowerCase())) {
            toastr.warning(t`A set with that name already exists.`);
            return false;
        }
    }
    if (set.isDeleted || (!fresh && (!QuickReplySet.list.includes(set) || JSON.stringify(set) !== draft.snapshot))) {
        toastr.warning(t`The set changed elsewhere. Reopen it before editing.`);
        return false;
    }
    const groups = scopes();
    if (assignment && assignment.config && !groups.some(group => group.config === assignment.config)) {
        toastr.warning(t`The chat changed. Choose where to display this set again.`);
        return false;
    }
    if (data.qrList.some(row => !draft.originals.has(row) && row.contextList?.some(link => !QuickReplySet.get(link.set)))) {
        toastr.warning(t`A linked set is missing. Remove the submenu or restore its set.`);
        return false;
    }
    if (!await set.saveDraft(draft)) {
        toastr.error(t`Could not save your edits. Your draft is still open.`);
        return false;
    }
    if (fresh) QuickReplySet.list.push(set);
    api.settingsUi.rerender();
    if (assignment) {
        const chat = groups.find(group => group.id === 'chat').config;
        const updateChat = chat && (chat.hasSet(set) || chat === assignment.config);
        for (const { config } of groups) {
            if (!config) continue;
            if (config === assignment.config) {
                const link = config.setList.find(link => link.set === set);
                if (!link) config.addSet(set);
                else if (!link.isVisible) {
                    link.isVisible = true;
                    config.updateSetListDom();
                    config.update();
                }
            } else if (config.hasSet(set)) config.removeSet(set);
        }
        // Save set is an explicit commit. A reload must not lose the display
        // assignment while the ordinary settings and metadata timers are pending.
        cancelDebounce(saveSettingsDebounced);
        if (updateChat) cancelDebouncedMetadataSave();
        await Promise.all([saveSettings(), updateChat && saveMetadata()]);
    }
    return true;
}
