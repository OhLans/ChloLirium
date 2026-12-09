import { eventSource, event_types } from '../../events.js';
import { t } from '../../i18n.js';
import { oai_settings, promptManager } from '../../openai.js';
import { renderTemplateAsync } from '../../templates.js';
import { accountStorage } from '../../util/AccountStorage.js';
import { bindFloatingPanelDrag } from '../../util/floating-panel.js';
import { bananaMilkOptions, bananaMilkReasoning, isBananaMilkSceneRunner } from './banana-milk.js';

const positionKey = 'chloPresetControlsPosition';
const reasoningModes = Object.entries(bananaMilkReasoning);
const reasoningIds = reasoningModes.flatMap(([, ids]) => ids);
let launcher, panel, opening, drag, savedPosition;
let applyingPreset = false;

function promptEntry(id) {
    const prompt = promptManager?.getPromptById(id);
    if (!prompt || !promptManager.isPromptToggleAllowed(prompt)) return null;
    return promptManager.getPromptOrderEntry(promptManager.activeCharacter, id);
}

function render() {
    if (!panel || panel.hidden) return;
    panel.querySelector('[data-preset-name]').textContent = oai_settings.preset_settings_openai ?? '';
    const supported = isBananaMilkSceneRunner(oai_settings.prompts);
    panel.querySelector('[data-empty]').hidden = supported;
    panel.querySelector('[data-controls]').hidden = !supported;
    if (!supported) return;

    const reasoning = reasoningIds.map(promptEntry);
    const complete = reasoning.every(Boolean);
    const active = complete ? reasoningModes.find(([, ids]) => reasoning.every(entry =>
        Boolean(entry.enabled) === ids.includes(entry.identifier)))?.[0] : undefined;
    for (const button of panel.querySelectorAll('[data-mode]')) {
        button.disabled = applyingPreset || !complete;
        button.setAttribute('aria-pressed', String(active === button.dataset.mode));
    }
    panel.querySelector('[data-reasoning-status]').textContent = !complete ? t`This preset is missing a reasoning block.`
        : !active && reasoning.some(entry => entry.enabled) ? t`Custom prompt selection` : '';
    for (const input of panel.querySelectorAll('[data-prompt-id]')) {
        const entry = promptEntry(input.dataset.promptId);
        input.checked = Boolean(entry?.enabled);
        input.disabled = applyingPreset || !entry;
        input.closest('label').hidden = !entry;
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
    const html = await renderTemplateAsync(url, { options: bananaMilkOptions }, true, true, true);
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

    panel.querySelector('[data-action="close"]').addEventListener('click', close);
    panel.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        event.preventDefault();
        close();
    });
    for (const button of panel.querySelectorAll('[data-mode]')) {
        button.addEventListener('click', () => {
            if (applyingPreset || button.getAttribute('aria-pressed') === 'true' || !reasoningIds.every(promptEntry)) return;
            const ids = bananaMilkReasoning[button.dataset.mode];
            promptManager.setPromptStates(reasoningIds.map(id => [id, ids.includes(id)]));
        });
    }
    for (const input of panel.querySelectorAll('[data-prompt-id]')) {
        input.addEventListener('change', () => {
            if (!applyingPreset && promptEntry(input.dataset.promptId)) promptManager.setPromptStates([[input.dataset.promptId, input.checked]]);
            render();
        });
    }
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
