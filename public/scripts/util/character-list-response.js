/** Keep at most one small source (about 2 MiB of UTF-16), never live character objects.
 * Extensions may edit those objects; a refresh must restore a fresh copy from the server.
 * @param {number} limit Maximum source length in UTF-16 code units.
 * @returns {(response: Response) => Promise<object[]>}
 */
export function createCharacterListReader(limit = 1024 * 1024) {
    let source;
    return async function read(response) {
        const tag = response.headers?.get('ETag');
        if (!tag) return response.json();
        if (source?.tag === tag) {
            // Large libraries stay in the browser's HTTP cache without a second copy here.
            if (source.text === undefined) return response.json();
            response.body?.cancel().catch(() => {});
            return JSON.parse(source.text);
        }
        const text = await response.text();
        const data = JSON.parse(text);
        source = { tag, text: text.length <= limit ? text : undefined };
        return data;
    };
}
