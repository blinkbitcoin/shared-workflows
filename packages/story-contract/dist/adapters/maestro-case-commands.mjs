import { caseLabel } from '../domain/casing.mjs';
/**
 * How long a flow lets the screen settle before a step that a screen still drawing would
 * fool: a scroll (which only moves down, so it passes a row drawn after it started), a check
 * that something is absent (true of anything not drawn yet) and a choice between texts that
 * differ in case. It returns as soon as the screen is still.
 */
export const SETTLE_MS = 5000;
export const SETTLE = { waitForAnimationToEnd: { timeout: SETTLE_MS } };
/** The flow variable that says whether the text was on screen in the story's case. */
const FOUND = 'output.storyContractExactCase';
/**
 * A tap on the text in the story's case when the screen has it, else on it in any case under
 * the fallback's label: decided once, before either taps, as the first tap changes the screen.
 */
export const tapCommands = (target, context) => {
    const exact = context.exact(target);
    if (exact === null)
        return [{ tapOn: context.select(target) }];
    return [
        SETTLE,
        { evalScript: `\${${FOUND} = false}` },
        {
            runFlow: {
                when: { visible: exact.select },
                commands: [{ evalScript: `\${${FOUND} = true}` }],
            },
        },
        { runFlow: { when: { true: `\${${FOUND}}` }, commands: [{ tapOn: exact.select }] } },
        {
            runFlow: {
                label: caseLabel(exact.text),
                when: { true: `\${!${FOUND}}` },
                commands: [{ tapOn: context.select(target) }],
            },
        },
    ];
};
/** Runs only when the text is not on screen in the story's case, so the run warns.
 *  Checks `visible` (fast when exact case matches) rather than `notVisible` (which polls
 *  5s and false-fails transient screens like Sent, Email verified, or toasts). */
export const caseCheck = (target, context) => {
    const exact = context.exact(target);
    return exact === null
        ? []
        : [
            { evalScript: `\${${FOUND} = false}` },
            {
                runFlow: {
                    when: { visible: exact.select },
                    commands: [{ evalScript: `\${${FOUND} = true}` }],
                },
            },
            {
                runFlow: {
                    label: caseLabel(exact.text),
                    when: { true: `\${!${FOUND}}` },
                    commands: [{ evalScript: `\${true}` }],
                },
            },
        ];
};
/** Runs `commands` only when `selector` is not already visible on screen. */
const whenNotVisible = (selector, commands) => [
    SETTLE,
    { evalScript: `\${${FOUND} = false}` },
    {
        runFlow: {
            when: { visible: selector },
            commands: [{ evalScript: `\${${FOUND} = true}` }],
        },
    },
    { runFlow: { when: { true: `\${!${FOUND}}` }, commands } },
];
/**
 * Scrolls to the text in the story's case; failing that, to it in any case, warned.
 * Checks whether the target is already visible first so `scrollUntilVisible` with
 * `centerElement: true` never swipes past elements already at the top of a scroll view.
 */
export const scrollCommands = (until, context, direction) => {
    const dir = direction === 'up' ? { direction: 'UP', speed: 90 } : {};
    const exact = context.exact(until);
    if (exact === null) {
        const selector = context.select(until);
        return whenNotVisible(selector, [
            { scrollUntilVisible: { element: selector, ...dir, centerElement: true } },
        ]);
    }
    return whenNotVisible(exact.select, [
        { scrollUntilVisible: { element: exact.select, ...dir, centerElement: true, optional: true } },
        {
            runFlow: {
                label: caseLabel(exact.text),
                when: { notVisible: exact.select },
                commands: [
                    { scrollUntilVisible: { element: context.select(until), ...dir, centerElement: true } },
                ],
            },
        },
    ]);
};
