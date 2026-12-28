import { stringify } from 'yaml';
import { flowStem } from '../domain/flows.mjs';
import { categoryOf } from '../domain/requirements.mjs';
import { escapeRegex, toBytes } from '../domain/text.mjs';
import { caseCheck, SETTLE, scrollCommands, tapCommands, } from './maestro-case-commands.mjs';
/**
 * How long a flow waits for something to show: a screen that loads (an invoice made, a map
 * drawn) can take longer than `assertVisible`'s few seconds. It returns as soon as it shows,
 * so only a flow that fails waits this long.
 */
export const SHOW_MS = 15000;
/**
 * How long a check right after a launch waits: a cold start (a debug build loading its bundle,
 * an instrumented one most of all) can take minutes. It too returns as soon as it shows.
 */
export const START_MS = 180000;
/**
 * A switch as Maestro finds it: its label, in the state given, to the right of the label's own
 * text. The row's title reads the same words and is never checked, so without `rightOf` a
 * check that the switch is off would pass on the title alone. An element id names the switch
 * itself and nothing beside it, so one found by id has no `rightOf`: no element is to the
 * right of itself.
 */
const switchIn = (selector, on) => ({
    ...selector,
    ...(on === null ? {} : { checked: on }),
    ...(Object.hasOwn(selector, 'id') ? {} : { rightOf: selector }),
});
/** Back online: what a flow that takes the device off the network runs when it ends. */
const ONLINE = { setAirplaneMode: 'disabled' };
const COMMANDS = {
    launch: ({ clearState, stopApp }) => [
        { launchApp: { clearState, ...(stopApp === undefined ? {} : { stopApp }) } },
    ],
    tap: ({ target }, context) => tapCommands(target, context),
    type: ({ text, target }, context) => [
        ...(target === null ? [] : tapCommands(target, context)),
        text === '' ? { eraseText: 50 } : { inputText: text },
    ],
    expectVisible: ({ target }, context) => [
        {
            extendedWaitUntil: {
                visible: context.select(target),
                timeout: context.afterLaunch ? START_MS : SHOW_MS,
            },
        },
        ...caseCheck(target, context),
    ],
    expectNotVisible: ({ target }, { select }) => [SETTLE, { assertNotVisible: select(target) }],
    expectBelow: ({ target, anchor }, { select }) => [
        {
            extendedWaitUntil: {
                visible: { ...select(target), below: select(anchor) },
                timeout: SHOW_MS,
            },
        },
    ],
    expectEnabled: ({ target, enabled }, { select }) => [
        { assertVisible: { ...select(target), enabled } },
    ],
    scroll: ({ until, direction }, context) => until === null ? ['scroll'] : scrollCommands(until, context, direction),
    swipe: ({ from, direction }, { select }) => [
        {
            swipe: {
                ...(from === null ? {} : { from: select(from) }),
                direction: direction.toUpperCase(),
            },
        },
    ],
    // Taps only a switch in the other state, so setting one already set changes nothing.
    setSwitch: ({ target, on, after = [] }, context) => [
        SETTLE,
        {
            runFlow: {
                when: { visible: switchIn(context.select(target), !on) },
                commands: [
                    { tapOn: switchIn(context.select(target), !on) },
                    ...after.flatMap((action) => commandsOf(action, context)),
                ],
            },
        },
        { extendedWaitUntil: { visible: switchIn(context.select(target), on), timeout: SHOW_MS } },
    ],
    expectSwitch: ({ target, on }, { select }) => [
        { extendedWaitUntil: { visible: switchIn(select(target), on), timeout: SHOW_MS } },
    ],
    setNetwork: ({ online }) => [online ? ONLINE : { setAirplaneMode: 'enabled' }],
    back: () => ['back'],
    openLink: ({ url }) => [{ openLink: url }],
    background: () => [{ pressKey: 'Home' }],
    hideKeyboard: () => ['hideKeyboard'],
    wait: ({ ms }) => ms >= 1000
        ? [
            {
                extendedWaitUntil: {
                    visible: '__story_contract_sleep__',
                    timeout: ms,
                    optional: true,
                },
            },
        ]
        : [{ waitForAnimationToEnd: { timeout: ms } }],
    runFixture: ({ name, params }, { script }) => script(name, params),
    // Fixture parameters are text, as the fixture service takes them.
    setDevSwitch: ({ name, on }, { script }) => script('dev-switch', { name, on: String(on) }),
};
/**
 * Maestro's `text` matches visible text and accessibility labels alike, as a regular
 * expression the whole text must match: a story's text is escaped to be meant literally, and
 * a pattern goes as it is. Its `id` is such an expression too, matched in any case, so an
 * element id is escaped and held to its own case (`(?-i)`): an id is the app's own name for
 * one element, and another id that differs from it only in case, or that a `.` in it happens
 * to match, is another element. There is no fallback to another case as text has: an id in
 * the wrong case is the wrong id.
 */
const SELECTORS = {
    text: (value) => ({ text: escapeRegex(value) }),
    label: (value) => ({ text: escapeRegex(value) }),
    pattern: (value) => ({ text: value }),
    id: (value) => ({ id: `(?-i)${escapeRegex(value)}` }),
};
const CONFIG = 'config.yaml';
// biome-ignore lint/suspicious/noTemplateCurlyInString: Maestro's variable, filled in by `-e APP_ID=…`
const APP_ID = '${APP_ID}';
/** A flow under its area, or under its namespace and area: both, so a switch cleans up. */
const FLOW = /^(?:[a-z0-9-]+\/)?[a-z0-9-]+\/[^/]+\.yaml$/;
/** Every command written out in full: Maestro reads no YAML aliases (`*a1`) and parses YAML 1.1 booleans (`Yes`/`No`/`On`/`Off`). */
const DUMP = { lineWidth: 0, aliasDuplicateObjects: false, version: '1.1' };
const commandsOf = (action, context) => COMMANDS[action.kind](action, context);
const flowHeader = (plan, context) => ({
    appId: APP_ID,
    name: `${plan.storyId}: ${plan.scenario}`,
    tags: [
        'story',
        plan.area,
        plan.storyId,
        ...context.namespaceTags(plan),
        ...(plan.requirements.some((item) => categoryOf(item.kind) === 'physical-device')
            ? ['device']
            : []),
    ],
    // A flow that took the device offline puts it back however it ends, so the next one starts online.
    ...(plan.actions.some((action) => action.kind === 'setNetwork')
        ? { onFlowComplete: [ONLINE] }
        : {}),
});
/** What a flow's setup is, after its launch: the fixtures and switches that set the story up. */
const SETUP = new Set(['runFixture', 'setDevSwitch']);
/** Where the story's steps begin: after the launch and the setup that follows it. */
const stepsAt = (actions) => {
    if (actions[0]?.kind !== 'launch')
        return -1;
    const first = actions.findIndex((action, index) => index > 0 && !SETUP.has(action.kind));
    return first === -1 ? actions.length : first;
};
/** The flow's commands, with its story markers where its setup, its steps and it end. */
const commandsOfFlow = (plan, context) => {
    const steps = stepsAt(plan.actions);
    const marked = plan.actions.flatMap((action, index) => [
        ...(index === steps ? context.story(plan, 'steps') : []),
        ...commandsOf(action, { ...context, afterLaunch: plan.actions[index - 1]?.kind === 'launch' }),
        ...(index === 0 && steps !== -1 ? context.story(plan, 'setup') : []),
    ]);
    if (steps === -1)
        return marked;
    return [
        ...marked,
        ...(steps === plan.actions.length ? context.story(plan, 'steps') : []),
        ...context.story(plan, 'end'),
    ];
};
const renderFlow = (plan, context) => [
    `# Generated by story-contract from ${plan.storyId}, scenario "${plan.scenario}".`,
    '# Do not edit: change the step library, an override or the story, then compile again.',
    stringify(flowHeader(plan, context), DUMP).trimEnd(),
    '---',
    stringify(commandsOfFlow(plan, context), DUMP),
].join('\n');
const renderConfig = (glob) => [
    '# Generated by story-contract: every flow compiled from the user stories. Do not edit.',
    stringify({ flows: [glob] }, DUMP),
].join('\n');
/** The flows' folders under the flows directory: the area, under its namespace if any. */
const LAYOUTS = {
    flat: { glob: '*/*.yaml', up: '../' },
    namespaced: { glob: '*/*/*.yaml', up: '../../' },
};
const contextOf = ({ selectors, fixtureScript, fixtureFlows, namespaces, storyScript }, layout) => ({
    afterLaunch: false,
    namespaceTags: (plan) => namespaces === null ? [] : [`${namespaces.tag}:${String(plan.namespace)}`],
    select: (selector) => {
        const target = selectors.target(selector);
        return SELECTORS[target.by](target.value);
    },
    exact: (selector) => {
        const target = selectors.target(selector);
        return target.by === 'text' || target.by === 'label'
            ? { select: { text: `(?-i)${escapeRegex(target.value)}` }, text: target.value }
            : null;
    },
    script: (fixture, params) => [
        {
            runScript: {
                file: `${layout.up}${fixtureScript}`,
                env: { FIXTURE: fixture, FIXTURE_PARAMS: JSON.stringify(params) },
            },
        },
        ...(Object.hasOwn(fixtureFlows, fixture)
            ? [{ runFlow: { file: `${layout.up}${fixtureFlows[fixture]}` } }]
            : []),
    ],
    story: (plan, phase) => storyScript === null
        ? []
        : [
            {
                runScript: {
                    file: `${layout.up}${storyScript}`,
                    env: { STORY: flowStem(plan), PHASE: phase },
                },
            },
        ],
});
export const maestroYamlEmitter = (options) => {
    const layout = options.namespaces === null ? LAYOUTS.flat : LAYOUTS.namespaced;
    const context = contextOf(options, layout);
    return {
        emit: (plans) => [
            { path: CONFIG, bytes: toBytes(renderConfig(layout.glob)) },
            ...plans.map((plan) => ({
                path: `${flowStem(plan)}.yaml`,
                bytes: toBytes(renderFlow(plan, context)),
            })),
        ],
        owns: (path) => path === CONFIG || FLOW.test(path),
    };
};
