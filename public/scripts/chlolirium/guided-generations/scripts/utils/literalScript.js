import { SlashCommandScope } from '../../../../slash-commands/SlashCommandScope.js';

/** Substitute values after parsing so an instruction or reply remains text. */
export function runLiteralScript(context, commands, values, options) {
    const scope = new SlashCommandScope();
    for (const [key, value] of Object.entries(values)) scope.setMacro(`gg-${key}`, String(value ?? ''));
    return context.executeSlashCommandsWithOptions(commands, { ...options, scope });
}
