const locales = new Set(['ar', 'be', 'cs', 'de', 'en', 'es', 'fa', 'fi', 'fr', 'hi', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sa', 'tr', 'uk', 'vi', 'zh']);

async function readJson(path) {
    const response = await fetch(new URL(path, import.meta.url));
    if (!response.ok) throw new Error(`Emoji data could not load (${response.status}).`);
    return response.json();
}

function normalize(value) {
    return value.normalize('NFKC').toLowerCase().replace(/[\uFE0E\uFE0F]/g, '').replace(/[_-]+/g, ' ').trim();
}

export async function loadCatalog(language) {
    const locale = language.split('-')[0].toLowerCase();
    const [data, labels] = await Promise.all([
        readJson('./vendor/data.json'),
        readJson(`./i18n/${locales.has(locale) ? locale : 'en'}.json`).catch(() => readJson('./i18n/en.json')),
    ]);
    const aliases = new Map();
    for (const [alias, id] of Object.entries(data.aliases)) {
        if (!aliases.has(id)) aliases.set(id, []);
        aliases.get(id).push(alias);
    }

    const emojis = data.emojis;
    const categories = new Map(data.categories.map(({ id, emojis: entries }) => [id, entries.filter(key => emojis[key]?.skins[0]?.native)]));
    const index = [...new Set([...categories.values()].flat())].map(id => {
        const emoji = emojis[id];
        const name = normalize(emoji.name);
        const terms = new Set([name, id, ...(aliases.get(id) || []), ...(emoji.keywords || []), ...(emoji.emoticons || []), ...emoji.skins.map(skin => skin.native)].filter(Boolean).map(normalize));
        return { id, name, terms: [...terms], exact: terms };
    });

    return {
        labels,
        categories,
        emojis,
        search(query) {
            const text = normalize(query);
            if (!text) return [];
            const words = text.split(/\s+/);
            const matches = [];
            for (const entry of index) {
                const score = entry.name === text ? 0 : entry.exact.has(text) ? 1 : entry.name.startsWith(text) ? 2 :
                    words.every(word => entry.terms.some(term => term.includes(word))) ? 3 : -1;
                if (score !== -1) matches.push({ id: entry.id, score });
            }
            return matches.sort((a, b) => a.score - b.score).map(match => match.id);
        },
    };
}
