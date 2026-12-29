import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { fail, StoryContractError } from '../../domain/errors.mjs';
import { toText } from '../../domain/text.mjs';
import { commandOf, fieldsOf, known, numberOf, pointIn, readFlow, unknown, } from './maestro-file.mjs';
/** A `${…}` worked out as Maestro's JavaScript does, with the fixtures' answers. */
const evaluate = (value, { output }) => {
    if (typeof value !== 'string')
        return value;
    const run = (expression) => runInNewContext(`(${expression})`, { output });
    const whole = /^\$\{([^}]*)\}$/.exec(value);
    if (whole !== null)
        return run(String(whole[1]));
    return value.replace(/\$\{([^}]*)\}/g, (_match, expression) => String(run(expression)));
};
const textOf = (value, here) => String(evaluate(value, here));
/** An id is a pattern to Maestro, in any case, and a plain text here: one that is more fails. */
const idOf = (value, here) => {
    const id = textOf(value, here);
    return /[\\^$*+?()[\]{}|]/.test(id) ? unknown(`id pattern "${id}"`) : id;
};
const BELOW = ['below'];
const TAP = [...BELOW, 'repeat', 'delay', 'point', 'optional'];
/**
 * Maestro's selector: a text is a pattern the whole text or label must match; or an id. `also`
 * names the fields beside them that the caller looks after.
 */
const targetOf = (selector, here, also = []) => {
    if (typeof selector === 'string')
        return { by: 'pattern', value: textOf(selector, here) };
    const { id, text } = known('selector', selector, ['id', 'text', ...also]);
    if ((id === undefined) === (text === undefined))
        return unknown(`selector ${JSON.stringify(selector)}`);
    return id === undefined
        ? { by: 'pattern', value: textOf(text, here) }
        : { by: 'flowId', value: idOf(id, here) };
};
/** Waits for what the selector names to show, under its `below` when it has one. */
const look = (selector, here, ms) => {
    const target = targetOf(selector, here, TAP);
    const { below } = fieldsOf(selector);
    return below === undefined
        ? here.driver.show(target, ms)
        : here.driver.below(target, targetOf(below, here), ms);
};
/** The id Android gives its keyboard, which is not of the app and so not in the page. */
const KEYBOARD = '.*inputmethod.*';
/**
 * Whether what the selector names shows, in the time Maestro gives a look that may find
 * nothing. Only the screen says no: any other failure is one.
 */
const shows = async (selector, here) => {
    if (fieldsOf(selector).id === KEYBOARD)
        return here.driver.keyboard(true);
    const ms = await here.driver.optionalMs(targetOf(selector, here, TAP));
    try {
        await look(selector, here, ms);
        return true;
    }
    catch (error) {
        if (error instanceof StoryContractError && error.code === 'red')
            return false;
        throw error;
    }
};
/** Whether what the selector names is gone, or goes in that time. */
const hides = async (selector, here) => {
    if (fieldsOf(selector).id === KEYBOARD)
        return here.driver.keyboard(false);
    const { below } = fieldsOf(selector);
    const anchor = below === undefined ? null : targetOf(below, here);
    return here.driver.leaves(targetOf(selector, here, BELOW), anchor);
};
/** What a `true:` condition takes for false, as Maestro does; anything else holds. */
const isFalse = (value) => ['', 'false', 'undefined', 'null'].includes(value.trim().toLowerCase()) || Number(value) === 0;
const CONDITIONS = {
    true: async (value, here) => !isFalse(textOf(value, here)),
    platform: async (value) => String(value).toLowerCase() === 'android',
    visible: shows,
    notVisible: hides,
};
const holds = async (when, here) => {
    for (const [name, value] of Object.entries(when)) {
        const condition = CONDITIONS[name] ?? unknown(`condition "${name}"`);
        if (!(await condition(value, here)))
            return false;
    }
    return true;
};
/** The element a tap touches: the target, under its `below` when it has one. */
const tapped = (value, here) => fieldsOf(value).below === undefined
    ? here.driver.steady(targetOf(value, here, TAP))
    : look(value, here);
/** What a command answers that did nothing to the app, as its condition did not hold. */
const PASSED_OVER = Symbol('passed over');
const tapOn = async (value, here) => {
    const { repeat = 1, delay = 0, point, optional } = fieldsOf(value);
    if (optional === true && !(await shows(value, here)))
        return PASSED_OVER;
    const node = await tapped(value, here);
    for (let turn = 0; turn < Number(repeat); turn += 1) {
        if (turn > 0)
            await here.driver.phone.pause(Number(delay));
        await (point === undefined
            ? here.driver.touch(node)
            : here.driver.phone.touch(pointIn(point, node.box)));
    }
    return undefined;
};
const KEYS = {
    enter: ({ driver }) => driver.phone.enter(),
    back: ({ driver }) => driver.phone.tell('back'),
    home: ({ driver }) => driver.phone.tell('background'),
};
const runScript = async (value, here) => {
    const { file, env } = known('runScript', value, ['file', 'env']);
    if (path.basename(String(file)) !== 'run-fixture.js' || env?.FIXTURE === undefined)
        return unknown(`script ${String(file)}`);
    const params = JSON.parse(textOf(env.FIXTURE_PARAMS ?? '{}', here));
    return here.ask(textOf(env.FIXTURE, here), params);
};
const runFlow = async (value, here) => {
    const { when, commands, file } = typeof value === 'string'
        ? { file: value }
        : known('runFlow', value, ['when', 'commands', 'file']);
    if ((file === undefined) !== Array.isArray(commands))
        return fail('config', 'runFlow needs a file or a list of commands, and not both');
    if (when !== undefined && !(await holds(fieldsOf(when), here)))
        return PASSED_OVER;
    return file === undefined
        ? runCommands(commands, here)
        : runFile(path.resolve(here.folder, String(file)), here);
};
/** A direction the command knows, in Maestro's capitals or not. */
const wayOf = (what, value, ways) => ways.find((way) => way === String(value).toLowerCase()) ??
    unknown(`${what} direction "${String(value)}"`);
/** How many characters `eraseText` is told to erase; undefined for all there are. */
const erased = (value) => typeof value === 'object' && value !== null
    ? numberOf('eraseText', known('eraseText', value, ['charactersToErase']).charactersToErase)
    : numberOf('eraseText', value);
const SWIPE = ['start', 'end', 'direction', 'duration'];
const SCROLL = ['element', 'direction', 'speed', 'timeout', 'centerElement'];
const LAUNCH = ['appId', 'clearState', 'stopApp'];
/** A swipe between two points given as parts of the screen, or in a direction. */
const swipe = async (value, { driver }) => {
    const { start, end, direction } = known('swipe', value, SWIPE);
    if (direction !== undefined)
        return driver.swipe(null, wayOf('swipe', direction, ['up', 'down', 'left', 'right']));
    const screen = { x: 0, y: 0, ...driver.phone.size };
    return driver.phone.drag(pointIn(start, screen), pointIn(end, screen));
};
const COMMANDS = {
    tapOn,
    extendedWaitUntil: (value, here) => {
        const { visible, timeout } = known('extendedWaitUntil', value, ['visible', 'timeout']);
        return here.driver.show(targetOf(visible, here), numberOf('extendedWaitUntil timeout', evaluate(timeout, here)));
    },
    assertVisible: (value, here) => {
        targetOf(value, here, BELOW);
        return look(value, here);
    },
    assertNotVisible: (value, here) => here.driver.absent(targetOf(value, here)),
    scrollUntilVisible: (value, here) => {
        const { element, direction = 'down' } = known('scrollUntilVisible', value, SCROLL);
        const way = wayOf('scrollUntilVisible', direction, ['up', 'down']);
        return here.driver.scrollTo(targetOf(element, here), way);
    },
    inputText: (value, here) => {
        known('inputText', value, []);
        return here.driver.type(textOf(value, here));
    },
    eraseText: (value, here) => here.driver.erase(erased(value)),
    pressKey: (value, here) => (KEYS[String(value).toLowerCase()] ?? unknown(`key "${String(value)}"`))(here),
    launchApp: (value, here) => {
        const { clearState, stopApp } = known('launchApp', value, LAUNCH);
        return here.driver.launch({ clear: clearState === true, stop: stopApp !== false });
    },
    stopApp: (_value, here) => here.driver.stop(),
    openLink: (value, here) => here.driver.openLink(textOf(value, here)),
    back: async (_value, { driver }) => {
        await driver.settle();
        await driver.phone.tell('back');
    },
    hideKeyboard: (_value, here) => here.driver.phone.hideKeyboard(),
    waitForAnimationToEnd: (_value, here) => here.driver.settle(),
    setLocation: (value, here) => here.driver.phone.tell('setLocation', value),
    swipe,
    runScript,
    runFlow,
};
/** The commands that only look: Maestro counts a look's time from the last that did more. */
const LOOKS = new Set([
    'assertVisible',
    'assertNotVisible',
    'extendedWaitUntil',
]);
const runCommands = async (commands, here) => {
    for (const command of commands) {
        const [name, value] = commandOf(command);
        const run = COMMANDS[name] ?? unknown(`command "${name}"`);
        const answer = await run(value, here);
        if (answer !== PASSED_OVER && !LOOKS.has(name))
            here.driver.acted();
    }
};
const runFile = async (file, context) => {
    const bytes = (await context.fs.read(file)) ?? fail('config', `there is no flow ${file}`);
    await runCommands(readFlow(file, toText(bytes)), { ...context, folder: path.dirname(file) });
};
/** Runs the commands of a flow file. */
export const runMaestroFlow = async (file, context) => {
    context.driver.acted();
    await runFile(file, context);
};
