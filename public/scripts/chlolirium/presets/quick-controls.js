import { eventSource, event_types } from '../../events.js';
import { t } from '../../i18n.js';
import { getPresetApplicationPromise, oai_settings, promptManager, saveChatCompletionPromptPreset } from '../../openai.js';
import { renderTemplateAsync } from '../../templates.js';
import { accountStorage } from '../../util/AccountStorage.js';
import { bindFloatingPanelDrag } from '../../util/floating-panel.js';
import { bananaMilkReasoning, isBananaMilkSceneRunner } from './banana-milk.js';
import { promptEditorGroups } from './presentation.js';

const positionKey = 'chloPresetControlsPosition';
const reasoningModes = Object.entries(bananaMilkReasoning);
const reasoningIds = reasoningModes.flatMap(([, ids]) => ids);
let launcher, panel, opening, drag, savedPosition;
let sectionId = '';
let undoIds = [];
let status = '';
let applyingPreset = false;
let saving = false;

const part = name => panel.querySelector(`[data-part="${name}"]`);
const action = name => panel.querySelector(`[data-action="${name}"]`);
const promptLabel = prompt => (prompt.name ?? '').replace(/^・\s*/, '').trim() || t`Unnamed block`;

function readSections() {
    const prompts = promptManager.getPromptsForCharacter(promptManager.activeCharacter);
    const groups = promptEditorGroups(prompts, oai_settings.chlo_preset?.editor_layout).filter(group => group.id !== 'context');
    const order = new Map(promptManager.getPromptOrderForCharacter(promptManager.activeCharacter).map(entry => [entry.identifier, entry]));
    const editable = new Map(groups.flatMap(group => group.prompts)
        .filter(prompt => promptManager.isPromptToggleAllowed(prompt))
        .map(prompt => [prompt.identifier, order.get(prompt.identifier)]));
    return { groups, editable };
}

function renderList(container, entries, createRow) {
    const signature = JSON.stringify(entries);
    if (container.dataset.entries === signature) return;
    container.replaceChildren(...entries.map(createRow));
    container.dataset.entries = signature;
}

function renderReasoning(group, groups, editable, locked) {
    const reasoningGroup = groups.find(item => item.id === 'section-bm-reasoning')
        ?? groups.find(item => item.prompts.some(prompt => prompt.identifier === bananaMilkReasoning.claude[1]));
    part('reasoning').hidden = !group || group !== reasoningGroup;
    if (part('reasoning').hidden) return;
    const complete = reasoningIds.every(id => editable.has(id));
    const active = complete ? reasoningModes.find(([, ids]) => reasoningIds.every(id =>
        Boolean(editable.get(id).enabled) === ids.includes(id)))?.[0] : undefined;
    for (const button of panel.querySelectorAll('[data-mode]')) {
        button.disabled = locked || !complete;
        button.setAttribute('aria-pressed', String(active === button.dataset.mode));
    }
    part('reasoning-status').textContent = !complete ? t`A reasoning block is missing from this preset.`
        : !active && reasoningIds.some(id => editable.get(id)?.enabled) ? t`Custom prompt selection` : '';
}

function render() {
    if (!panel || panel.hidden) return;
    const supported = isBananaMilkSceneRunner(oai_settings.prompts);
    const locked = applyingPreset || saving;
    const { groups, editable } = supported ? readSections() : { groups: [], editable: new Map() };
    const group = groups.find(item => item.id === sectionId);
    if (!group) sectionId = '';
    part('empty').hidden = supported;
    part('sections').hidden = !supported || Boolean(group);
    part('submenu').hidden = !group;
    part('footer').hidden = !supported;
    action('organize').hidden = !supported;
    action('organize').disabled = locked;
    if (!supported) return;

    if (!group) {
        renderList(part('sections'), groups.map(({ id, label }) => [id, label || t`Ungrouped`]), ([id, label]) => {
            const button = part('section-template').content.firstElementChild.cloneNode(true);
            button.dataset.sectionId = id;
            button.querySelector('span').textContent = label;
            return button;
        });
        for (const button of part('sections').children) button.disabled = locked;
    } else {
        part('section-title').textContent = group.label || t`Ungrouped`;
        part('empty-section').hidden = Boolean(group.prompts.length);
        renderList(part('blocks'), group.prompts.map(prompt => [prompt.identifier, promptLabel(prompt)]), ([id, name]) => {
            const row = part('block-template').content.firstElementChild.cloneNode(true);
            row.querySelector('span').textContent = name;
            row.querySelector('input').dataset.promptId = id;
            return row;
        });
        for (const input of part('blocks').querySelectorAll('input')) {
            const entry = editable.get(input.dataset.promptId);
            input.checked = Boolean(entry?.enabled);
            input.disabled = locked || !entry;
        }
    }
    renderReasoning(group, groups, editable, locked);
    action('clear').disabled = locked || ![...editable.values()].some(entry => entry.enabled);
    action('save').disabled = locked || !oai_settings.preset_settings_openai;
    action('save').textContent = saving ? t`Saving…` : t`Save preset`;
    action('undo').hidden = !undoIds.length;
    action('undo').disabled = locked;
    part('status').textContent = status;
}

function selectSection(id) {
    const previous = sectionId;
    sectionId = id;
    render();
    panel.querySelector('.chlo-preset-controls-body').scrollTop = 0;
    const focus = sectionId ? part('section-title') : part('sections').querySelector(`[data-section-id="${CSS.escape(previous)}"]`);
    focus?.focus({ preventScroll: true });
}

function setBlocks(states) {
    if (!states.length) {
        render();
        return;
    }
    promptManager.setPromptStates(states);
}

async function save() {
    const name = oai_settings.preset_settings_openai;
    saving = true;
    status = '';
    render();
    try {
        await saveChatCompletionPromptPreset(name, oai_settings);
        if (name === oai_settings.preset_settings_openai) status = t`Preset saved.`;
    } catch (error) {
        console.warn('Could not save Lavender Milk preset settings.', error);
        if (name === oai_settings.preset_settings_openai) status = t`Couldn’t save the preset.`;
    } finally {
        saving = false;
        render();
    }
}

function organize() {
    const drawer = document.getElementById('left-nav-panel');
    close();
    if (!drawer.classList.contains('openDrawer')) document.querySelector('#ai-config-button > .drawer-toggle')?.click();
    promptManager.promptEditorView = 'grouped';
    promptManager.workspaceOrganize = true;
    // Let the drawer restore its default tab before selecting the prompt editor.
    requestAnimationFrame(() => {
        if (drawer.classList.contains('chlo-preset-panel')) {
            const prompts = document.getElementById('openai-tab-btn-prompts');
            prompts.click();
            prompts.focus({ preventScroll: true });
        } else {
            document.getElementById('completion_prompt_manager').scrollIntoView({ block: 'start' });
        }
        promptManager.render(false);
    });
}

function onClick(event) {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.action === 'close') {
        close();
        return;
    }
    if (applyingPreset || saving || !isBananaMilkSceneRunner(oai_settings.prompts)) return;
    if (button.dataset.sectionId) {
        selectSection(button.dataset.sectionId);
        return;
    }
    if (button.dataset.mode) {
        if (button.getAttribute('aria-pressed') === 'true') return;
        const { editable } = readSections();
        if (!reasoningIds.every(id => editable.has(id))) return;
        const ids = bananaMilkReasoning[button.dataset.mode];
        status = '';
        setBlocks(reasoningIds.map(id => [id, ids.includes(id)]));
        return;
    }
    switch (button.dataset.action) {
        case 'sections': selectSection(''); break;
        case 'organize': organize(); break;
        case 'save': void save(); break;
        case 'clear': {
            const { editable } = readSections();
            undoIds = [...editable.values()].filter(entry => entry.enabled).map(entry => entry.identifier);
            status = t`Blocks turned off.`;
            setBlocks(undoIds.map(id => [id, false]));
            action('undo').focus({ preventScroll: true });
            break;
        }
        case 'undo': {
            const { editable } = readSections();
            const states = undoIds.filter(id => editable.has(id)).map(id => [id, true]);
            undoIds = [];
            status = t`Previous selection restored.`;
            setBlocks(states);
            action('clear').focus({ preventScroll: true });
            break;
        }
    }
}

function position(x, y) {
    const edge = 10;
    const { clientWidth, clientHeight } = document.documentElement;
    const bottom = Math.min(clientHeight, (window.visualViewport?.height ?? clientHeight) + (window.visualViewport?.offsetTop ?? 0));
    const leftRail = document.getElementById('rn-left-rail')?.getBoundingClientRect().right ?? 0;
    const topBar = document.getElementById('top-bar')?.getBoundingClientRect().bottom ?? 0;
    const navigatorBar = document.getElementById('rn-top-bar')?.getBoundingClientRect().bottom ?? 0;
    const top = Math.max(topBar, navigatorBar) + edge;
    panel.style.setProperty('--preset-controls-height', Math.max(0, bottom - top - edge) + 'px');
    const maxX = Math.max(edge, clientWidth - panel.offsetWidth - edge);
    const left = Math.min(leftRail + edge, maxX);
    const px = Math.max(left, Math.min(x, maxX));
    const py = Math.max(top, Math.min(y, bottom - panel.offsetHeight - edge));
    Object.assign(panel.style, { left: px + 'px', top: py + 'px' });
    return { x: px, y: py };
}

function restorePosition() {
    if (panel.hidden) return;
    const { x, y } = drag.point ?? savedPosition ?? { x: 0, y: 0 };
    position(x, y);
}

function close() {
    const restoreFocus = panel.contains(document.activeElement);
    panel.hidden = true;
    drag.cancel();
    launcher.setAttribute('aria-expanded', 'false');
    if (restoreFocus) document.getElementById('extensionsMenuButton')?.focus({ preventScroll: true });
}

async function mount() {
    const url = new URL('./quick-controls.html', import.meta.url).pathname;
    const html = await renderTemplateAsync(url, {}, true, true, true);
    const doc = new DOMParser().parseFromString(html ?? '', 'text/html');
    panel = doc.getElementById('chlo-preset-controls');
    if (!panel) throw new Error('Preset Controls could not be loaded.');
    document.body.append(panel);
    try {
        const saved = JSON.parse(accountStorage.getItem(positionKey) ?? 'null');
        if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) savedPosition = saved;
    } catch { /* Start beside the rail if an old position is invalid. */ }
    drag = bindFloatingPanelDrag(panel, {
        move: position,
        commit: point => {
            savedPosition = point;
            accountStorage.setItem(positionKey, JSON.stringify(point));
        },
    });
    new ResizeObserver(restorePosition).observe(panel);
    window.addEventListener('resize', restorePosition);
    window.visualViewport?.addEventListener('resize', restorePosition);

    panel.addEventListener('click', onClick);
    panel.addEventListener('change', event => {
        const input = event.target.closest('input[data-prompt-id]');
        if (!input || input.disabled || applyingPreset || saving) return;
        status = '';
        setBlocks([[input.dataset.promptId, input.checked]]);
    });
    panel.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        event.preventDefault();
        close();
    });
}

export function initPresetQuickControls() {
    launcher = document.getElementById('chlo-preset-controls-action');
    launcher.addEventListener('click', async () => {
        if (panel && !panel.hidden) {
            close();
            return;
        }
        try {
            opening ??= mount();
            await opening;
            await getPresetApplicationPromise();
            panel.hidden = false;
            launcher.setAttribute('aria-expanded', 'true');
            render();
            restorePosition();
            panel.querySelector('[data-action="close"]').focus({ preventScroll: true });
        } catch (error) {
            opening = undefined;
            console.warn('Could not open Preset Controls.', error);
            toastr.error(t`Couldn’t open Preset Controls.`);
        }
    });
    eventSource.on(event_types.OAI_PRESET_CHANGED_BEFORE, () => {
        applyingPreset = true;
        sectionId = '';
        undoIds = [];
        status = '';
        render();
    });
    eventSource.on(event_types.OAI_PRESET_CHANGED_AFTER, () => {
        applyingPreset = false;
        render();
    });
    for (const event of [event_types.PROMPT_STATES_CHANGED, event_types.SETTINGS_UPDATED, event_types.PROMPT_PRESET_SAVED, event_types.PRESET_RENAMED]) {
        eventSource.on(event, render);
    }
}
