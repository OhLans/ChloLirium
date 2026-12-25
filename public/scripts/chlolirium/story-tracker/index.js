import { eventSource, event_types } from '../../events.js';
import { extension_settings } from '../../extensions.js';
import { ConnectionManagerRequestService } from '../../extensions/shared.js';
import { download } from '../../utils.js';
import { bindFloatingPanelDrag } from '../../util/floating-panel.js';
import { changeTrackerAppearance, mountTrackerAppearanceControls, trackerAppearance, trackerEvents } from './appearance.js';
import { addTimeline, availableTimelines, changeTrackerOptions, continueTimeline, correctTimelineClock, detachTimeline, exportTimeline,
    projectStory, setTrackerAgentPrompt, trackerAutoEnabled, trackerFeedback, trackerOptions, trackerReviewEnabled, trackerSession, trackerStory,
    updateStoryNow, updateTimelineSettings } from './chronicle.js';
import { calendarDays, maxBondScore, trackerFormat } from './model.js';
import { trackerAgentPrompts, trackerAgentPromptText, trackerAgentResponseFormat } from './prompts.js';

let widget, mounting, settingsPanel, stylesheet, shownStory, settingsStory, frame;
let drag, phoneDock;
const docked = () => widget && widget.parentElement === phoneDock?.slot;
const displayDate = date => date.split('-').reverse().join('.');

const part = name => widget.querySelector('[data-part="' + name + '"]');
const field = name => widget.querySelector('[name="' + name + '"]');
const button = name => widget.querySelector('[data-action="' + name + '"]');
const make = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', ...(cls ? { className: cls } : {}) });

function populate(select, choices, value) {
    const sig = JSON.stringify(choices);
    if (select.dataset.options !== sig) {
        select.replaceChildren(...choices.map(([key, title]) => new Option(title, key)));
        select.dataset.options = sig;
    }
    if (value !== undefined) select.value = value;
}

function position(x, y) {
    const edge = 6;
    const { clientWidth, clientHeight } = document.documentElement;
    const leftRail = document.getElementById('rn-left-rail')?.getBoundingClientRect().right ?? 0;
    const topBar = document.getElementById('top-bar')?.getBoundingClientRect().bottom ?? 0;
    const navigatorBar = document.getElementById('rn-top-bar')?.getBoundingClientRect().bottom ?? 0;
    const px = Math.max(Math.max(0, leftRail) + edge, Math.min(x, clientWidth - widget.offsetWidth - edge));
    const py = Math.max(Math.max(topBar, navigatorBar) + edge, Math.min(y, clientHeight - widget.offsetHeight - edge));
    Object.assign(widget.style, { left: px + 'px', top: py + 'px', right: 'auto' });
    return { x: px, y: py };
}

function clampPosition() {
    if (widget.hidden || docked()) return;
    const { x, y } = drag.point ?? trackerAppearance();
    if (Number.isFinite(x) && Number.isFinite(y)) position(x, y);
    else Object.assign(widget.style, { left: '', top: '', right: '' });
}

function syncColorScheme(root) {
    const ink = getComputedStyle(root).color.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/);
    if (ink) {
        const [, red, green, blue] = ink.map(Number);
        root.style.colorScheme = red * .2126 + green * .7152 + blue * .0722 < 128 ? 'light' : 'dark';
    }
}

function applyAppearance() {
    const appearance = trackerAppearance();
    if (settingsPanel) syncColorScheme(settingsPanel);
    if (!widget) return;
    for (const key of ['accent', 'spark', 'grudge', 'sent']) widget.style.setProperty('--tracker-' + key, appearance[key]);
    const rgb = String(appearance.tint).slice(1).match(/../g)?.map(x => parseInt(x, 16)).join(' ') || '38 38 51';
    widget.style.setProperty('--tracker-tint', appearance.theme
        ? 'color-mix(in srgb, color-mix(in srgb, var(--chlo-panel-tint, #27252d) 85%, var(--SmartThemeChatTintColor, #25232c)) ' + appearance.opacity + '%, transparent)'
        : 'rgb(' + rgb + ' / ' + Number(appearance.opacity) / 100 + ')');
    widget.style.setProperty('--tracker-ink', appearance.theme ? 'var(--SmartThemeBodyColor, #f0edf3)' : appearance.ink);
    widget.style.setProperty('--tracker-filter', 'blur(' + appearance.blur + 'px)');
    syncColorScheme(widget);
}

function setCollapsed(folded) {
    widget.classList.toggle('is-folded', folded);
    widget.querySelector('#chlo-tracker-content').hidden = folded;
    button('collapse').setAttribute('aria-expanded', String(!folded));
    button('collapse').setAttribute('aria-label', (folded ? 'Expand' : 'Collapse') + ' Story Tracker');
}

function closeTracker() {
    widget.hidden = true;
    drag.cancel();
    if (docked()) phoneDock.dismiss();
}

// The phone tray borrows the same live view. A phone session never writes
// the desktop position, collapsed state or the visibility of the desktop widget.
export function bindMobileTracker(dock) {
    phoneDock = dock;
    const { slot, toggle, signal } = dock;
    let desktopOpen = false;
    function status() {
        if (!dock.available()) return;
        const story = trackerStory();
        const options = trackerOptions();
        const active = trackerAutoEnabled(story, options);
        const busy = story && trackerFeedback(story).busy;
        toggle.dataset.state = busy ? 'busy' : active ? 'active' : 'idle';
        toggle.title = busy ? 'Reviewing the story' : active ? 'Tracking this chat' : 'Story Tracker';
        toggle.style.setProperty('--tracker-sent', trackerAppearance().sent);
    }
    function hide() {
        if (docked()) widget.hidden = true;
    }
    function resize() {
        if (!widget || dock.available() === docked()) return;
        drag.cancel();
        if (!docked()) {
            desktopOpen = !widget.hidden;
            widget.hidden = true;
            slot.append(widget);
        } else {
            document.body.append(widget);
            widget.hidden = !desktopOpen;
            setCollapsed(!!trackerAppearance().folded);
            render();
            clampPosition();
        }
    }
    trackerEvents.addEventListener('change', status, { signal });
    trackerEvents.addEventListener('appearance', status, { signal });
    signal.addEventListener('abort', () => {
        if (docked()) {
            widget.hidden = true;
            document.body.append(widget);
        }
        phoneDock = null;
    });
    status();
    return { hide, resize, status };
}

function renderDelivery(story, delivery, enabled, hasFeatures) {
    const indicator = part('delivery');
    const sent = enabled && hasFeatures && !!delivery?.labels.length;
    let label = 'Waiting for a chat request with tracker data';
    if (!enabled) label = 'Story Tracker paused';
    else if (!story) label = 'Attach a timeline to send tracker data';
    else if (!hasFeatures) label = 'All tracker features are off';
    else if (sent) label = 'Sent to chat: ' + delivery.labels.join(', ') + (Number.isInteger(delivery.reviewedThrough)
        ? ' · Reviewed through message #' + delivery.reviewedThrough : ' · Saved timeline');
    else if (delivery) label = 'No tracker data in the last chat request';
    indicator.classList.toggle('is-sent', sent);
    indicator.title = label;
    indicator.setAttribute('aria-label', label);
}

function renderTimeline(state) {
    const sorted = state.events.filter(row => row.kind !== 'plan').sort((a, b) => a.date.localeCompare(b.date));
    part('timeline').replaceChildren(...sorted.map(row => {
        const node = make('li');
        const time = make('time', displayDate(row.date) + (row.time ? ' · ' + row.time : ''));
        time.dateTime = row.date + (row.time ? 'T' + row.time : '');
        node.append(time, make('span', row.text));
        return node;
    }));
    const plans = state.events.filter(row => row.kind === 'plan' && row.date >= state.clock.date)
        .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
    part('plans').textContent = plans.length ? 'Planned · ' + plans.map(row =>
        displayDate(row.date) + (row.time ? ' at ' + row.time : '') + ' — ' + row.text).join(' • ') : '';
}

function renderBonds(state) {
    const bonds = part('bonds');
    const ongoing = state.bonds.filter(row => !row.retired);
    if (!ongoing.length) {
        bonds.textContent = 'No relationship changes are recorded yet.';
        return;
    }
    const table = make('table', undefined, 'chlo-tracker-bonds');
    table.setAttribute('aria-label', 'Relationship scores');
    const metrics = [['spark', 'Spark'], ['grudge', 'Grudge']];
    const header = table.createTHead().insertRow();
    const pairHeader = make('th');
    pairHeader.scope = 'col';
    pairHeader.setAttribute('aria-label', 'Pair');
    header.append(pairHeader);
    for (const [, title] of metrics) {
        const heading = make('th', title);
        heading.scope = 'col';
        header.append(heading);
    }

    const body = table.createTBody();
    for (const row of ongoing) {
        const entry = body.insertRow();
        const label = row.pair.join(' / ');
        const from = row.attractionFrom?.length === 1 ? row.attractionFrom[0] : '';
        const pair = make('th', from ? from + ' → ' + row.pair.find(member => member !== from) : label);
        pair.scope = 'row';
        if (from) pair.title = 'One-sided Spark';
        entry.append(pair);
        for (const [key, title] of metrics) {
            const stat = make('span', undefined, 'chlo-tracker-stat' + (key === 'grudge' ? ' is-grudge' : ''));
            const meter = make('meter');
            const score = row[key];
            meter.min = 0;
            meter.max = maxBondScore;
            meter.value = score;
            meter.title = score + '/' + maxBondScore;
            meter.setAttribute('aria-label', label + ' ' + title);
            stat.append(meter, make('span', score));
            entry.insertCell().append(stat);
        }
    }
    bonds.replaceChildren(table);
}

function selectView(tab) {
    const list = part('tabs');
    if (list.querySelector('[aria-selected="true"]') === tab) return;
    for (const candidate of list.querySelectorAll('[role="tab"]')) {
        const selected = candidate === tab;
        candidate.setAttribute('aria-selected', String(selected));
        candidate.tabIndex = selected ? 0 : -1;
        document.getElementById(candidate.getAttribute('aria-controls')).hidden = !selected;
    }
    part('page').scrollTop = 0;
}

function renderViews(features, reset) {
    const list = part('tabs');
    part('timeline-tab').hidden = !features.timeline;
    part('characters-tab').hidden = !(features.cast || features.thoughts || features.bonds);
    const first = list.querySelector('[role="tab"]:not([hidden])');
    const selected = list.querySelector('[aria-selected="true"]:not([hidden])');
    list.hidden = !first;
    selectView((reset ? null : selected) ?? first);
    return !!first;
}

function render() {
    if (!widget || widget.hidden) return;
    const { enabled, features } = trackerOptions();
    const session = trackerSession();
    const story = trackerStory(session);
    const storyChanged = shownStory !== story;
    const hasFeatures = trackerReviewEnabled({ enabled: true, features })
        || (features.flashbacks && story?.book && !session?.metadata.chloMemory?.configured);
    part('empty').hidden = !!story;
    part('story').hidden = !story;
    part('install').hidden = !session;
    if (storyChanged) {
        shownStory = story;
        for (const section of part('story').querySelectorAll('details[data-section]')) section.open = false;
        part('page').scrollTop = 0;
        part('status').textContent = '';
    }
    const feedback = trackerFeedback(story);
    renderDelivery(story, feedback.delivery, enabled, hasFeatures);
    if (!story) {
        const available = availableTimelines(session);
        part('tabs').hidden = true;
        part('clock').textContent = 'Choose a timeline';
        part('elapsed').textContent = '';
        part('empty-message').textContent = session ? 'Import a timeline or start from an in-story date.'
            : 'Open a chat with one character to use Story Tracker.';
        part('continue').hidden = !available.length;
        populate(field('existing'), available.map(item => [item.id, item.name]));
        return;
    }

    const hasViews = renderViews(features, storyChanged);
    if (!features.timeline) {
        part('clock').textContent = story.name;
        part('elapsed').textContent = '';
    }
    if (!hasViews) {
        part('status').textContent = hasFeatures ? 'Enable a tracker section in Extensions.' : 'All tracker features are off.';
        return;
    }
    for (const section of part('story').querySelectorAll('details[data-section]')) section.hidden = !features[section.dataset.section];
    const state = projectStory(story);
    if (features.timeline) {
        const { clock } = state;
        part('clock').textContent = [displayDate(clock.date), clock.time ?? clock.part].filter(Boolean).join(' · ');
        const first = state.events.find(row => row.kind !== 'plan')?.date;
        const days = first ? calendarDays(first, clock.date) : 0;
        part('elapsed').textContent = [story.name, days ? days + (days === 1 ? ' day since first event' : ' days since first event') : '',
            clock.relativeMinutes ? '+' + clock.relativeMinutes + ' min since last time cue' : ''].filter(Boolean).join(' · ');
        renderTimeline(state);
    }
    if (features.cast) {
        const present = state.cast.present.join(', ') || 'Unknown';
        const away = state.cast.known.filter(name => !state.cast.present.includes(name)).join(', ');
        part('cast').replaceChildren(make('p', 'Present: ' + present), make('p', 'Offscreen: ' + (away || '—')));
    }
    if (features.bonds) renderBonds(state);
    if (features.thoughts) {
        const rows = state.thoughts.map(row => make('p', row.who + (row.inferred ? ' (inferred): ' : ': ') + row.thought));
        part('thoughts').replaceChildren(...(rows.length ? rows : [make('p', 'No thoughts for this scene.')]));
    }

    part('status').textContent = feedback.busy ? (feedback.reviewingBonds ? 'Reviewing earlier relationships…' : 'Reviewing a story message…') : feedback.error || feedback.note || '';
}

function installDrag() {
    drag = bindFloatingPanelDrag(widget, { move: position, commit: changeTrackerAppearance, canDrag: () => !docked() });
    window.addEventListener('resize', () => {
        if (!frame) frame = requestAnimationFrame(() => { frame = null; clampPosition(); });
    });
    new ResizeObserver(clampPosition).observe(widget);
}

function bind() {
    applyAppearance();
    installDrag();
    part('tabs').addEventListener('keydown', event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]:not([hidden])')];
        const index = tabs.indexOf(event.target);
        const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 }[event.key];
        if (index < 0 || next === undefined) return;
        event.preventDefault();
        event.stopPropagation(); // The chat also uses arrow keys to select swipes.
        const tab = tabs[(next + tabs.length) % tabs.length];
        selectView(tab);
        tab.focus();
    });

    widget.addEventListener('click', e => {
        const target = e.target.closest('button');
        if (!target) return;
        if (target.matches('[role="tab"]')) {
            selectView(target);
            return;
        }
        const session = trackerSession();
        try {
            switch (target.dataset.action) {
                case 'close': closeTracker(); break;
                case 'collapse': {
                    const folded = !widget.classList.contains('is-folded');
                    setCollapsed(folded);
                    changeTrackerAppearance({ folded });
                    if (!folded) render();
                    break;
                }
                case 'import': field('import').click(); break;
                case 'continue': continueTimeline(session, field('existing').value); break;
            }
        } catch (error) {
            part('status').textContent = error.message;
        }
    });
    widget.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !docked()) closeTracker();
    });
    field('import').addEventListener('change', async e => {
        const file = e.target.files[0];
        const session = trackerSession();
        e.target.value = '';
        if (!file) return;
        try {
            if (file.size > 2_000_000) throw new Error('The timeline file is too large.');
            addTimeline(session, JSON.parse(await file.text()));
        } catch (error) {
            part('status').textContent = error instanceof SyntaxError ? 'Choose a valid timeline JSON file.' : error.message;
        }
    });
    widget.addEventListener('submit', e => {
        e.preventDefault();
        const data = new FormData(e.target);
        const session = trackerSession();
        const date = data.get('date');
        try {
            if (e.target.dataset.form === 'new') addTimeline(session, {
                format: trackerFormat, name: data.get('title'), clock: { date }, events: [{ date, text: 'Start of tracking.' }],
            });
        } catch (error) { part('status').textContent = error.message; }
    });
    trackerEvents.addEventListener('change', render);
}

const settingsField = name => settingsPanel.querySelector('[name="' + name + '"]');
const settingsPart = name => settingsPanel.querySelector('[data-part="' + name + '"]');

function bindAgentPromptSettings() {
    const picker = settingsField('agentPrompt');
    const editor = settingsField('agentInstructions');
    const save = settingsPanel.querySelector('[data-action="save-agent-prompt"]');
    const restore = settingsPanel.querySelector('[data-action="restore-agent-prompt"]');
    const status = settingsPart('agent-prompt-status');
    const scope = status.textContent;
    const response = settingsPart('agent-prompt-format');
    const drafts = new Map();
    populate(picker, Object.entries(trackerAgentPrompts).filter(([id]) => id !== 'flashbacks').map(([id, prompt]) => [id, prompt.label]), 'review');

    function renderPrompt() {
        const id = picker.value;
        const { agentPrompts, features } = trackerOptions();
        const saved = trackerAgentPromptText(id, agentPrompts);
        const value = drafts.get(id) ?? saved;
        const builtIn = trackerAgentPrompts[id].text;
        if (editor.value !== value) editor.value = value;
        save.disabled = value === saved;
        restore.disabled = value === builtIn && saved === builtIn;
        const request = id === 'history' ? id : 'review';
        response.textContent = trackerAgentResponseFormat(request, features);
    }

    picker.addEventListener('change', () => { status.textContent = scope; renderPrompt(); });
    editor.addEventListener('input', () => {
        drafts.set(picker.value, editor.value);
        status.textContent = scope;
        renderPrompt();
    });
    save.addEventListener('click', () => {
        drafts.delete(picker.value);
        setTrackerAgentPrompt(picker.value, editor.value);
        status.textContent = 'Prompt saved.';
        renderPrompt();
    });
    restore.addEventListener('click', () => {
        drafts.delete(picker.value);
        setTrackerAgentPrompt(picker.value, trackerAgentPrompts[picker.value].text);
        status.textContent = 'Default prompt restored.';
        renderPrompt();
    });
    trackerEvents.addEventListener('change', renderPrompt);
    renderPrompt();
}

function renderSettings() {
    const options = trackerOptions();
    for (const input of settingsPanel.querySelectorAll('[data-option]')) input.checked = options[input.name];
    for (const input of settingsPanel.querySelectorAll('[data-feature]')) input.checked = options.features[input.name];
    const sharing = settingsField('sendThoughts');
    sharing.value = options.sendThoughts ? 'next-message' : 'tracker-only';
    sharing.disabled = !options.features.thoughts;
    const story = trackerStory();
    settingsPart('story').hidden = !story;
    if (settingsStory !== story) {
        settingsStory = story;
        settingsPanel.querySelector('form').reset();
        settingsPart('status').textContent = '';
    }
    if (!story) return;
    const profiles = extension_settings.connectionManager?.profiles?.filter(profile => ConnectionManagerRequestService.isProfileSupported(profile)) ?? [];
    const choices = [['', 'Use current chat connection'], ...profiles.map(profile => [profile.id, profile.name])];
    if (story.profile && !profiles.some(profile => profile.id === story.profile)) choices.push([story.profile, 'Missing tracking connection']);
    populate(settingsField('profile'), choices, story.profile);
    settingsField('automatic').checked = story.automatic !== false;
    const feedback = trackerFeedback(story);
    settingsPanel.querySelector('[data-action="update"]').disabled = feedback.busy || !trackerReviewEnabled(options);
    settingsPart('status').textContent = feedback.busy ? (feedback.reviewingBonds ? 'Reviewing earlier relationships…' : 'Reviewing a story message…') : feedback.error || feedback.note || '';
}

function bindSettings() {
    const showError = error => { settingsPart('status').textContent = error.message; };
    bindAgentPromptSettings();
    mountTrackerAppearanceControls(settingsPart('appearance').querySelector('.chlo-tracker-section-body'));
    settingsPanel.addEventListener('change', ({ target }) => {
        if (target.matches('[data-option]')) changeTrackerOptions({ [target.name]: target.checked });
        if (target.matches('select[name="sendThoughts"]')) changeTrackerOptions({ sendThoughts: target.value === 'next-message' });
        if (target.matches('[data-feature]')) changeTrackerOptions({ features: { [target.name]: target.checked } });
        if (!target.matches('[data-story-option]')) return;
        const session = trackerSession();
        const story = trackerStory(session);
        if (story) updateTimelineSettings(session, story, { [target.name]: target.type === 'checkbox' ? target.checked : target.value });
    });
    settingsPanel.addEventListener('click', ({ target }) => {
        const action = target.closest('button')?.dataset.action;
        if (action === 'open') {
            void openTracker().then(() => {
                if (settingsPanel.closest('.openDrawer')) document.getElementById('chlo-extensions-close')?.click();
            }).catch(showError);
        }
        if (action === 'update') updateStoryNow();
        if (action === 'export' || action === 'detach') {
            const session = trackerSession();
            const story = trackerStory(session);
            if (!story) return;
            if (action === 'detach') detachTimeline(session, story);
            else download(JSON.stringify(exportTimeline(story), null, 2), 'Story-Timeline.json', 'application/json');
        }
    });
    settingsPanel.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        const data = new FormData(event.target);
        const session = trackerSession();
        try {
            correctTimelineClock(session, trackerStory(session), { date: data.get('date'), time: data.get('time') });
        } catch (error) { showError(error); }
    });
    trackerEvents.addEventListener('change', renderSettings);
    trackerEvents.addEventListener('appearance', applyAppearance);
    for (const event of [event_types.WORLDINFO_UPDATED, event_types.WORLDINFO_SETTINGS_UPDATED, event_types.CONNECTION_PROFILE_UPDATED, event_types.CONNECTION_PROFILE_CREATED, event_types.CONNECTION_PROFILE_DELETED]) {
        eventSource.on(event, renderSettings);
    }
    eventSource.on(event_types.UI_THEME_CHANGED, applyAppearance);
    applyAppearance();
    renderSettings();
}

async function loadView(filename, id) {
    const response = await fetch(new URL(filename, import.meta.url));
    if (!response.ok) throw new Error('Couldn’t open Story Tracker.');
    const element = new DOMParser().parseFromString(await response.text(), 'text/html').getElementById(id);
    if (!element) throw new Error('Couldn’t open Story Tracker.');
    stylesheet ??= new Promise((resolve, reject) => {
        const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: new URL('./style.css', import.meta.url).href });
        css.addEventListener('load', resolve, { once: true });
        css.addEventListener('error', () => {
            css.remove();
            stylesheet = undefined;
            reject(new Error('Couldn’t load the Story Tracker styles.'));
        }, { once: true });
        document.head.append(css);
    });
    await stylesheet;
    return element;
}

export async function initTrackerSettings() {
    settingsPanel = await loadView('./settings.html', 'chlo-tracker-settings');
    document.getElementById('story_tracker_container').append(settingsPanel);
    bindSettings();
}

async function mount() {
    widget = await loadView('./widget.html', 'chlo-tracker');
    document.body.append(widget);
    bind();
}

export async function openTracker() {
    const dock = phoneDock?.available() ? phoneDock : null;
    dock?.reveal();
    mounting ??= mount().catch(err => { mounting = undefined; throw err; });
    await mounting;
    // A slow first load must not reopen a dismissed tray or replace Visibility.
    if (dock && (dock !== phoneDock || dock.slot.hidden || !dock.available())) return;
    const phone = phoneDock?.available();
    if (phone) {
        if (!dock) phoneDock.reveal();
        if (!docked()) phoneDock.slot.append(widget);
    } else if (docked()) document.body.append(widget);
    widget.hidden = false;
    setCollapsed(!phone && !!trackerAppearance().folded);
    render();
    clampPosition();
}
