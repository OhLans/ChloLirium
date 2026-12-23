import path from 'node:path';
import fs from 'node:fs';

import express from 'express';
import sanitize from 'sanitize-filename';

import { saveThemeFiles } from '../storage/speaker-styles.js';

export const router = express.Router();

router.post('/save', (request, response) => {
    if (!request.body || !request.body.name) {
        return response.sendStatus(400);
    }

    const { shared_speaker_styles: shared, ...theme } = request.body;
    if (shared !== undefined && (!shared?.defaults || !shared?.speakers ||
        typeof shared.defaults !== 'object' || typeof shared.speakers !== 'object' ||
        Array.isArray(shared.defaults) || Array.isArray(shared.speakers))) {
        return response.sendStatus(400);
    }
    const filename = sanitize(`${theme.name}.json`);
    saveThemeFiles(request.user.directories, filename, theme, shared);

    return response.sendStatus(200);
});

router.post('/delete', (request, response) => {
    if (!request.body || !request.body.name) {
        return response.sendStatus(400);
    }

    try {
        const filename = path.join(request.user.directories.themes, sanitize(`${request.body.name}.json`));
        if (!fs.existsSync(filename)) {
            console.error('Theme file not found:', filename);
            return response.sendStatus(404);
        }
        fs.unlinkSync(filename);
        return response.sendStatus(200);
    } catch (error) {
        console.error(error);
        return response.sendStatus(500);
    }
});
