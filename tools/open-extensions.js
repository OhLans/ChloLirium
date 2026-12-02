import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import open from 'open';
import { CommandLineParser } from '../src/command-line.js';
import { DEFAULT_USER, USER_DIRECTORY_TEMPLATE } from '../src/constants.js';
import { serverDirectory } from '../src/server-directory.js';
import { getConfigValue, setConfigFilePath } from '../src/util.js';

async function main() {
    process.chdir(serverDirectory);
    const { values } = parseArgs({ options: {
        configPath: { type: 'string' },
        dataRoot: { type: 'string' },
        global: { type: 'boolean' },
        profile: { type: 'string' },
        print: { type: 'boolean' },
    } });
    const defaults = new CommandLineParser().getDefaultConfig(Boolean(values.global));
    const configPath = values.global ? defaults.configPath : values.configPath ?? defaults.configPath;
    // Read the same settings as startup without creating a config, data root or profile.
    if (!fs.existsSync(configPath)) throw new Error('No configuration found. Start the app once, or pass --configPath.');
    setConfigFilePath(configPath);
    const root = path.resolve(values.global ? defaults.dataRoot : values.dataRoot ?? getConfigValue('dataRoot', defaults.dataRoot));
    const accounts = getConfigValue('enableUserAccounts', false, 'boolean');
    const folder = name => path.join(root, name, USER_DIRECTORY_TEMPLATE.extensions);
    const isDir = name => fs.statSync(name, { throwIfNoEntry: false })?.isDirectory();
    if (!isDir(root)) throw new Error('Data folder not found: ' + root);
    const profiles = accounts
        ? fs.readdirSync(root).filter(name => isDir(path.join(root, name)) && isDir(folder(name)) && isDir(path.join(root, name, USER_DIRECTORY_TEMPLATE.chats))).sort()
        : [DEFAULT_USER.handle].filter(name => isDir(folder(name)));
    if (!profiles.length) throw new Error('No initialized profile found. Start the app once with this data folder: ' + root);

    let selected = values.profile;
    if (selected === undefined && profiles.length === 1) selected = profiles[0];
    if (selected === undefined) {
        const input = createInterface({ input: process.stdin, output: process.stderr });
        try {
            profiles.forEach((name, i) => console.error(`${i + 1}. ${name}`));
            const answer = (await input.question('Open extensions for which profile? Enter its number: ')).trim();
            if (/^[1-9]\d*$/.test(answer)) selected = profiles[Number(answer) - 1];
        } finally {
            input.close();
        }
    }
    if (!profiles.includes(selected)) throw new Error('Choose an existing profile: ' + profiles.join(', '));
    const target = folder(selected);
    if (values.print) console.log(target);
    else await open(target);
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
