function loadAction(path, name = 'default') {
    return async (...args) => (await import(path))[name](...args);
}

// The original composer groups these actions differently from the drawer.
const undo = ['Undo last continuation', 'rotate-left', 'showUndoButton', loadAction('./scripts/guidedContinue.js', 'undoLastGuidedAddition')];
const revert = ['Revert to original reply', 'clock-rotate-left', 'showRevertButton', loadAction('./scripts/guidedContinue.js', 'revertToOriginalGuidedContinue')];
const fun = ['Fun Prompts', 'gamepad', '', loadAction('./scripts/persistentGuides/funGuide.js')];

const guideActions = [
    ['Situational', 'location-dot', '', loadAction('./scripts/persistentGuides/situationalGuide.js')],
    ['Thinking', 'brain', '', loadAction('./scripts/persistentGuides/thinkingGuide.js')],
    ['Clothes', 'shirt', '', loadAction('./scripts/persistentGuides/clothesGuide.js')],
    ['State', 'person', '', loadAction('./scripts/persistentGuides/stateGuide.js')],
    ['Rules', 'list-ol', '', loadAction('./scripts/persistentGuides/rulesGuide.js')],
    ['Custom guide', 'pen-to-square', '', loadAction('./scripts/persistentGuides/customGuide.js')],
    ['Custom Auto guide', 'robot', '', loadAction('./scripts/persistentGuides/customAutoGuide.js')],
];
const guideControls = [
    ['Show guides', 'eye', '', loadAction('./scripts/persistentGuides/showGuides.js')],
    ['Edit guides', 'pen-to-square', '', loadAction('./scripts/persistentGuides/editGuides.js')],
    ['Flush guides', 'trash', '', loadAction('./scripts/persistentGuides/flushGuides.js')],
    ['Stat Tracker', 'chart-line', '', loadAction('./scripts/persistentGuides/trackerGuide.js')],
];
const tools = [
    ['Corrections', 'pen-to-square', 'showCorrectionsButton', loadAction('./scripts/tools/corrections.js', 'corrections')],
    ['Separated Thinking', 'brain', 'showSeparatedThinkingButton', loadAction('./scripts/tools/separatedThinking.js')],
    ['Spellchecker', 'spell-check', 'showSpellcheckerButton', loadAction('./scripts/tools/spellchecker.js', 'spellchecker')],
    ['Edit Intros', 'file-pen', 'showEditIntrosButton', loadAction('./scripts/tools/editIntros.js')],
];
const inputActions = [
    ['Simple Send', 'paper-plane', 'showSimpleSendButton', loadAction('./scripts/simpleSend.js', 'simpleSend')],
    ['Recover Input', 'rotate-left', 'showRecoverInputButton', loadAction('./scripts/inputRecovery.js', 'recoverInput')],
];
const clearInput = ['Clear Input', 'trash', 'showClearInputButton', loadAction('./scripts/tools/clearInput.js')];

export const actionGroups = [
    { title: 'Generation', actions: [
        ['Guided Response', 'message', 'showGuidedResponse', loadAction('./scripts/guidedResponse.js', 'guidedResponse')],
        ['Guided Swipe', 'repeat', 'showGuidedSwipe', loadAction('./scripts/guidedSwipe.js', 'guidedSwipe')],
        ['Guided Continue', 'arrow-right', 'showGuidedContinue', loadAction('./scripts/guidedContinue.js', 'guidedContinue')],
        ['Impersonate in first person', 'user', 'showImpersonate1stPerson', loadAction('./scripts/guidedImpersonate.js', 'guidedImpersonate')],
        ['Impersonate in second person', 'user-group', 'showImpersonate2ndPerson', loadAction('./scripts/guidedImpersonate2nd.js', 'guidedImpersonate2nd')],
        ['Impersonate in third person', 'users', 'showImpersonate3rdPerson', loadAction('./scripts/guidedImpersonate3rd.js', 'guidedImpersonate3rd')],
        undo,
        revert,
    ] },
    { title: 'Persistent guides', actions: [...guideActions, ...guideControls] },
    { title: 'Tools', actions: [...tools, ...inputActions, clearInput, fun] },
];

export const composerMenus = [
    { id: 'guides', title: 'Persistent Guides', setting: 'showPersistentGuidesMenu', groups: [[...guideActions, fun], guideControls] },
    { id: 'tools', title: 'Guided Generations Tools', setting: 'showGuidedToolsMenu', groups: [inputActions, [undo, revert], [...tools, clearInput]] },
];

// Keep shortcuts in the same order in the picker and the composer without moving the dialog actions.
const shortcuts = actionGroups.flatMap(group => group.actions).filter(([, , key]) => key);
const primaryKeys = ['showSimpleSendButton', 'showGuidedSwipe', 'showGuidedResponse'];
export const primaryShortcuts = primaryKeys.map(key => shortcuts.find(action => action[2] === key));
export const otherShortcuts = shortcuts.filter(action => !primaryKeys.includes(action[2]));

export const automaticGuides = [
    ['Thinking', 'autoTriggerThinking', loadAction('./scripts/persistentGuides/thinkingGuide.js')],
    ['State', 'autoTriggerState', loadAction('./scripts/persistentGuides/stateGuide.js')],
    ['Clothes', 'autoTriggerClothes', loadAction('./scripts/persistentGuides/clothesGuide.js')],
    ['Custom Auto guide', 'enableAutoCustomAutoGuide', loadAction('./scripts/persistentGuides/customAutoGuide.js')],
];
