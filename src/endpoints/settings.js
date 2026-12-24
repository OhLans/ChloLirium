import fs from 'node:fs';
import path from 'node:path';

import express from 'express';
import _ from 'lodash';
import bytes from 'bytes';

import { backupSettings, getSettingsBackupFilePrefix, listSnapshots, readProviderPresets, readSettingsCollection, restoreSettings, saveSettings } from '../storage/settings.js';
import { readSpeakerStyles } from '../storage/speaker-styles.js';
import { SETTINGS_FILE } from '../constants.js';
import { getConfigValue } from '../util.js';
import { getAllUserHandles, getUserDirectories } from '../users.js';
import { getFileNameValidationFunction } from '../middleware/validateFileName.js';

export { getSettingsBackupFilePrefix }; // Existing server/plugin import path.

const ENABLE_EXTENSIONS = !!getConfigValue('extensions.enabled', true, 'boolean');
const ENABLE_EXTENSIONS_AUTO_UPDATE = !!getConfigValue('extensions.autoUpdate', true, 'boolean');
const ENABLE_ACCOUNTS = !!getConfigValue('enableUserAccounts', false, 'boolean');
const ENABLE_REQUEST_COMPRESSION = !!getConfigValue('performance.requestCompression.enabled', false, 'boolean');
const REQUEST_COMPRESSION_MIN = bytes.parse(getConfigValue('performance.requestCompression.minPayloadSize', '256kb'));
const REQUEST_COMPRESSION_MAX = bytes.parse(getConfigValue('performance.requestCompression.maxPayloadSize', '8mb'));
const REQUEST_COMPRESSION_TIMEOUT = Number(getConfigValue('performance.requestCompression.timeout', 3000, 'number'));

const BACKUP_INTERVAL = 10 * 60 * 1000;
const scheduledBackups = new Map();

function scheduleBackup(handle) {
    if (!scheduledBackups.has(handle)) {
        scheduledBackups.set(handle, _.throttle(() => backupUserSettings(handle), BACKUP_INTERVAL));
    }
    scheduledBackups.get(handle)();
}

function backupUserSettings(handle) {
    try {
        backupSettings(getUserDirectories(handle), handle, true);
    } catch (error) {
        // A scheduled backup can run after the response, outside the route's try/catch.
        console.error('Could not back up settings', error);
    }
}

export const router = express.Router();

router.post('/save', function (request, response) {
    try {
        if (!saveSettings(request.user.directories, request.body)) {
            return response.status(400).send({ error: 'Invalid settings.' });
        }
        scheduleBackup(request.user.profile.handle);
        response.send({ result: 'ok' });
    } catch (err) {
        console.error(err);
        response.status(500).send({ error: 'Could not save settings.' });
    }
});

router.post('/get', (request, response) => {
    let settings;
    try {
        const pathToSettings = path.join(request.user.directories.root, SETTINGS_FILE);
        settings = fs.readFileSync(pathToSettings, 'utf8');
    } catch (e) {
        return response.sendStatus(500);
    }

    const dirs = request.user.directories;
    const { fileContents: novelai_settings, fileNames: novelai_setting_names } = readProviderPresets(dirs.novelAI_Settings);
    const { fileContents: openai_settings, fileNames: openai_setting_names } = readProviderPresets(dirs.openAI_Settings);
    const { fileContents: textgenerationwebui_presets, fileNames: textgenerationwebui_preset_names } = readProviderPresets(dirs.textGen_Settings);
    const { fileContents: koboldai_settings, fileNames: koboldai_setting_names } = readProviderPresets(dirs.koboldAI_Settings);

    const worldFiles = fs
        .readdirSync(dirs.worlds)
        .filter(file => path.extname(file).toLowerCase() === '.json')
        .sort((a, b) => a.localeCompare(b));
    const world_names = worldFiles.map(item => path.parse(item).name);

    const themes = readSettingsCollection(dirs.themes);
    const movingUIPresets = readSettingsCollection(dirs.movingUI);
    const quickReplyPresets = readSettingsCollection(dirs.quickreplies);

    const instruct = readSettingsCollection(dirs.instruct);
    const context = readSettingsCollection(dirs.context);
    const sysprompt = readSettingsCollection(dirs.sysprompt);
    const reasoning = readSettingsCollection(dirs.reasoning);

    response.send({
        settings,
        koboldai_settings,
        koboldai_setting_names,
        world_names,
        novelai_settings,
        novelai_setting_names,
        openai_settings,
        openai_setting_names,
        textgenerationwebui_presets,
        textgenerationwebui_preset_names,
        themes,
        shared_speaker_styles: readSpeakerStyles(dirs),
        movingUIPresets,
        quickReplyPresets,
        instruct,
        context,
        sysprompt,
        reasoning,
        enable_extensions: ENABLE_EXTENSIONS,
        enable_extensions_auto_update: ENABLE_EXTENSIONS_AUTO_UPDATE,
        enable_accounts: ENABLE_ACCOUNTS,
        request_compression: {
            enabled: ENABLE_REQUEST_COMPRESSION,
            minPayloadSize: REQUEST_COMPRESSION_MIN || 0,
            maxPayloadSize: REQUEST_COMPRESSION_MAX || 0,
            timeout: REQUEST_COMPRESSION_TIMEOUT || 0,
        },
    });
});

router.post('/get-snapshots', async (request, response) => {
    try {
        response.json(listSnapshots(request.user.directories, request.user.profile.handle));
    } catch (error) {
        console.error(error);
        response.sendStatus(500);
    }
});

function withSnapshot(action) {
    return (request, response) => {
        const name = request.body?.name;
        const prefix = getSettingsBackupFilePrefix(request.user.profile.handle);
        if (typeof name !== 'string' || !name.startsWith(prefix)) {
            return response.status(400).send({ error: 'Invalid snapshot name' });
        }
        const file = path.join(request.user.directories.backups, name);
        try {
            if (!fs.existsSync(file)) return response.sendStatus(404);
            return action(request.user.directories, response, file);
        } catch (error) {
            console.error(error);
            return response.sendStatus(500);
        }
    };
}

router.post('/load-snapshot', getFileNameValidationFunction('name'), withSnapshot((directories, response, file) => {
    return response.send(fs.readFileSync(file, 'utf8'));
}));

router.post('/restore-snapshot', getFileNameValidationFunction('name'), withSnapshot((directories, response, file) => {
    if (!restoreSettings(directories, file)) {
        return response.status(400).send({ error: 'Invalid settings snapshot.' });
    }
    return response.sendStatus(204);
}));

router.post('/make-snapshot', async (request, response) => {
    try {
        backupSettings(request.user.directories, request.user.profile.handle, false);
        response.sendStatus(204);
    } catch (error) {
        console.error(error);
        response.sendStatus(500);
    }
});

/**
 * Initializes the settings endpoint
 */
export async function init() {
    try {
        for (const handle of await getAllUserHandles()) backupUserSettings(handle);
    } catch (error) {
        console.error('Could not enumerate users for settings backup', error);
    }
}
