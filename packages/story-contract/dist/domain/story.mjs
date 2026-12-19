import { contentHash } from './hash.mjs';
const DOC_STRING_FENCE = '"""';
/** How an argument reads in a feature file, so a change to it changes the scenario's hash. */
const argumentLines = (argument) => {
    if (argument === undefined)
        return [];
    if (argument.kind === 'docString')
        return [DOC_STRING_FENCE, ...argument.content.split('\n'), DOC_STRING_FENCE];
    return argument.rows.map((row) => `| ${row.join(' | ')} |`);
};
const stepLines = (step) => [
    `${step.keyword} ${step.text}`,
    ...argumentLines(step.argument),
];
const STEP_LINE = /^(Given|When|Then|And|But|\*) (.+)$/;
/** A Gherkin step line (`When I tap "Send"`) as a step, or null when it is not one. */
export const parseStepLine = (line) => {
    const match = STEP_LINE.exec(line.trim());
    return match === null ? null : { keyword: match[1], text: match[2] };
};
/** The hash of a scenario's name and steps; a step's argument counts only when it has one. */
export const scenarioHash = (name, steps) => contentHash([name, ...steps.flatMap(stepLines)].join('\n'));
/** The hash of what the author wrote; it ignores where the story came from and its shots. */
export const storyHash = (story) => contentHash([story.title, ...story.prose, ...story.gherkin].join('\n'));
