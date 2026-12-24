import fs from 'node:fs';
import path from 'node:path';
import { sync as writeFileAtomicSync } from 'write-file-atomic';

// Timestamp-based names can repeat, even within a single import. Keep name
// selection and publication synchronous within the server's event loop.
export function writeNewFile(directory, stem, extension, data) {
    let name = stem + extension;
    for (let n = 2; fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false }); n++) {
        name = `${stem} (${n})${extension}`;
    }
    writeFileAtomicSync(path.join(directory, name), data, 'utf8');
    return name;
}
