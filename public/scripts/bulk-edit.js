import { characterGroupOverlay } from '../script.js';
import { BulkEditOverlay, BulkEditOverlayState, CharacterContextMenu } from './BulkEditOverlay.js';
import { event_types, eventSource } from './events.js';

const list = () => document.getElementById(BulkEditOverlay.containerId);
const visibleCards = () => [...list().getElementsByClassName(BulkEditOverlay.characterClass)];

function showSelection(state) {
    const selecting = state === BulkEditOverlayState.select;
    const tools = document.getElementById('rcp-bulk-tools');
    tools.hidden = !selecting;
    document.getElementById('bulkEditButton').setAttribute('aria-pressed', String(selecting));
    // Extensions can supply bulk actions outside the native toolbar.
    $('.bulkEditOptionElement').not(tools.querySelectorAll('.bulkEditOptionElement')).toggle(selecting);
    list().classList.toggle('bulk_select', selecting);
    for (const item of list().querySelectorAll('.bogus_folder_select, .group_select')) {
        item.classList.toggle('disabled', selecting);
    }

    for (const card of visibleCards()) {
        const previous = card.querySelector('.bulk_select_checkbox');
        if (!selecting) {
            previous?.remove();
        } else if (!previous) {
            const box = document.createElement('input');
            box.type = 'checkbox';
            box.className = 'bulk_select_checkbox';
            box.setAttribute('aria-label', card.querySelector('.ch_name')?.textContent || '');
            card.prepend(box);
        }
    }
    characterGroupOverlay.updateSelectedCount();
}

function toggleAll() {
    const cards = visibleCards();
    const selected = new Set(characterGroupOverlay.selectedCharacters);
    const unselected = cards.filter(card => !selected.has(Number(card.dataset.chid)));
    for (const card of unselected.length ? unselected : cards) {
        characterGroupOverlay.toggleSingleCharacter(card);
    }
}

export function initBulkEdit() {
    characterGroupOverlay.addStateChangeCallback(showSelection);
    document.getElementById('bulkEditButton').addEventListener('click', () => {
        if (characterGroupOverlay.state === BulkEditOverlayState.select) characterGroupOverlay.browseState();
        else characterGroupOverlay.selectState();
    });
    document.getElementById('bulkSelectAllButton').addEventListener('click', toggleAll);
    document.getElementById('bulkDeleteButton').addEventListener('click', () => characterGroupOverlay.handleContextMenuDelete());

    new CharacterContextMenu(characterGroupOverlay);
    eventSource.on(event_types.CHARACTER_PAGE_LOADED, characterGroupOverlay.onPageLoad);
}
