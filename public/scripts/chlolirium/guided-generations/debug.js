import { extension_settings } from '../../extensions.js';
import { extensionName } from './settings-state.js';

const logs = [];

function log(level, args) {
    if (!extension_settings[extensionName]?.debugMode) return;
    console[level]('[Guided Generations]', ...args);
    try {
        logs.push(`${new Date().toISOString()} ${level}: ${args.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' ')}`);
        if (logs.length > 200) logs.shift();
    } catch {
        // Console output is still available for values with circular references.
    }
}

export const debugLog = (...args) => log('log', args);
export const debugWarn = (...args) => log('warn', args);
export const getDebugText = () => logs.join('\n');
export const clearDebug = () => { logs.length = 0; };
