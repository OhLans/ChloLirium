import { chat, keepCurrentSwipes } from '../../script.js';
import { t } from '../i18n.js';
import { SlashCommand } from '../slash-commands/SlashCommand.js';
import { SlashCommandParser } from '../slash-commands/SlashCommandParser.js';

let registered = false;

export function registerSwipeCleanupCommands() {
    if (registered) return;
    registered = true;
    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'keepswipe',
        callback: async () => {
            const index = chat.findLastIndex(message => !message.is_user && !message.is_system);
            if (index < 0) return '';
            const counts = await keepCurrentSwipes([index]);
            return counts.messages ? String(index) : '';
        },
        returns: 'the zero-based message index, or an empty string if no swipes were removed',
        helpString: 'Keep only the displayed swipe of the most recent AI message.',
    }));

    SlashCommandParser.addCommandObject(SlashCommand.fromProps({
        name: 'cleanallswipes',
        aliases: ['delallswipes'],
        callback: async () => {
            const { messages, swipes } = await keepCurrentSwipes(chat.map((_, index) => index));
            if (!swipes) return 'clean';
            return t`Removed ${swipes} unused swipes from ${messages} messages.`;
        },
        returns: 'a summary, or "clean" when no swipes were removed',
        helpString: 'Permanently remove every unused swipe in the current chat, keeping each displayed reply.',
    }));
}
