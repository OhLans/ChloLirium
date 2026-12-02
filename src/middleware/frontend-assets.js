import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { serverDirectory } from '../server-directory.js';

// Public URLs used by older add-ons and themes. The app itself uses the new paths.
const assets = express.Router();
const featureUrl = '/scripts/chlolirium/quick-replies';
const formerUrl = '/scripts/extensions/quick-reply';
const featureDir = path.join(serverDirectory, 'public', featureUrl);
assets.use('/css', express.static(path.join(serverDirectory, 'public/design'), { redirect: false, index: false }));

// Re-export live bindings. Serving the same JS source from two URLs would
// instantiate two registries, so an add-on and the app could see different sets.
assets.get(/^\/scripts\/extensions\/quick-reply\/((?:[\w-]+\/)*[\w-]+\.js)$/, (req, res, next) => {
    const file = req.params[0] === 'index.js' ? 'engine.js' : req.params[0];
    if (!fs.existsSync(path.join(featureDir, file))) return next();
    res.type('js').send(`export * from ${JSON.stringify(featureUrl + '/' + file)};\n`);
});
assets.use(formerUrl + '/html', express.static(path.join(featureDir, 'html'), { redirect: false, index: false }));
for (const suffix of ['css', 'less']) {
    assets.get(formerUrl + '/style.' + suffix, (_req, res) => res.sendFile(path.join(featureDir, 'editor.' + suffix)));
}
export default assets;
