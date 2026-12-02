/** Read trusted, application-owned HTML. Callers supply a module-relative URL, never user data. */
export async function readView(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load ${url.pathname}: ${response.status}`);
    const view = document.createElement('template');
    view.innerHTML = await response.text();
    return view.content;
}
