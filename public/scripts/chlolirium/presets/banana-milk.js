// The edited Scene Runner preset keeps these IDs when renamed, copied or exported.
export const bananaMilkReasoning = {
    claude: ['b59a2ad1-1f18-5415-a392-28d4117ced94', 'd4b0de79-b823-4cc4-87d7-6119048ee08a'],
    gemini: ['acf43ebf-be43-4048-b97a-3f9b6f240be3', 'ac96376e-5777-595b-8f48-359f864b0685', 'ac9e3d9a-15b2-4b08-8cd4-4bd87680add5'],
};

const judge = '7c2d91fa-5e08-4b36-9d47-1af60b83c2e5';
const teeth = 'b7c92e04-8a31-4d6f-95e2-3c07f1a8d46b';
const modelNeutral = new Set([judge, teeth, '6a29a489-d661-56e3-b2cb-cc3751836487', 'a82c2967-307d-5abb-81ee-23fa68b2c362']);

export const bananaMilkOptions = [
    { id: '74b1b005-6cf9-4247-9a45-1a084377905b', label: 'Reasoning Limit (Gemini 4 HNC)' },
    { id: 'bm-demons-of-delusion-gemini', label: 'Demons of Delusion (Gemini)' },
    { id: 'bm-demons-of-delusion-claude', label: 'Demons of Delusion (Claude)' },
    { id: judge, label: 'Judge: Resistance Roll' },
    { id: teeth, label: 'Teeth: Consequences' },
];

export function isBananaMilkSceneRunner(prompts) {
    return Array.isArray(prompts)
        && prompts.some(prompt => prompt?.identifier === bananaMilkReasoning.claude[0]
            || prompt?.identifier === 'bm-demons-of-delusion-gemini'
            || prompt?.identifier === 'bm-demons-of-delusion-claude');
}

export function withBananaMilkPromptLabels(preset) {
    if (!isBananaMilkSceneRunner(preset.prompts)) return preset;
    const prompts = preset.prompts.map(prompt => {
        if (!modelNeutral.has(prompt?.identifier) || typeof prompt.name !== 'string') return prompt;
        const name = prompt.name.replace(/ \(Claude\)(?=\s*(?:- alt)?$)/, '');
        return name === prompt.name ? prompt : { ...prompt, name };
    });
    return { ...preset, prompts };
}
