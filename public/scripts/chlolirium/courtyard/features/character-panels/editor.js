/** The fixed header and the scrolling body are parts of one form, mounted before handlers bind. */
let mount;
export function mountCharacterEditor() {
    return mount ??= loadEditor();
}

async function loadEditor() {
    const header = document.getElementById('character-editor-header-host');
    if (!header) return;
    const response = await fetch(new URL('./editor.html', import.meta.url));
    if (!response.ok) throw new Error('Could not load the Character editor: ' + response.status);
    const view = document.createElement('template');
    // Only the same-origin application template is parsed as HTML; card data is assigned as text or values.
    view.innerHTML = await response.text();
    const fixed = view.content.querySelector('template[data-editor-header]').content;
    const scrolling = view.content.querySelector('template[data-editor-body]').content;
    header.replaceWith(fixed);
    document.getElementById('rm_ch_create_block').replaceChildren(scrolling);
}

export function closeCharacterDefinitions() {
    document.getElementById('rcp-advanced-inline').open = false;
}
