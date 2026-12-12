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
let overviewOpen = false;
let undoIds = [];
let status = '';
let applyingPreset = false;
let saving = false;

const part = name => panel.querySelector(`[data-part="${name}"]`);
const action = name => panel.querySelector(`[data-action="${name}"]`);
const promptLabel = prompt => (prompt.name ?? '').trim().replace(/^・\s*/, '') || t`Unnamed block`;

function readSections() {
    const prompts = promptManager.getPromptsForCharacter(promptManager.activeCharacter);
    const groups = promptEditorGroups(prompts, oai_settings.chlo_preset?.editor_layout).filter(group => group.id !== 'context');
    const order = new Map(promptManager.getPromptOrderForCharacter(promptManager.activeCharacter).map(entry => [entry.identifier, entry]));
    const editable = new Map(groups.flatMap(group => group.prompts)
        .filter(prompt => promptManager.isPromptToggleAllowed(prompt))
        .map(prompt => [prompt.identifier, order.get(prompt.identifier)]));
    return { groups, editable, order };
}

function renderList(container, entries, createRow) {
    const signature = JSON.stringify(entries);
    if (container.dataset.entries === signature) return;
    container.replaceChildren(...entries.map(createRow));
    container.dataset.entries = signature;
}

function renderOverview(groups, order) {
    const enabled = [];
    const disabled = [];
    let count = 0;
    for (const { label, prompts } of groups) {
        // Include locked modules too. The live order is authoritative even before a preset save.
        const names = prompts.filter(prompt => order.get(prompt.identifier)?.enabled === true).map(promptLabel);
        const title = label || t`Ungrouped`;
        if (names.length) enabled.push([title, names]);
        else disabled.push(title);
        count += names.length;
    }
    part('count').textContent = String(count);
    part('none-enabled').hidden = count > 0;
    renderList(part('enabled'), enabled, ([label, names]) => {
        const row = document.createElement('div');
        const title = document.createElement('dt');
        title.textContent = label;
        row.append(title);
        for (const name of names) {
            const module = document.createElement('dd');
            module.textContent = name;
            row.append(module);
        }
        return row;
    });
    part('disabled-sections').hidden = !disabled.length;
    part('disabled-count').textContent = String(disabled.length);
    renderList(part('disabled'), disabled, label => {
        const item = document.createElement('li');
        item.textContent = label;
        return item;
    });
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
    const { groups, editable, order } = supported ? readSections() : { groups: [], editable: new Map() };
    if (!supported) overviewOpen = false;
    part('settings').hidden = overviewOpen;
    part('caption').hidden = overviewOpen;
    part('overview-caption').hidden = !overviewOpen;
    part('carton').toggleAttribute('hidden', !overviewOpen);
    part('overview').hidden = !overviewOpen;
    part('overview-footer').hidden = !overviewOpen;
    part('footer').hidden = !supported || overviewOpen;
    action('overview').hidden = !supported || overviewOpen;
    action('overview').disabled = locked;
    if (overviewOpen) {
        renderOverview(groups, order);
        return;
    }
    const group = groups.find(item => item.id === sectionId);
    if (!group) sectionId = '';
    part('empty').hidden = supported;
    part('sections').hidden = !supported || Boolean(group);
    part('submenu').hidden = !group;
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
    part('settings').scrollTop = 0;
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

function showOverview(open) {
    overviewOpen = open;
    render();
    if (open) part('overview').scrollTop = 0;
    const target = open ? part('overview') : action('overview');
    target.focus({ preventScroll: true });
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
        case 'overview': showOverview(true); break;
        case 'settings': showOverview(false); break;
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
        if (overviewOpen) showOverview(false);
        else close();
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
        overviewOpen = false;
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
