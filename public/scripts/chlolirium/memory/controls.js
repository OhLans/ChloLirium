export function node(tag, text = '', cls = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = text;
    return el;
}

export function icon(name) {
    const el = node('i', '', 'fa-solid fa-' + name);
    el.setAttribute('aria-hidden', 'true');
    return el;
}

export function report(error) {
    if (error?.name !== 'AbortError') toastr.error(error.message || 'Please try again.', 'Memory');
}

export function button(text, run, primary = false) {
    const el = node('button', text, primary ? 'mw-btn mw-primary' : 'mw-btn');
    el.type = 'button';
    el.addEventListener('click', async () => {
        el.disabled = true;
        try {
            await run(el);
        } catch (error) {
            report(error);
        } finally {
            el.disabled = false;
        }
    });
    return el;
}

export function row(text, name, run, hint = '') {
    const el = button('', run);
    el.className = 'mw-row';
    el.append(icon(name), node('span', text), hint ? node('small', hint) : icon('chevron-right'));
    return el;
}

export function field(parent, title, type, value, options = []) {
    const label = node('label', title);
    const el = node(type === 'select' || type === 'textarea' ? type : 'input', '', 'text_pole');
    el.setAttribute('aria-label', title);
    if (type === 'select') {
        for (const [id, name] of options) el.add(new Option(name, id));
        if (value && !options.some(([id]) => id === value)) el.add(new Option('Unavailable · ' + value, value));
    } else if (type === 'number') {
        el.type = type;
        [el.min, el.max] = options;
        el.required = true;
    } else if (type === 'textarea') {
        el.rows = 7;
    } else if (type === 'checkbox') {
        el.type = type;
        el.className = '';
        el.checked = value;
    }
    el.value = value;
    if (type === 'checkbox') {
        label.className = 'mw-check';
        label.prepend(el);
    } else {
        label.append(el);
    }
    parent.append(label);
    return el;
}

export function settingsCard(parent) {
    const group = node('div', '', 'mw-card');
    parent.append(group);
    return group;
}

export function section(parent, title, open = false) {
    const details = node('details');
    details.open = open;
    const summary = node('summary', title);
    summary.append(icon('chevron-right'));
    details.append(summary);
    parent.append(details);
    return details;
}
