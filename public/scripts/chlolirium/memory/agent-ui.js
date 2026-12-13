import { accountStorage } from '../../util/AccountStorage.js';
import { bindTargets } from './targets.js';
import { node, button, field, section } from './controls.js';
import { routines, findRoutine, forgetRoutine } from './agent.js';
import { restorePanelWidth } from './frontend.js';
import { promptEvidence } from './evidence.js';
import { replayPanel } from './replay.js';

const label = value => typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? 'Default';
export function diff(card, before, patch) {
    for (const [k, after] of Object.entries(patch)) {
        const part = section(card, k, true);
        if (before && Object.hasOwn(before, k)) part.append(node('small', 'Before'), node('div', label(before[k]), 'damon-diff'));
        part.append(node('div', label(after), 'damon-diff mw-accent'));
    }
}

export function toolCard(card, p, { apply, session, read, signal, controls, guide }) {
    if (p.tool === 'guide') return card.append(button('Show me where', () => guide(p.guide)));
    if (p.tool === 'run') return card.append(button('Review routine', () => controls.start(p.name)));
    card.append(node('strong', p.title));
    if (p.tool === 'writing') {
        for (const [i, text] of p.variants.entries()) card.append(node('p', text, 'damon-diff'), button('Replace selection' + (i ? ' · ' + (i + 1) : ''), () => apply(i)));
        return;
    }
    if (p.tool === 'tracker') {
        card.append(node('small', 'Starts tracking from this point. Earlier automatic updates and alternative swipe reviews become one corrected state.'));
        diff(card, p.review.before, p.review.after);
    } else if (p.diff) {
        for (const [name, before, after] of p.diff) diff(card, { [name]: before }, { [name]: after });
    } else if (p.tool === 'routine') diff(card, { steps: p.before }, p.patch);
    else diff(card, p.before, p.patch);
    if (p.tool === 'flashback') replayPanel(card, session, p, read, signal, controls.fill);
    card.append(button('Apply changes', () => apply(), true));
}

export function bindAgent(host, damon, { refresh, closePanel, busy, active }) {
    const key = 'damon-permission';
    let mode = accountStorage.getItem(key) === 'ask' ? 'ask' : 'review';
    const find = id => host.querySelector(id);
    const input = find('textarea#damon-input') || find('#mw-ask textarea');
    const strip = find('#damon-context');
    const modes = host.querySelectorAll('[data-access]');
    let target, queue, force, share = false, running = false;
    restorePanelWidth();
    function fill(value) {
        if (input.value.trim() && input.value.trim() !== value) throw new Error('Finish your current question first.');
        damon.show('history');
        input.value = value;
        input.dispatchEvent(new Event('input'));
        input.focus();
    }
    function sync() {
        for (const b of modes) {
            b.setAttribute('aria-pressed', String(mode === b.dataset.access));
            b.disabled = busy();
        }
        strip.replaceChildren();
        const chip = (title, action) => strip.append(button(title, () => { action(); sync(); }));
        if (target) chip(target.label.slice(0, 60) + ' ×', () => { target = null; });
        if (force) chip(force + ' ×', () => { force = null; });
        if (share) chip('Share last prompt once ×', () => { share = false; });
        if (queue?.length) {
            if (!running) chip('Next · ' + queue[0].slice(0, 45), () => fill(queue[0]));
            if (!running && queue.length > 1 && !busy()) chip('Run remaining', () => {
                fill(queue[0]);
                running = true;
                input.form.requestSubmit();
            });
            chip('End routine', () => { queue = null; running = false; });
        }
        strip.hidden = !strip.children.length;
    }
    function start(name) {
        const row = findRoutine(name);
        if (!row) throw new Error('That routine changed.');
        if (row.steps.some(s => findRoutine(s))) throw new Error('Nested routines cannot run. Save the individual steps instead.');
        running = false;
        queue = [...row.steps];
        fill(queue[0]);
        sync();
    }
    function options(panel, session) {
        const tools = section(panel, 'Agent tools and routines');
        tools.id = 'damon-tool-list';
        tools.append(node('small', 'Ask only reads. Review waits for approval. Act can apply an explicit widget or reminder change directly until reload. Overwrites and bulk changes always need review. Shift + right-click opens the browser menu.'));
        tools.append(node('small', 'Requests can share selected objects, named books, preset blocks, tracker state or chapter text with your Assistant provider. Your roleplay composer is only shared when attached.'));
        const override = field(tools, 'Tool for next question', 'select', force || '', [['', 'Choose automatically'],
            ['diagnostic', 'Investigate Memory'], ['prompt', 'Inspect prompt'], ['books', 'Review and edit Lorebooks'], ['tracker', 'Story Tracker'],
            ['flashback', 'Flashback replay'], ['preset', 'Presets'], ['routing', 'Model assignments'], ['appearance', 'Interface'], ['routine', 'Teach routine']]);
        override.onchange = () => {
            force = override.value;
            if (force !== 'prompt') {
                share = false;
                const checkbox = tools.querySelector('input[type="checkbox"]');
                if (checkbox) checkbox.checked = false;
            }
            sync();
        };
        tools.append(node('small', 'Run remaining continues through read-only steps and pauses for review. Each step may use model requests.'));
        const recent = promptEvidence(session.metadata, true);
        if (recent.length) {
            const local = section(tools, 'Last accepted prompt · local preview');
            local.append(node('small', 'Held in this tab. Only text messages are captured.'));
            local.addEventListener('toggle', () => {
                if (!local.open) return;
                for (const message of recent[0].messages) local.append(node('strong', message.role), node('p', message.text));
            }, { once: true });
            const shareBox = field(tools, 'Share latest prompt, matching entries and preset with next inspection', 'checkbox', !!share);
            shareBox.onchange = () => { share = shareBox.checked && recent[0].messages; force = share ? 'prompt' : null; override.value = force || ''; sync(); };
        } else tools.append(node('small', 'Generate a roleplay reply to inspect the accepted prompt in this tab.'));
        tools.append(button('Inspect last prompt', () => fill('Inspect the last prompt. What was injected, and why?')),
            button('Investigate memory', () => fill('Check everything in my memory system. Give me numbered findings.')),
            button('Prepare next chapter', () => fill('Prepare next chapter.')),
            button('Teach a routine', () => fill('Remember a routine named ')));
        for (const { name, steps } of routines()) {
            const part = section(tools, name);
            steps.forEach((s, i) => part.append(node('p', (i + 1) + '. ' + s)));
            part.append(button('Start', () => start(name)));
            if (mode !== 'ask') part.append(button('Delete routine', () => {
                if (confirm('Delete routine “' + name + '”?')) { forgetRoutine(name); queue = null; refresh(); }
            }));
        }
        panel.prepend(tools);
    }
    find('#damon-routines').onclick = () => {
        damon.show('options');
        const tools = find('#damon-tool-list');
        if (tools) { tools.open = true; tools.scrollIntoView({ block: 'nearest' }); }
    };
    for (const b of modes) b.onclick = () => {
        if (busy()) return;
        mode = b.dataset.access;
        accountStorage.setItem(key, mode);
        if (active()) active().access = mode;
        refresh();
    };
    const dismiss = bindTargets(host, selected => {
        if (busy() || !closePanel()) return;
        force = null;
        share = false;
        target = selected;
        damon.open('history');
        sync();
        input.focus();
    });
    sync();
    return { sync, fill, start, options, mode: () => mode, context: () => ({ target, share, force }),
        advance(item) {
            if (!running || !queue?.length || item?.proposal || input.value.trim()) { running = false; sync(); return; }
            fill(queue[0]);
            input.form.requestSubmit();
        },
        pause() { running = false; share = false; sync(); },
        sent(question) {
            if (queue?.[0] === question) queue.shift();
            else running = false;
            force = null;
            target = undefined;
            share = false;
            sync();
        },
        clear() { queue = null; force = null; running = false; target = undefined; share = false; dismiss(); sync(); },
    };
}
