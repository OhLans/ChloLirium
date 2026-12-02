import { readView } from '../view.js';
import { t } from '../../i18n.js';

/** Mount before any direct control bindings or extensions initialize. */
export async function mountGroupBuilder() {
    const host = document.getElementById('rm_group_chats_block');
    host.replaceChildren(await readView(new URL('./drawer.html', import.meta.url)));
}

export function closeMemberWindow(restoreFocus = false) {
    const panel = document.getElementById('groupMemberListPopout');
    if (!panel) return;
    panel.remove();
    const trigger = document.getElementById('groupCurrentMemberPopoutButton');
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && trigger.getClientRects().length) trigger.focus();
}

/** The floating roster owns its list and pager; no drawer controls or IDs are copied. */
export function toggleMemberWindow() {
    if (document.getElementById('groupMemberListPopout')) {
        closeMemberWindow(true);
        return null;
    }
    const panel = document.getElementById('group-roster-window-template').content.firstElementChild.cloneNode(true);
    document.getElementById('movingDivs').append(panel);
    document.getElementById('groupCurrentMemberPopoutButton').setAttribute('aria-expanded', 'true');
    panel.querySelector('#groupMemberListPopoutClose').addEventListener('click', () => closeMemberWindow(true));
    panel.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.stopPropagation();
            closeMemberWindow(true);
        }
    });
    return panel;
}

/** Healthy autosaves need no notice; failed or conflicting drafts remain actionable. */
export function renderGroupSaveNotice(state) {
    const notice = document.getElementById('chlo-group-save-notice');
    if (!notice || (notice.dataset.state || '') === state) return;
    notice.dataset.state = state;
    notice.hidden = !state;
    const conflict = state === 'conflict';
    notice.querySelector('[role="status"]').textContent = conflict
        ? t`This group changed elsewhere. Choose which settings to keep.`
        : state ? t`Your group settings haven’t been saved.` : '';
    notice.querySelector('#chlo-group-save-retry').textContent = conflict ? t`Save my changes` : t`Retry save`;
    notice.querySelector('#chlo-group-save-discard').hidden = !conflict;
}
