import express from 'express';
import { findChatFont, listChatFonts } from '../storage/chat-fonts.js';

export const router = express.Router();

router.get('/', async (request, response, next) => {
    try {
        const files = await listChatFonts(request.user.directories.fonts);
        response.set('Cache-Control', 'private, no-cache').json(files);
    } catch (error) {
        next(error);
    }
});

router.get('/files/:name', async (request, response, next) => {
    try {
        const font = await findChatFont(request.user.directories.fonts, request.params.name);
        if (!font) return response.sendStatus(404);
        return response.type(font.mimeType).set('Cache-Control', 'private, no-cache').sendFile(font.file);
    } catch (error) {
        return next(error);
    }
});
