import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { integratedFeatures } from '../public/shared/compat/integrated-extensions.js';
import { integratedFeatures as formerRegistry } from '../public/scripts/chlolirium/legacy-extensions.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const excluded = new Set(['node_modules', 'lib', 'third-party', 'dist', 'tokenizers']);
function files(dir, accept) {
    return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
        const name = dir + '/' + entry.name;
        if (entry.isDirectory()) return excluded.has(entry.name) ? [] : files(name, accept);
        return accept.test(name) ? [name] : [];
    });
}
function imports(file) {
    return Array.from(read(file).matchAll(/\b(?:from\s*|import\s*\(\s*|import\s*)(['"])([^'"]+)\1/g), m => {
        const specifier = m[2];
        return specifier.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) : specifier;
    });
}

function dependencyViolations() {
    const violations = [];
    for (const dir of ['src', 'public/shared', 'public/scripts/chlolirium']) {
        for (const file of files(dir, /\.m?js$/)) {
            for (const dep of imports(file)) {
                if ((file.startsWith('src/') && dep.startsWith('public/') && !dep.startsWith('public/shared/'))
                    || (file.startsWith('src/storage/') && /^(src\/(?:endpoints|middleware)\/|express$)/.test(dep))
                    || (file.startsWith('public/') && /^(src\/|node:)/.test(dep))
                    || (file.startsWith('public/shared/') && /^public\/(?!shared\/)/.test(dep))) {
                    violations.push(file + ' → ' + dep);
                }
            }
        }
    }
    return violations;
}

test('storage has no HTTP/view dependencies; only universal contracts cross the server/browser boundary', () => {
    expect(dependencyViolations()).toEqual([]);
    expect(formerRegistry).toBe(integratedFeatures);
});

test('built-in selectors keep inline style changes local to their component', () => {
    // A style attribute inside :has() makes unrelated inline writes (including
    // the camera transform) invalidate ancestor selectors throughout the app.
    const sheets = ['public/design', 'public/scripts/chlolirium'].flatMap(dir => files(dir, /\.css$/));
    expect(sheets.filter(file => /:has\([^{};]*\[style\b/i.test(read(file).replace(/\/\*[\s\S]*?\*\//g, '')))).toEqual([]);
});

test('native persona control IDs have a single owner; the shell only hosts the panel', () => {
    const ids = text => Array.from(text.matchAll(/\sid="([^"]+)"/g), match => match[1]);
    const shell = new Set(ids(read('public/index.html')));
    const persona = ids(read('public/scripts/chlolirium/personas/drawer.html'));
    expect(shell.has('PersonaManagement')).toBe(true);
    expect(persona).toContain('persona_description');
    expect(new Set(persona).size).toBe(persona.length);
    expect(persona.filter(id => shell.has(id))).toEqual([]);
});

test('the Character view owns the native form and its fixed header and advanced fields', () => {
    const ids = text => Array.from(text.matchAll(/\sid="([^"]+)"/g), match => match[1]);
    const shell = new Set(ids(read('public/index.html')));
    const editor = ids(read('public/scripts/chlolirium/courtyard/features/character-panels/editor.html'));
    expect(shell.has('character-editor-header-host')).toBe(true);
    expect(shell.has('rm_ch_create_block')).toBe(true);
    expect(editor).toEqual(expect.arrayContaining(['form_create', 'add_avatar_button', 'character_name_pole', 'scenario_pole', 'description_textarea', 'char-management-dropdown']));
    expect(new Set(editor).size).toBe(editor.length);
    expect(editor.filter(id => shell.has(id))).toEqual([]);
});

test('the Character library owns one toolbar while the list and pager remain stable in the shell', () => {
    const ids = text => Array.from(text.matchAll(/\sid="([^"]+)"/g), match => match[1]);
    const shell = ids(read('public/index.html'));
    const toolbar = ids(read('public/scripts/chlolirium/courtyard/features/character-panels/toolbar.html'));
    expect(shell).toEqual(expect.arrayContaining(['character-library-toolbar-host', 'rm_print_characters_block', 'rm_print_characters_pagination']));
    expect(toolbar).toEqual(expect.arrayContaining(['rm_button_panel_pin', 'character_search_bar', 'character_sort_order', 'charListGridToggle', 'bulkEditButton', 'rm_buttons_container', 'rcp-avatar-shapes']));
    expect(new Set(toolbar).size).toBe(toolbar.length);
    expect(toolbar.filter(id => shell.includes(id))).toEqual([]);
});

test('application templates and actions do not send users to upstream help or support invites', () => {
    const legacy = /https?:\/\/(?:docs\.sillytavern\.app\b|discord(?:\.gg\/|\.com\/invite\/)(?:sillytavern|RZdyAEUPR5)\b)/i;
    const shipped = ['public/index.html', 'public/script.js', ...files('public/scripts', /\.(?:html|js)$/)];
    const offending = shipped.filter(file => read(file).split('\n').some(line => !/^\s*(?:\/\/|\*|\/\*|<!--)/.test(line) && legacy.test(line)));
    expect(offending).toEqual([]);
});

test('preset and provider fields have one owner across both layouts and the app shell', () => {
    const ids = text => Array.from(text.matchAll(/\sid="([^"]+)"/g), match => match[1]);
    const shell = new Set(ids(read('public/index.html')));
    const views = {
        'presets/drawer.html': ['settings_preset_openai', 'openai-tab-content-presets', 'completion_prompt_manager'],
        'presets/parameters.html': ['temp_openai', 'openai_max_context', 'openai_reasoning_effort', 'logit_bias_openai'],
        'presets/prompt-editor.html': ['completion_prompt_manager_popup', 'completion_prompt_manager_popup_entry_form_injection_trigger', 'completion_prompt_manager_popup_entry_form_save'],
        'connections/providers.html': ['chat_completion_source', 'api_key_openrouter', 'custom_model_id', 'openai_proxy_preset'],
    };
    const seen = new Set();
    for (const [file, contract] of Object.entries(views)) {
        const owned = ids(read('public/scripts/chlolirium/' + file));
        expect(owned).toEqual(expect.arrayContaining(contract));
        expect(owned.filter(id => shell.has(id) || seen.has(id))).toEqual([]);
        expect(new Set(owned).size).toBe(owned.length);
        for (const id of owned) seen.add(id);
    }
});

test('the group builder owns its controls, member rows and detached roster while the shell owns the group library entry', () => {
    const ids = text => Array.from(text.matchAll(/\sid="([^"]+)"/g), match => match[1]);
    const shell = ids(read('public/index.html'));
    const builder = ids(read('public/scripts/chlolirium/groups/drawer.html'));
    expect(shell).toEqual(expect.arrayContaining(['rm_group_chats_block', 'group_list_template']));
    expect(builder).toEqual(expect.arrayContaining(['rm_group_chat_name', 'rm_group_activation_strategy', 'rm_group_members', 'rm_group_filter', 'group_member_template', 'group-roster-window-template', 'groupMemberListPopout']));
    expect(new Set(builder).size).toBe(builder.length);
    expect(builder.filter(id => shell.includes(id))).toEqual([]);
});

test('chat and settings storage can be used without importing another HTTP router', () => {
    for (const endpoint of ['backups', 'data-maid']) {
        const deps = imports('src/endpoints/' + endpoint + '.js');
        expect(deps).not.toContain('src/endpoints/chats.js');
        expect(deps).not.toContain('src/endpoints/settings.js');
    }
    expect(imports('src/endpoints/chats.js')).toEqual(expect.arrayContaining([
        'src/storage/chat-import.js', 'src/storage/chat-transcript.js', 'src/storage/chat-writes.js',
    ]));
    expect(imports('src/endpoints/settings.js')).toContain('src/storage/settings.js');
});
