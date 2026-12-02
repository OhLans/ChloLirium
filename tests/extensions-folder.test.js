import { afterEach, beforeEach, expect, test } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../tools/open-extensions.js', import.meta.url));
let dir, root, config;

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extensions folder '));
    root = path.join(dir, 'my profiles');
    config = path.join(dir, 'config.yaml');
    fs.mkdirSync(root);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function profile(name) {
    for (const child of ['chats', 'extensions']) fs.mkdirSync(path.join(root, name, child), { recursive: true });
    return path.join(root, name, 'extensions');
}
function configure(accounts) {
    fs.writeFileSync(config, JSON.stringify({ dataRoot: root, enableUserAccounts: accounts }));
}
function run(args = [], input = '') {
    return spawnSync(process.execPath, [cli, '--configPath', config, '--print', ...args], { cwd: dir, input, encoding: 'utf8' });
}

test('opens the configured default profile without migrating settings or creating folders', () => {
    configure(false);
    const contents = fs.readFileSync(config);
    profile('other');
    let result = run();
    expect(result.status).toBe(1);
    expect(fs.existsSync(path.join(root, 'default-user'))).toBe(false);
    const expected = profile('default-user');
    result = run();
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(expected);
    expect(fs.readFileSync(config)).toEqual(contents);
});

test('multiple profiles require a choice and service directories are not offered', () => {
    configure(true);
    profile('Amy');
    const chosen = profile('Lee');
    fs.mkdirSync(path.join(root, '_cache', 'extensions'), { recursive: true });
    fs.writeFileSync(path.join(root, 'notes.txt'), '');
    const result = run([], '2\n');
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(chosen);
    expect(result.stderr).toContain('1. Amy');
    expect(result.stderr).not.toContain('_cache');
    expect(run(['--profile', '../outside']).status).toBe(1);
});

test('respects a server dataRoot override including spaces', () => {
    configure(false);
    const other = path.join(dir, 'other data', 'default-user', 'extensions');
    fs.mkdirSync(other, { recursive: true });
    const result = run(['--dataRoot', path.join(dir, 'other data')]);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe(other);
});
