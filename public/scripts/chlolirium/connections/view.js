import { readView } from '../view.js';

/** The provider controllers bind to these actual fields when the application starts. */
export async function mountProviderForms() {
    const host = document.getElementById('chlo-provider-forms');
    if (host) host.replaceWith(await readView(new URL('./providers.html', import.meta.url)));
}
