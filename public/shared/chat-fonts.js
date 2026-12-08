const fontTypes = new Map([
    ['.woff2', 'font/woff2'],
    ['.woff', 'font/woff'],
    ['.ttf', 'font/ttf'],
    ['.otf', 'font/otf'],
]);

/** Fonts are regular files in the account's fonts directory. */
export function chatFontType(file) {
    if (typeof file !== 'string' || file.length > 255 || /[\\/:*?"<>|]/.test(file)) return undefined;
    const extension = file.lastIndexOf('.');
    if (extension <= 0 || file.startsWith('.')) return undefined;
    if ([...file].some(character => character < ' ' || character === '\u007f')) return undefined;
    return fontTypes.get(file.slice(extension).toLowerCase());
}
