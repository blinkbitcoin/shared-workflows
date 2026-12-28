import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { parseAllDocuments } from 'yaml';
import { fail, StoryContractError } from '../../domain/errors.mjs';
import { toText } from '../../domain/text.mjs';
/** How long a condition gives its text to show before it does not hold. */
const CONDITION_MS = 700;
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
const unknown = (what) => fail('unsupported', `no Maestro ${what} in a browser yet`);
const fieldsOf = (value) => typeof value === 'object' && value !== null ? value : {};
/** The value's fields, all of them known. */
const known = (what, value, names) => {
    const fields = fieldsOf(value);
    for (const name of Object.keys(fields))
        if (!names.includes(name))
            unknown(`${what} field "${name}"`);
    return fields;
};
/** An id is a pattern to Maestro and a plain text here: one that is more than that fails. */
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
        : { by: 'id', value: idOf(id, here) };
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
/** Whether what the selector names shows. Only the screen says no: any other failure is one. */
const shows = async (selector, here) => {
    if (fieldsOf(selector).id === KEYBOARD)
        return here.driver.phone.keyboardOpen();
    try {
        await look(selector, here, CONDITION_MS);
        return true;
    }
    catch (error) {
        if (error instanceof StoryContractError && error.code === 'red')
            return false;
        throw error;
    }
};
const CONDITIONS = {
    true: async (value, here) => textOf(value, here) === 'true',
    platform: async (value) => String(value).toLowerCase() === 'android',
    visible: shows,
    notVisible: async (value, here) => {
        await here.driver.settle();
        return !(await shows(value, here));
    },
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
/** `point: 95%,50%`: a part of the element's width and height. */
const pointIn = (point, { box }) => {
    const [across, down] = String(point).split(',').map(Number.parseFloat);
    return { x: box.x + (box.width * across) / 100, y: box.y + (box.height * down) / 100 };
};
const tapOn = async (value, here) => {
    const { repeat = 1, delay = 0, point, optional } = fieldsOf(value);
    if (optional === true && !(await shows(value, here)))
        return;
    const node = await tapped(value, here);
    for (let turn = 0; turn < Number(repeat); turn += 1) {
        if (turn > 0)
            await here.driver.phone.pause(Number(delay));
        await (point === undefined
            ? here.driver.touch(node)
            : here.driver.phone.touch(pointIn(point, node)));
    }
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
    if (when !== undefined && !(await holds(when, here)))
        return;
    if (file !== undefined)
        await runMaestroFlow(path.resolve(here.folder, String(file)), here);
    await runCommands((commands ?? []), here);
};
const SWIPE = ['start', 'end', 'direction', 'duration'];
const SCROLL = ['element', 'direction', 'speed', 'timeout', 'centerElement'];
const LAUNCH = ['appId', 'clearState', 'stopApp'];
/** A swipe between two points given as parts of the screen, or in a direction. */
const swipe = async (value, { driver }) => {
    const { start, end, direction } = known('swipe', value, SWIPE);
    if (direction !== undefined)
        return driver.swipe(null, String(direction).toLowerCase());
    const screen = { box: { x: 0, y: 0, ...driver.phone.size } };
    return driver.phone.drag(pointIn(start, screen), pointIn(end, screen));
};
const COMMANDS = {
    tapOn,
    extendedWaitUntil: (value, here) => {
        const { visible, timeout } = known('extendedWaitUntil', value, ['visible', 'timeout']);
        return here.driver.show(targetOf(visible, here), Number(timeout));
    },
    assertVisible: (value, here) => {
        targetOf(value, here, BELOW);
        return look(value, here);
    },
    assertNotVisible: (value, here) => here.driver.absent(targetOf(value, here)),
    scrollUntilVisible: (value, here) => {
        const { element, direction } = known('scrollUntilVisible', value, SCROLL);
        const way = String(direction).toLowerCase() === 'up' ? 'up' : 'down';
        return here.driver.scrollTo(targetOf(element, here), way);
    },
    inputText: (value, here) => {
        known('inputText', value, []);
        return here.driver.type(textOf(value, here));
    },
    eraseText: (_value, here) => here.driver.type(''),
    pressKey: (value, here) => (KEYS[String(value).toLowerCase()] ?? unknown(`key "${String(value)}"`))(here),
    launchApp: (value, here) => here.driver.open(known('launchApp', value, LAUNCH).clearState === true),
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
const runCommands = async (commands, here) => {
    for (const command of commands) {
        const [name, value] = typeof command === 'string' ? [command, null] : (Object.entries(command)[0] ?? ['', null]);
        const run = COMMANDS[name] ?? unknown(`command "${name}"`);
        await run(value, here);
    }
};
/** Runs the commands of a flow file: its YAML document that is a list. */
export const runMaestroFlow = async (file, context) => {
    const bytes = (await context.fs.read(file)) ?? fail('config', `there is no flow ${file}`);
    const commands = parseAllDocuments(toText(bytes))
        .map((document) => document.toJS())
        .find((document) => Array.isArray(document));
    if (commands === undefined)
        fail('config', `${file} holds no Maestro commands`);
    await runCommands(commands, { ...context, folder: path.dirname(file) });
};
