import { beforeAll, afterAll, describe, test, expect, jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Chat storage reads these config values at module load. Environment variables take
// precedence over config.yaml, so setting them here lets the module import
// without a config file present. The short throttle interval keeps lodash
// timers from delaying the Jest process while still being long enough that a
// per-user (rather than per-chat) throttle would defer the second chat's backup.
process.env.SILLYTAVERN_BACKUPS_CHAT_ENABLED = 'true';
process.env.SILLYTAVERN_BACKUPS_CHAT_MAXTOTALBACKUPS = '-1';
process.env.SILLYTAVERN_BACKUPS_CHAT_THROTTLEINTERVAL = '200';
process.env.SILLYTAVERN_BACKUPS_CHAT_CHECKINTEGRITY = 'false';
process.env.SILLYTAVERN_BACKUPS_COMMON_NUMBEROFBACKUPS = '1';

/** @type {import('../src/endpoints/chats.js')} */
let chats;
let workDir;

beforeAll(async () => {
    chats = await import('../src/endpoints/chats.js');
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-backups-'));
});

afterAll(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
});

/**
 * Builds a minimal chat array like the client sends it.
 * @param {string} message Message text
 * @returns {object[]} Chat array
 */
function makeChat(message) {
    return [
        { user_name: 'User', character_name: 'Char', chat_metadata: {} },
        { name: 'Char', is_user: false, mes: message },
    ];
}

describe('getBackupKey', () => {
    test('keeps plain ASCII names unchanged', () => {
        expect(chats.getBackupKey('Seraphina')).toBe('seraphina');
        expect(chats.getBackupKey('Some Test')).toBe('some_test');
    });

    test('produces distinct stable keys for names that sanitize identically', () => {
        const keyA = chats.getBackupKey('雷电将军');
        const keyB = chats.getBackupKey('测试角色');

        expect(keyA).not.toBe(keyB);
        expect(chats.getBackupKey('雷电将军')).toBe(keyA);
    });
});

describe('chat backups', () => {
    test('a one-file quota retains the new snapshot even when the filesystem timestamps tie', async () => {
        const { backupChat } = await import('../src/storage/chat-writes.js');
        const dir = path.join(workDir, 'coarse-clock');
        const stat = fs.statSync;
        const RealDate = Date;
        const date = jest.spyOn(global, 'Date').mockImplementation(() => new RealDate(1700000000000));
        const tied = jest.spyOn(fs, 'statSync').mockImplementation((file, options) => {
            const info = stat(file, options);
            if (info && path.dirname(file) === dir) info.mtimeMs = 1000;
            return info;
        });
        try {
            for (const text of ['original', 'changed', 'latest']) {
                backupChat(dir, 'Test', text);
                const files = fs.readdirSync(dir);
                expect(files).toHaveLength(1);
                expect(fs.readFileSync(path.join(dir, files[0]), 'utf8')).toBe(text);
            }
        } finally {
            tied.mockRestore();
            date.mockRestore();
        }
    });

    test('chats with equal-length CJK names get independent backups and quotas', async () => {
        const backupsDir = path.join(workDir, 'backups');
        const chatsDir = path.join(workDir, 'chats');
        fs.mkdirSync(backupsDir, { recursive: true });
        fs.mkdirSync(chatsDir, { recursive: true });

        // numberOfBackups is 1: with a shared backup key, the second chat's
        // backup would evict the first; with a shared throttle, it would not be
        // written at the leading edge at all
        await chats.trySaveChat(makeChat('first'), path.join(chatsDir, 'a.jsonl'), true, 'test-user', '雷电将军', backupsDir);
        await chats.trySaveChat(makeChat('second'), path.join(chatsDir, 'b.jsonl'), true, 'test-user', '测试角色', backupsDir);

        const backupFiles = fs.readdirSync(backupsDir);
        expect(backupFiles).toHaveLength(2);

        const keyA = chats.getBackupKey('雷电将军');
        const keyB = chats.getBackupKey('测试角色');
        expect(backupFiles.some(f => f.startsWith(`chat_${keyA}_`))).toBe(true);
        expect(backupFiles.some(f => f.startsWith(`chat_${keyB}_`))).toBe(true);
    });
});

test('a confirmed overwrite snapshots the exact previous bytes and stops if the snapshot fails', async () => {
    const { trySaveChat } = await import('../src/storage/chat-writes.js');
    const file = path.join(workDir, 'existing.jsonl');
    const dir = path.join(workDir, 'snapshots');
    const original = Buffer.from('\uFEFF{}\r\n{"mes":"old"}\r\n{"partial"');
    fs.writeFileSync(file, original);
    await expect(trySaveChat(makeChat('new'), file, true, 'test', 'test', file)).rejects.toThrow();
    expect(fs.readFileSync(file)).toEqual(original);
    await trySaveChat(makeChat('new'), file, true, 'test', 'test', dir);
    const saved = fs.readdirSync(dir).find(name => name.startsWith('chat_pre_overwrite_'));
    expect(fs.readFileSync(path.join(dir, saved))).toEqual(original);
    expect(fs.readFileSync(file, 'utf8')).toContain('"mes":"new"');
});
