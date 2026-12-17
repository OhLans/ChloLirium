import { characters, chat, name1, this_chid } from '../../../script.js';
import { oai_settings } from '../../openai.js';
import { assistantQuestion } from './context-plan.js';
import { activeLorebook } from '../lorebooks/drawer.js';

const panels = {
    WorldInfo: 'Lorebooks', 'left-nav-panel': 'Presets', 'user-settings-block': 'User settings',
    rm_api_block: 'Connections', rm_extensions_block: 'Extensions', AdvancedFormatting: 'Formatting',
    Backgrounds: 'Backgrounds', PersonaManagement: 'Personas', 'right-nav-panel': 'Characters',
    'chlo-regex-drawer': 'Regex',
};

// Never scrape a drawer's text, form fields or credentials. Capture identifiers
// only, and resolve contents through the existing tools when requested.
export function workspace(session) {
    const drawer = Object.keys(panels).find(id => document.getElementById(id)?.classList.contains('openDrawer'));
    const panel = panels[drawer] ?? (document.querySelector('#chlo-workspace.open') ? 'Memory' : undefined);
    const story = session?.file?.replace(/\.jsonl$/, '');
    const view = { panel, story, preset: oai_settings.preset_settings_openai };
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
        'preset', 'tracker', 'messageCount', 'lastSwipe', 'selectedMessage', 'damonSettings']) {
        const value = view?.[key];
        if (typeof value === 'string' && value) screen[key] = value.slice(0, 100);
        else if (typeof value === 'number' || typeof value === 'boolean') screen[key] = value;
    }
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
    if (next.target || next.force || next.share || next.routine || assistantQuestion(question)) return next;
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
    let captured;
    function snapshot() {
        const session = active();
        const view = workspace(session);
        return !view.panel && captured?.session === session && captured?.view.panel ? captured.view : view;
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
    document.addEventListener('pointerdown', event => {
        if (!host.contains(event.target)) captured = null;
        else captured = { session: active(), view: snapshot() };
    }, true);
    const observer = new MutationObserver(update);
    for (const id of [...Object.keys(panels), 'chlo-workspace', 'chlo-tracker', 'chlo-lore-entries', 'chlo-lore-editor']) {
        const node = document.getElementById(id);
        if (node) observer.observe(node, { attributes: true, attributeFilter: ['class', 'hidden'] });
    }
    document.addEventListener('change', update);
    return { update, snapshot };
}
