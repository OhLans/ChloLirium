import { readView } from '../view.js';

/** Assemble the preset view before initializing native controls or extensions. The forms live here in both layouts. */
export async function mountPresetDrawer() {
    const host = document.getElementById('chlo-response-workspace');
    if (!host) return;
    const [drawer, fields, editor] = await Promise.all(['drawer.html', 'parameters.html', 'prompt-editor.html']
        .map(name => readView(new URL(name, import.meta.url))));
    drawer.getElementById('chlo-parameter-fields').replaceWith(fields);
    drawer.getElementById('chlo-prompt-editor').replaceWith(editor);
    host.replaceWith(drawer);
}
