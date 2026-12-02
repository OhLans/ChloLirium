// The drawer owns its DOM. Persona commands, persisted settings and locks live in personas.js.
let panel;
let currentId = '';
let revealCurrent = false;

export async function mountPersonaDrawer() {
    if (panel) return;
    const host = document.getElementById('PersonaManagement');
    const response = await fetch(new URL('./drawer.html', import.meta.url));
    if (!response.ok) throw new Error('Could not load the Persona Management view: ' + response.status);
    // This is a static, same-origin application template. Persona names never enter it.
    host.innerHTML = await response.text();
    panel = host;
    const get = id => panel.querySelector('#' + id);
    const trigger = document.querySelector('#persona-management-button > .drawer-toggle');
    const actions = get('rpp-actions');
    const closeActions = focus => {
        actions.open = false;
        if (focus) actions.querySelector('summary').focus({ preventScroll: true });
    };
    get('rpp-close').addEventListener('click', () => {
        trigger.click();
        trigger.focus({ preventScroll: true });
    });
    const search = get('persona_search_bar');
    const tools = get('rpp-picker-tools');
    get('rpp-find').addEventListener('click', event => {
        tools.hidden = !tools.hidden;
        event.currentTarget.setAttribute('aria-expanded', String(!tools.hidden));
        if (!tools.hidden) search.focus();
        else if (search.value) {
            search.value = '';
            search.dispatchEvent(new Event('input', { bubbles: true }));
        }
    });
    get('rpp-actions-content').addEventListener('click', event => {
        if (event.target.closest('.rpp-action:not(:disabled,.disabled)')) closeActions(actions.contains(document.activeElement));
    });
    document.addEventListener('pointerdown', event => {
        if (actions.open && !actions.contains(event.target)) closeActions(false);
    });
    panel.addEventListener('keydown', event => {
        if (event.key === 'Escape' && actions.open) {
            event.preventDefault();
            event.stopPropagation();
            closeActions(true);
        }
    });
    const menu = get('persona-management-dropdown');
    // Extensions may register commands after app-ready.
    const syncCommands = () => {
        menu.parentElement.hidden = !Array.from(menu.options).some(option => !option.disabled && !option.hidden && option.value !== 'default' && option.id !== 'persona_lorebook_link');
        get('rpp-link-lorebook').hidden = !menu.querySelector('#persona_lorebook_link');
    };
    new MutationObserver(syncCommands).observe(menu, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'id', 'value'] });
    syncCommands();
    panel.querySelector('.rpp-banner-image').addEventListener('error', event => { event.target.hidden = true; });
    new MutationObserver(() => {
        if (!panel.classList.contains('openDrawer')) {
            closeActions(false);
            return;
        }
        revealCurrent = true;
        updatePersonaDrawer(currentId);
    }).observe(panel, { attributes: true, attributeFilter: ['class'] });
}

export function createPersonaChoice(id, name, src) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'avatar-container';
    row.dataset.avatarId = id;
    row.title = name;
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.dataset.avatarId = id;
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.src = src;
    avatar.append(img);
    const label = document.createElement('span');
    label.className = 'ch_name';
    label.textContent = name;
    row.append(avatar, label);
    return row;
}

export function updatePersonaDrawer(id, { imageChanged = false, choicesChanged = false } = {}) {
    if (currentId !== id || choicesChanged) revealCurrent = true;
    currentId = id;
    if (!panel) return;
    const image = panel.querySelector('.rpp-banner-image');
    if (imageChanged) image.removeAttribute('src');
    if (!panel.classList.contains('openDrawer')) return;
    if (!id) {
        image.hidden = true;
        image.removeAttribute('src');
        return;
    }
    const url = new URL('User Avatars/' + encodeURIComponent(id), document.baseURI).href;
    if (image.getAttribute('src') !== url) {
        image.hidden = false;
        image.src = url;
    }
    if (!revealCurrent) return;
    revealCurrent = false;
    const list = panel.querySelector('#user_avatar_block');
    const active = list.querySelector('.selected');
    if (!active) return;
    const item = active.getBoundingClientRect();
    const strip = list.getBoundingClientRect();
    if (item.left < strip.left) list.scrollLeft += item.left - strip.left;
    else if (item.right > strip.right) list.scrollLeft += item.right - strip.right;
}
