// Artwork belongs to the active UI theme. Only normalized raster data can
// enter a CSS url. Never accept remote paths or executable SVG from a preset.
export const designs = ['None', 'Butterfly', 'Moonlight', 'Rose garden', 'Wisteria', 'Stardust', 'Golden thread', 'Frost', 'Black feathers'];
export const speakers = ['character', 'persona'];
export const artStyles = [3, 4, 6, 8];
export const illustrated = style => style === 3 || style === 6;

function number(value, fallback, min, max) {
    return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

export function raster(value) {
    return typeof value === 'string' && value.length <= 350000 && /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(value) ? value : '';
}

export function decoration(role, saved) {
    const image = raster(saved?.image);
    const custom = saved?.design === 'Custom' && image;
    const persona = role === 'persona';
    return {
        design: custom || designs.includes(saved?.design) ? saved.design : (persona ? 'Butterfly' : 'Moonlight'),
        color: typeof saved?.color === 'string' && /^#[a-f0-9]{6}$/i.test(saved.color) ? saved.color : (persona ? '#ffb6a7' : '#ffdc9e'),
        play: ['always', 'hover', 'still'].includes(saved?.play) ? saved.play : 'always',
        scale: number(saved?.scale, 100, 85, 125),
        speed: number(saved?.speed, 100, 30, 220),
        power: number(saved?.power, 96, 10, 100),
        image,
    };
}

export function artwork(style, saved, role) {
    const source = ['portrait', 'magnolias', 'roses'].includes(saved?.source) ? saved.source
        : style === 4 ? (role === 'persona' ? 'roses' : 'magnolias') : 'portrait';
    return {
        source,
        ratio: Number.isFinite(saved?.ratio) && saved.ratio > 0 ? saved.ratio : 1,
        x: number(saved?.x, 50, 0, 100),
        y: number(saved?.y, illustrated(style) ? 0 : style === 4 ? null : 23, 0, 100),
        zoom: number(saved?.zoom, 100, 100, 300),
        height: number(saved?.height, style === 4 ? 96 : 104, 78, 180),
        fade: number(saved?.fade, illustrated(style) ? 25 : style === 4 ? 90 : 42, 2, 100),
        opacity: number(saved?.opacity, style === 4 ? 60 : 96, 10, 100),
        flip: saved?.flip === true,
        image: raster(saved?.image),
    };
}

export function normalizeChatArt(saved) {
    const decorations = {};
    const illustrations = {};
    for (const role of speakers) {
        decorations[role] = decoration(role, saved?.decorations?.[role]);
        for (const style of artStyles) {
            illustrations[style] ??= {};
            illustrations[style][role] = artwork(style, saved?.illustrations?.[style]?.[role], role);
        }
    }
    return { decorations, illustrations };
}
