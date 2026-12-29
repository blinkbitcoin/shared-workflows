import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { fail, StoryContractError } from '../../domain/errors.mts';
import type { FixtureParams } from '../../domain/ir.mts';
import { toText } from '../../domain/text.mts';
import type { WebTarget } from '../../domain/web-screen.mts';
import type { FileSystem } from '../../ports/file-system.mts';
import {
  commandOf,
  type Fields,
  fieldsOf,
  known,
  numberOf,
  pointIn,
  readFlow,
  unknown,
} from './maestro-file.mts';
import type { WebDriver } from './web-driver.mts';

/*
 * The flow that follows a fixture (`contract.fixtureFlows`: logging the app in, setting a
 * developer switch), run in a browser from the very Maestro file a phone runs, so it is
 * written once. A command, condition, selector or field this does not know fails by name: one
 * that was passed over would let a check pass that says more than was looked at.
 */

export type FlowContext = {
  readonly driver: WebDriver;
  readonly fs: FileSystem;
  /** What each fixture answered: `output.<fixture>` in a flow. */
  readonly output: Readonly<Record<string, unknown>>;
  /** Asks the fixture service, as the fixture script does; the flow runs its own file after. */
  readonly ask: (name: string, params: FixtureParams) => Promise<void>;
};

type Here = FlowContext & { readonly folder: string };

/** A `${…}` worked out as Maestro's JavaScript does, with the fixtures' answers. */
const evaluate = (value: unknown, { output }: FlowContext): unknown => {
  if (typeof value !== 'string') return value;
  const run = (expression: string): unknown => runInNewContext(`(${expression})`, { output });
  const whole = /^\$\{([^}]*)\}$/.exec(value);
  if (whole !== null) return run(String(whole[1]));
  return value.replace(/\$\{([^}]*)\}/g, (_match, expression: string) => String(run(expression)));
};

const textOf = (value: unknown, here: FlowContext): string => String(evaluate(value, here));

/** An id is a pattern to Maestro, in any case, and a plain text here: one that is more fails. */
const idOf = (value: unknown, here: FlowContext): string => {
  const id = textOf(value, here);
  return /[\\^$*+?()[\]{}|]/.test(id) ? unknown(`id pattern "${id}"`) : id;
};

const BELOW = ['below'];
const TAP = [...BELOW, 'repeat', 'delay', 'point', 'optional'];

/**
 * Maestro's selector: a text is a pattern the whole text or label must match; or an id. `also`
 * names the fields beside them that the caller looks after.
 */
const targetOf = (
  selector: unknown,
  here: FlowContext,
  also: readonly string[] = [],
): WebTarget => {
  if (typeof selector === 'string') return { by: 'pattern', value: textOf(selector, here) };
  const { id, text } = known('selector', selector, ['id', 'text', ...also]);
  if ((id === undefined) === (text === undefined))
    return unknown(`selector ${JSON.stringify(selector)}`);
  return id === undefined
    ? { by: 'pattern', value: textOf(text, here) }
    : { by: 'flowId', value: idOf(id, here) };
};

/** Waits for what the selector names to show, under its `below` when it has one. */
const look = (selector: unknown, here: Here, ms?: number) => {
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
const shows = async (selector: unknown, here: Here): Promise<boolean> => {
  if (fieldsOf(selector).id === KEYBOARD) return here.driver.keyboard(true);
  const ms = await here.driver.optionalMs(targetOf(selector, here, TAP));
  try {
    await look(selector, here, ms);
    return true;
  } catch (error) {
    if (error instanceof StoryContractError && error.code === 'red') return false;
    throw error;
  }
};

/** Whether what the selector names is gone, or goes in that time. */
const hides = async (selector: unknown, here: Here): Promise<boolean> => {
  if (fieldsOf(selector).id === KEYBOARD) return here.driver.keyboard(false);
  const { below } = fieldsOf(selector);
  const anchor = below === undefined ? null : targetOf(below, here);
  return here.driver.leaves(targetOf(selector, here, BELOW), anchor);
};

/** What a `true:` condition takes for false, as Maestro does; anything else holds. */
const isFalse = (value: string): boolean =>
  ['', 'false', 'undefined', 'null'].includes(value.trim().toLowerCase()) || Number(value) === 0;

const CONDITIONS: Readonly<Record<string, (value: unknown, here: Here) => Promise<boolean>>> = {
  true: async (value, here) => !isFalse(textOf(value, here)),
  platform: async (value) => String(value).toLowerCase() === 'android',
  visible: shows,
  notVisible: hides,
};

const holds = async (when: Fields, here: Here): Promise<boolean> => {
  for (const [name, value] of Object.entries(when)) {
    const condition = CONDITIONS[name] ?? unknown(`condition "${name}"`);
    if (!(await condition(value, here))) return false;
  }
  return true;
};

/** The element a tap touches: the target, under its `below` when it has one. */
const tapped = (value: unknown, here: Here) =>
  fieldsOf(value).below === undefined
    ? here.driver.steady(targetOf(value, here, TAP))
    : look(value, here);

/** What a command answers that did nothing to the app, as its condition did not hold. */
const PASSED_OVER = Symbol('passed over');

const tapOn = async (value: unknown, here: Here): Promise<unknown> => {
  const { repeat = 1, delay = 0, point, optional } = fieldsOf(value);
  if (optional === true && !(await shows(value, here))) return PASSED_OVER;
  const node = await tapped(value, here);
  for (let turn = 0; turn < Number(repeat); turn += 1) {
    if (turn > 0) await here.driver.phone.pause(Number(delay));
    await (point === undefined
      ? here.driver.touch(node)
      : here.driver.phone.touch(pointIn(point, node.box)));
  }
  return undefined;
};

const KEYS: Readonly<Record<string, (here: Here) => Promise<void>>> = {
  enter: ({ driver }) => driver.phone.enter(),
  back: ({ driver }) => driver.phone.tell('back'),
  home: ({ driver }) => driver.phone.tell('background'),
};

const runScript = async (value: unknown, here: Here): Promise<void> => {
  const { file, env } = known('runScript', value, ['file', 'env']) as {
    file: unknown;
    env?: Fields;
  };
  if (path.basename(String(file)) !== 'run-fixture.js' || env?.FIXTURE === undefined)
    return unknown(`script ${String(file)}`);
  const params = JSON.parse(textOf(env.FIXTURE_PARAMS ?? '{}', here)) as FixtureParams;
  return here.ask(textOf(env.FIXTURE, here), params);
};

const runFlow = async (value: unknown, here: Here): Promise<unknown> => {
  const { when, commands, file } =
    typeof value === 'string'
      ? ({ file: value } as Fields)
      : known('runFlow', value, ['when', 'commands', 'file']);
  if ((file === undefined) !== Array.isArray(commands))
    return fail('config', 'runFlow needs a file or a list of commands, and not both');
  if (when !== undefined && !(await holds(fieldsOf(when), here))) return PASSED_OVER;
  return file === undefined
    ? runCommands(commands as unknown[], here)
    : runFile(path.resolve(here.folder, String(file)), here);
};

/** A direction the command knows, in Maestro's capitals or not. */
const wayOf = <Way extends string>(what: string, value: unknown, ways: readonly Way[]): Way =>
  ways.find((way) => way === String(value).toLowerCase()) ??
  unknown(`${what} direction "${String(value)}"`);

/** How many characters `eraseText` is told to erase; undefined for all there are. */
const erased = (value: unknown): number | undefined =>
  typeof value === 'object' && value !== null
    ? numberOf('eraseText', known('eraseText', value, ['charactersToErase']).charactersToErase)
    : numberOf('eraseText', value);

const SWIPE = ['start', 'end', 'direction', 'duration'];
const SCROLL = ['element', 'direction', 'speed', 'timeout', 'centerElement'];
const LAUNCH = ['appId', 'clearState', 'stopApp'];

/** A swipe between two points given as parts of the screen, or in a direction. */
const swipe = async (value: unknown, { driver }: Here): Promise<void> => {
  const { start, end, direction } = known('swipe', value, SWIPE);
  if (direction !== undefined)
    return driver.swipe(null, wayOf('swipe', direction, ['up', 'down', 'left', 'right']));
  const screen = { x: 0, y: 0, ...driver.phone.size };
  return driver.phone.drag(pointIn(start, screen), pointIn(end, screen));
};

const COMMANDS: Readonly<Record<string, (value: unknown, here: Here) => Promise<unknown>>> = {
  tapOn,
  extendedWaitUntil: (value, here) => {
    const { visible, timeout } = known('extendedWaitUntil', value, ['visible', 'timeout']);
    return here.driver.show(
      targetOf(visible, here),
      numberOf('extendedWaitUntil timeout', evaluate(timeout, here)),
    );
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
  pressKey: (value, here) =>
    (KEYS[String(value).toLowerCase()] ?? unknown(`key "${String(value)}"`))(here),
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
const LOOKS: ReadonlySet<string> = new Set([
  'assertVisible',
  'assertNotVisible',
  'extendedWaitUntil',
]);

const runCommands = async (commands: readonly unknown[], here: Here): Promise<void> => {
  for (const command of commands) {
    const [name, value] = commandOf(command);
    const run = COMMANDS[name] ?? unknown(`command "${name}"`);
    const answer = await run(value, here);
    if (answer !== PASSED_OVER && !LOOKS.has(name)) here.driver.acted();
  }
};

const runFile = async (file: string, context: FlowContext): Promise<void> => {
  const bytes = (await context.fs.read(file)) ?? fail('config', `there is no flow ${file}`);
  await runCommands(readFlow(file, toText(bytes)), { ...context, folder: path.dirname(file) });
};

/** Runs the commands of a flow file. */
export const runMaestroFlow = async (file: string, context: FlowContext): Promise<void> => {
  context.driver.acted();
  await runFile(file, context);
};
