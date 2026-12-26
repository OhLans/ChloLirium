import { characters, chat, name1, this_chid } from '../../../script.js';
import { extensionNames, extension_settings, getExtensionManifest } from '../../extensions.js';
import { world_names } from '../../world-info.js';
import { oai_settings } from '../../openai.js';
import { capability } from './conversation.js';
import { assistantQuestion } from './context-plan.js';
import { activeLorebook } from '../lorebooks/drawer.js';

const panels = {
    WorldInfo: 'Lorebooks', 'left-nav-panel': 'Presets', 'user-settings-block': 'User settings',
    rm_api_block: 'Connections', rm_extensions_block: 'Extensions', AdvancedFormatting: 'Formatting',
    Backgrounds: 'Backgrounds', PersonaManagement: 'Personas', 'right-nav-panel': 'Characters',
    'chlo-regex-drawer': 'Regex',
};

// Navigation resolves only to the same drawer launchers the author uses.
export function destinationFor(question) {
    if (!/\b(?:take me to|navigate to|open|show me where|where (?:do i|can i|is|are)|how (?:do|can) i (?:open|find|access))\b/i.test(question)) return;
    if (/\b(?:entry|entries|chapter|chat|reading|review|messages?)\b/i.test(question)) return;
    if (/\b(?:statistics|token usage|request stats)\b/i.test(question)) return 'statistics';
    if (/\bagents?\b/i.test(question)) return 'agents';
    return Object.entries(panels).find(([, name]) => question.toLowerCase().includes(name.toLowerCase()))?.[0];
}

export function navigationButton(item, widget) {
    const id = item.destination;
    const section = id === 'agents' || id === 'statistics';
    if (!id || (!section && !Object.hasOwn(panels, id))) return;
    const label = section ? id[0].toUpperCase() + id.slice(1) : panels[id];
    return { label: 'Open ' + label, open() {
        if (section) return widget.settings(id);
        const panel = document.getElementById(id);
        const toggle = panel?.closest('.drawer')?.querySelector('.drawer-toggle');
        if (!toggle) throw new Error('This panel is unavailable here.');
        if (!panel.classList.contains('openDrawer')) toggle.click();
    } };
}

// Use the live application registry and the accessible labels of controls.
// Never serialize raw settings, text fields, chat DOM or authentication forms.
export function extensionInventory() {
    return {
        editable: ['Story Tracker', 'Story Memory', 'Guided Generations'],
        installed: extensionNames.map(id => {
            const info = getExtensionManifest(id);
            return { name: info?.display_name || id, version: info?.version, enabled: !extension_settings.disabledExtensions?.includes(id) };
        }),
    };
}

const visible = node => !node.closest('[inert], [hidden], [aria-hidden=true]') && node.getClientRects().length && getComputedStyle(node).visibility === 'visible';
const label = node => (node.getAttribute('aria-label') || node.title || '').trim().slice(0, 100);
const drawerSelector = '.openDrawer, dialog[open], [role="dialog"], #chlo-workspace.open, #chlo-tracker:not([hidden]), #damon-settings:not([hidden]), #cm-sidebar:not([inert]), #chlo-toolbar-mobile-slot:not([inert])';
function openPanels() {
    return [...document.querySelectorAll(drawerSelector)].filter(visible);
}

export function inspectFrontend(session) {
    const drawers = openPanels().map(panel => {
        const name = panels[panel.id] || label(panel) || panel.id || 'Dialog';
        const controls = [];
        const seen = new Set();
        for (const node of panel.querySelectorAll('button, [role=button], [role=tab], [role=switch], input[type=checkbox], input[type=radio], input[type=range], select, [aria-expanded][aria-controls], a[role=menuitem]')) {
            if (node.closest(drawerSelector) !== panel || !visible(node)) continue;
            const title = label(node) || node.labels?.[0]?.firstChild?.nodeValue?.trim().slice(0, 80)
                || (node.matches('button, [role=tab]') && !node.childElementCount && node.textContent.length <= 60 ? node.textContent.trim() : '');
            if (!title || /password|secret|api.?key|bearer |credential|access token/i.test(title)) continue;
            const state = node.matches('input[type=checkbox],input[type=radio]') ? node.checked
                : node.matches('input[type=range]') ? node.valueAsNumber
                    : node.getAttribute('aria-pressed') ?? node.getAttribute('aria-selected') ?? node.getAttribute('aria-checked') ?? node.getAttribute('aria-expanded') ?? undefined;
            const control = { title, state, disabled: node.disabled || undefined };
            const key = JSON.stringify(control);
            if (!seen.has(key)) controls.push(control);
            seen.add(key);
        }
        return { name, controls };
    });
    return { drawers, extensions: extensionInventory(), agents: session.assistant.agents?.map(agent => agent.name) ?? [] };
}

export function frontendContext(session, question = '') {
    const frontend = {
        capabilities: ['Read chats', 'UI and extensions', 'Edit Lorebooks and presets', 'Tracker', 'Writing', 'Memory', 'Prompts', 'Agents', 'Routines'],
        characters: characters.length, lorebooks: world_names.length, agents: session.assistant.agents?.map(agent => agent.name) ?? [],
    };
    if (/\b(?:extensions?|expansions?|plugins?|add-ons?)\b|расширени|плагин/iu.test(question)) frontend.extensions = extensionInventory();
    if (/\b(?:on (?:my |the )?screen|looking at|open (?:panels?|drawers?)|controls?|switches|which (?:tab|panel|drawer)|what (?:do you|can you) see)\b|на экране/iu.test(question)) {
        Object.assign(frontend, inspectFrontend(session));
    }
    if (/\b(?:list|which|what|show)\b.*\blorebooks\b/i.test(question)) frontend.books = [...world_names];
    return frontend;
}

export function workspace(session) {
    const drawer = Object.keys(panels).find(id => document.getElementById(id)?.classList.contains('openDrawer'));
    const panel = panels[drawer] ?? (document.querySelector('#chlo-workspace.open') ? 'Memory' : undefined);
    const story = session?.file?.replace(/\.jsonl$/, '');
    const view = { panel, story, preset: oai_settings.preset_settings_openai };
    if (document.getElementById('rn-left-rail')) {
        view.navigator = document.body.classList.contains('rn-collapsed') ? 'collapsed' : 'open';
        view.topBar = document.body.classList.contains('rn-top-collapsed') ? 'collapsed' : 'open';
    }
    if (story) Object.assign(view, { character: characters[this_chid]?.name, persona: name1 });
    if (session?.group) view.group = session.group;
    if (panel === 'Lorebooks') Object.assign(view, activeLorebook());
    if (document.getElementById('chlo-tracker')?.hidden === false) view.tracker = true;
    if (panel === 'Memory') view.section = document.querySelector('#chlo-workspace .mw-pane > nav [aria-pressed=true]')?.dataset.mw;
    if (story || session?.group) {
        view.messageCount = chat.length;
        const swipe = chat.at(-1)?.swipe_id;
        if (Number.isInteger(swipe)) view.lastSwipe = swipe + 1;
    } else {
        view.scene = document.querySelector('.homeScene span')?.textContent?.trim();
    }
    const selected = document.querySelector('#chat .mes.selected, #chat .mes[aria-selected="true"]');
    if (selected && story) view.selectedMessage = selected.getAttribute('mesid');
    const settings = document.querySelector('#damon-settings:not([hidden]) [data-section][aria-pressed=true]');
    if (settings) view.damonSettings = settings.dataset.section;
    return view;
}

// Restrict the model's view to display labels, counts and explicit selection
// identifiers. Never copy form values, attachment contents or authentication.
export function screenContext(view, session, target) {
    const screen = { view: session.group ? 'Group' : session.frontend ? 'Home' : 'Character chat' };
    for (const key of ['panel', 'section', 'book', 'uid', 'story', 'scene', 'group', 'character', 'persona',
        'navigator', 'topBar', 'preset', 'tracker', 'messageCount', 'lastSwipe', 'selectedMessage', 'damonSettings']) {
        const value = view?.[key];
        if (typeof value === 'string' && value) screen[key] = value.slice(0, 100);
        else if (typeof value === 'number' || typeof value === 'boolean') screen[key] = value;
    }
    const open = openPanels();
    const names = open.map(node => panels[node.id] || label(node) || node.id || 'Dialog');
    if (names.length) screen.openPanels = names.join(' · ');
    const tabs = open.flatMap(node => [...node.querySelectorAll('[role=tab][aria-selected=true]')].filter(visible)
        .map(tab => label(tab) || tab.textContent.trim().slice(0, 60)));
    if (tabs.length) screen.tabs = tabs.join(' · ');
    if (target) {
        screen.selection = target.kind;
        if (target.kind === 'book') {
            if (target.book) screen.book = target.book.slice(0, 100);
            if (target.uid != null) screen.uid = target.uid;
        }
        if (target.kind === 'message') screen.selectedMessage = target.index;
        if (target.kind === 'writing') screen.selectedCharacters = target.end - target.start;
        if (target.kind === 'tracker') screen.trackerSection = target.section;
        if (target.kind === 'preset' || target.kind === 'setting') screen.selectedControl = target.id?.slice(0, 100);
    }
    return screen;
}

export function workspaceOptions(view, question, options) {
    const next = { ...options, view };
    if (next.target || next.force || next.share || next.routine || capability(question) || assistantQuestion(question)) return next;
    const here = /\b(?:this|these|it|here|current|selected|open|that)\b|эт(?:у|от|а|о|ой)|здесь/iu.test(question);
    if (!here) return next;
    const pointsAtBook = /\b(?:entry|entries|book|lorebook|keywords?|this one|this (?:do|mean)|is this here|fix (?:it|this))\b|запис/iu.test(question);
    if (view.book && pointsAtBook) {
        if (view.uid != null && !/\b(?:whole|entire|all entries|this (?:lore)?book)\b/i.test(question)) {
            next.target = { kind: 'book', book: view.book, uid: view.uid, label: view.book + ' · #' + view.uid };
        } else next.force = 'books';
        next.book = view.book;
    } else if (view.panel === 'Presets' && /\b(?:preset|prompt|generation|temperature|this setting)\b/i.test(question)) next.force = 'preset';
    else if (view.panel === 'User settings' && /\b(?:setting|theme|interface|colour|color|appearance)\b/i.test(question)) next.force = 'appearance';
    else if (view.tracker && /\b(?:cast|relationship|thought|duplicate|timeline|tracker)\b/i.test(question)) next.force = 'tracker';
    return next;
}

export function bindWorkspace(host, active) {
    const button = host.querySelector('#damon-view');
    const info = host.querySelector('#damon-view-info');
    function snapshot() {
        const session = active();
        return workspace(session);
    }
    function update() {
        if (host.hidden) return;
        const session = active();
        const view = snapshot();
        const label = view.panel || view.story || (view.group ? 'Group' : 'Home');
        if (button.textContent !== label) button.textContent = label;
        button.title = 'Current context · ' + label;
        if (info.hidden) return;
        const count = session?.metadata?.chloRecall?.links?.length;
        const available = [view.scene, view.character, view.persona, view.story, view.group, count && count + ' linked', view.panel, view.section, view.book,
            view.uid != null && 'Entry #' + view.uid, view.preset, view.tracker && 'Story Tracker'].filter(Boolean);
        const last = session?.assistant?.thread.at(-1);
        const used = last?.receipt?.consulted;
        const sources = used?.length ? used.join(' · ') : used ? 'Question only' : last?.receipt?.provider;
        info.textContent = 'Available here · ' + (available.join(' · ') || label)
            + (sources ? '\nLast reply · ' + sources : '');
    }
    button.onclick = () => {
        info.hidden = !info.hidden;
        button.setAttribute('aria-expanded', String(!info.hidden));
        update();
    };
    const observer = new MutationObserver(update);
    for (const id of [...Object.keys(panels), 'chlo-workspace', 'chlo-tracker', 'chlo-lore-entries', 'chlo-lore-editor']) {
        const node = document.getElementById(id);
        if (node) observer.observe(node, { attributes: true, attributeFilter: ['class', 'hidden'] });
    }
    document.addEventListener('change', update);
    return { update, snapshot };
}
