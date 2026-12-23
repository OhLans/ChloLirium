import fs from 'node:fs';
import path from 'node:path';
import { sync as writeFileAtomicSync } from 'write-file-atomic';

const sharedFile = directories => path.join(directories.root, 'speaker-styles.json');

export function readSpeakerStyles(directories) {
    const file = sharedFile(directories);
    if (!fs.existsSync(file)) return null;
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
        console.error('Could not read shared speaker styles', error);
        return null;
    }
}

// One explicit save can edit both layers. Keep the writes synchronous so a
// settings read cannot see half of a change, and roll back on a failed write.
export function saveThemeFiles(directories, filename, theme, shared) {
    const target = path.join(directories.themes, filename);
    const json = JSON.stringify(theme, null, 4);
    if (shared === undefined) {
        writeFileAtomicSync(target, json, 'utf8');
        return;
    }
    const file = sharedFile(directories);
    const previous = fs.existsSync(file) ? fs.readFileSync(file) : null;
    writeFileAtomicSync(file, JSON.stringify(shared, null, 4), 'utf8');
    try {
        writeFileAtomicSync(target, json, 'utf8');
    } catch (error) {
        if (previous === null) fs.unlinkSync(file);
        else writeFileAtomicSync(file, previous);
        throw error;
    }
}
