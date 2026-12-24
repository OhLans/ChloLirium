import { eventSource, event_types } from '../../../script.js';
import { deleteChatCompletionPreset, getPresetApplicationPromise, oai_settings, openai_settings, promptManager } from '../../openai.js';
import { escapeHtml } from '../../utils.js';
import { initPresetActions, updatePresetActions } from './actions.js';
import { editPresetCover } from './covers.js';
import { presetBlockCount, presetCover } from './presentation.js';
import { initPresetQuickControls } from './quick-controls.js';
import { initConfigurationWorkspace } from './shell.js';
import { confirmPromptSwitch } from './workspace.js';

let initialized = false;

/** A collection view over native presets; application/edit/save remain native. */
export function initPresetPanel() {
    if (initialized) return;
    const select = document.getElementById('settings_preset_openai');
    const collection = document.getElementById('chlo-preset-collection');
    const cards = document.getElementById('chlo-preset-cards');
    initPresetActions();
    const search = collection.querySelector('.chlo-preset-search');
    let catalogOrder = [];
    try {
        const saved = JSON.parse(localStorage.getItem('chlo-preset-library-order') ?? '[]');
        if (Array.isArray(saved)) catalogOrder = saved.filter(name => typeof name === 'string');
    } catch { /* Keep the native order if storage is unavailable. */ }
    const storeOrder = names => {
        catalogOrder = names;
        try { localStorage.setItem('chlo-preset-library-order', JSON.stringify(catalogOrder)); } catch { /* Session ordering remains usable. */ }
    };
    const saveCatalogOrder = () => storeOrder(Array.from(cards.children, card => card.dataset.name));
    const filter = () => {
        const query = search.value.toLocaleLowerCase().trim();
        for (const card of cards.children) card.toggleAttribute('hidden', !card.dataset.name.toLocaleLowerCase().includes(query));
        if ($(cards).sortable('option', 'disabled') !== Boolean(query)) $(cards).sortable('option', 'disabled', Boolean(query));
    };
    search.addEventListener('input', filter);

    // A selection only moves the active marker. Keep the covers, keyboard
    // focus, and sortable handles intact while the new preset is applied.
    const active = document.createElement('small');
    active.className = 'chlo-preset-active';
    active.textContent = 'Active';
    const syncSelection = () => {
        const name = oai_settings.preset_settings_openai;
        for (const card of cards.children) {
            const selected = card.dataset.name === name;
            if (card.classList.contains('selected') === selected) continue;
            card.classList.toggle('selected', selected);
            card.querySelector('.chlo-preset-open').setAttribute('aria-pressed', String(selected));
            if (selected) card.querySelector('.chlo-preset-card-footer').prepend(active);
            else if (card.contains(active)) active.remove();
        }
        updatePresetActions();
    };

    const render = () => {
        const focusName = document.activeElement?.matches('.chlo-preset-open')
            ? document.activeElement.closest('.chlo-preset-card')?.dataset.name : null;
        const options = [...select.options].filter(option => option.value !== 'gui');
        const positions = new Map(catalogOrder.map((name, index) => [name, index]));
        options.sort((a, b) => (positions.get(a.text) ?? Infinity) - (positions.get(b.text) ?? Infinity));
        active.remove();
        cards.innerHTML = options.map(option => {
            const preset = openai_settings[option.value] ?? {};
            const cover = presetCover(preset);
            const format = preset.chlo_preset?.format === 'Loom' ? ' · Loom blocks' : preset.chlo_preset?.format === 'Legacy' ? ' · Legacy' : '';
            return `<article class="chlo-preset-card" data-value="${escapeHtml(option.value)}" data-name="${escapeHtml(option.text)}" aria-label="${escapeHtml(option.text)}">
                <span class="chlo-preset-drag" role="button" tabindex="0" aria-label="Reorder ${escapeHtml(option.text)}; use Up or Down arrow keys" title="Drag to reorder presets">⠿</span>
                <button type="button" class="chlo-preset-cover" aria-label="Change image for ${escapeHtml(option.text)}" title="Change preset image">
                    <i class="fa-solid fa-book-open" aria-hidden="true"></i>
                    ${cover ? `<img src="${escapeHtml(cover)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
                    <span class="chlo-preset-cover-edit fa-solid fa-camera" aria-hidden="true"></span>
                </button>
                <button type="button" class="chlo-preset-open" aria-pressed="false">
                    <span class="chlo-preset-name">${escapeHtml(option.text)}</span>
                    <small>${presetBlockCount(preset)} blocks${format}</small>
                </button>
                <div class="chlo-preset-card-footer">
                    <div class="chlo-preset-card-buttons">
                        <button type="button" class="menu_button chlo-preset-edit">Edit</button>
                        <button type="button" class="menu_button chlo-preset-delete" aria-label="Delete ${escapeHtml(option.text)}">Delete</button>
                    </div>
                </div>
            </article>`;
        }).join('');
        filter();
        $(cards).sortable('refresh');
        syncSelection();
        if (focusName) {
            const focusedCard = [...cards.children].find(card => card.dataset.name === focusName && !card.hidden);
            focusedCard?.querySelector('.chlo-preset-open')?.focus({ preventScroll: true });
        }
    };

    $(cards).sortable({ items: '.chlo-preset-card', handle: '.chlo-preset-drag', axis: 'y', update: saveCatalogOrder });
    cards.addEventListener('error', event => {
        if (event.target instanceof HTMLImageElement) event.target.hidden = true;
    }, true);
    cards.addEventListener('keydown', event => {
        const handle = event.target.closest('.chlo-preset-drag');
        if (!handle) return;
        if (search.value.trim() || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const card = handle.closest('.chlo-preset-card');
        const sibling = event.key === 'ArrowUp' ? card.previousElementSibling : card.nextElementSibling;
        if (!sibling) return;
        if (event.key === 'ArrowUp') sibling.before(card);
        else sibling.after(card);
        saveCatalogOrder();
        handle.focus();
    });

    let selection = 0;
    collection.addEventListener('keydown', event => {
        // The Delete button already handles Enter natively.
        if (event.key === 'Enter' && event.target.closest('.chlo-preset-delete')) event.stopPropagation();
    });
    collection.addEventListener('click', async event => {
        const card = event.target.closest('.chlo-preset-card');
        if (!card) return;
        try {
            if (event.target.closest('.chlo-preset-cover')) { await editPresetCover(card.dataset.name); return; }
            if (event.target.closest('.chlo-preset-delete')) { await deleteChatCompletionPreset(card.dataset.name); return; }
            if (event.target.closest('.chlo-preset-drag')) return;
            const openEditor = Boolean(event.target.closest('.chlo-preset-edit'));
            if (!await confirmPromptSwitch(promptManager)) return;
            const request = ++selection;
            if (!openEditor || oai_settings.preset_settings_openai !== card.dataset.name) {
                $(select).val(card.dataset.value).trigger('change');
            }
            // A just-selected card may still be applying when the user clicks Edit.
            await getPresetApplicationPromise();
            if (openEditor && request === selection && oai_settings.preset_settings_openai === card.dataset.name) document.getElementById('openai-tab-btn-prompts')?.click();
        } catch (error) {
            console.error('Could not open or update preset', error);
            toastr.error('Could not update the preset. Please try again.');
        }
    });

    eventSource.on(event_types.OAI_PRESET_CHANGED_AFTER, syncSelection);
    eventSource.on(event_types.PROMPT_PRESET_SAVED, render);
    eventSource.on(event_types.PRESET_DELETED, syncSelection);
    eventSource.on(event_types.PRESET_RENAMED, ({ apiId, oldName, newName }) => {
        if (apiId !== 'openai' || !catalogOrder.includes(oldName)) return;
        // The native rename saves a new option then deletes the old one.
        storeOrder(catalogOrder.filter(name => name !== newName).map(name => name === oldName ? newName : name));
        render();
    });
    // Native imports and renames also change the select's option list.
    new MutationObserver(render).observe(select, { childList: true, subtree: true, characterData: true });
    render();
    initConfigurationWorkspace();
    initPresetQuickControls();
    initialized = true;
}
