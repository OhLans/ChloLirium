import fs from 'node:fs';
import path from 'node:path';
import { sync as writeFileAtomicSync } from 'write-file-atomic';
import { SETTINGS_FILE } from '../constants.js';
import { generateTimestamp, removeOldBackups } from '../util.js';
import { FileSummaryCache } from './file-summary-cache.js';
import { writeNewFile } from './new-file.js';

export function getSettingsBackupFilePrefix(handle) {
    return `settings_${handle}_`;
}

function isSettings(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function saveSettings(directories, settings) {
    if (!isSettings(settings)) return false;
    writeFileAtomicSync(path.join(directories.root, SETTINGS_FILE), JSON.stringify(settings, null, 4), 'utf8');
    return true;
}

export function restoreSettings(directories, snapshotPath) {
    const data = fs.readFileSync(snapshotPath, 'utf8');
    try {
        if (!isSettings(JSON.parse(data))) return false;
    } catch {
        return false;
    }
    // Preserve unknown extension keys, formatting and ordering byte for byte.
    writeFileAtomicSync(path.join(directories.root, SETTINGS_FILE), data, 'utf8');
    return true;
}

export function listSnapshots(directories, handle) {
    const prefix = getSettingsBackupFilePrefix(handle);
    return fs.readdirSync(directories.backups).filter(name => name.startsWith(prefix)).map(name => {
        const stat = fs.statSync(path.join(directories.backups, name));
        return { date: stat.ctimeMs, name, size: stat.size };
    });
}

export function backupSettings(directories, handle, automatic) {
    const source = path.join(directories.root, SETTINGS_FILE);
    if (automatic && !fs.existsSync(source)) return;
    const data = fs.readFileSync(source);
    if (automatic) {
        const latest = listSnapshots(directories, handle).reduce((a, b) => !a || b.date > a.date ? b : a, null);
        if (latest?.size === data.length && data.equals(fs.readFileSync(path.join(directories.backups, latest.name)))) return;
    }

    const prefix = getSettingsBackupFilePrefix(handle);
    const written = writeNewFile(directories.backups, prefix + generateTimestamp(), '.json', data);
    removeOldBackups(directories.backups, prefix, null, written);
}

// Used only for listing provider presets. Keep live settings, themes, speaker
// styles, and all write decisions independent of this bounded cache.
const presetCache = new FileSummaryCache();

function jsonFiles(directory, compare) {
    return fs.readdirSync(directory).filter(name => path.extname(name) === '.json').sort(compare);
}

export function readSettingsCollection(directory) {
    const values = [];
    for (const name of jsonFiles(directory)) {
        try {
            values.push(JSON.parse(fs.readFileSync(path.join(directory, name), 'utf8')));
        } catch {
            // Keep the remaining items available if one file cannot be loaded.
        }
    }
    return values;
}

export function readProviderPresets(directory) {
    const fileNames = [];
    const fileContents = [];
    for (const name of jsonFiles(directory, (a, b) => a.localeCompare(b))) {
        const file = path.join(directory, name);
        try {
            const stat = fs.statSync(file);
            let text = presetCache.get(file, stat);
            if (text === undefined) {
                text = fs.readFileSync(file, 'utf8');
                JSON.parse(text);
                presetCache.set(file, stat, text);
            }
            fileNames.push(path.parse(name).name);
            fileContents.push(text);
        } catch {
            console.warn('Could not read JSON preset', name);
        }
    }
    return { fileNames, fileContents };
}
