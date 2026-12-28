import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { parseAllDocuments } from 'yaml';
import { fail, StoryContractError } from '../../domain/errors.mts';
import type { FixtureParams } from '../../domain/ir.mts';
import { toText } from '../../domain/text.mts';
import type { WebTarget } from '../../domain/web-screen.mts';
import type { FileSystem } from '../../ports/file-system.mts';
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

type Fields = Readonly<Record<string, unknown>>;
type Command = string | Fields;
type Here = FlowContext & { readonly folder: string };

/** How long a condition gives its text to show before it does not hold. */
const CONDITION_MS = 700;

/** A `${…}` worked out as Maestro's JavaScript does, with the fixtures' answers. */
const evaluate = (value: unknown, { output }: FlowContext): unknown => {
  if (typeof value !== 'string') return value;
  const run = (expression: string): unknown => runInNewContext(`(${expression})`, { output });
  const whole = /^\$\{([^}]*)\}$/.exec(value);
  if (whole !== null) return run(String(whole[1]));
  return value.replace(/\$\{([^}]*)\}/g, (_match, expression: string) => String(run(expression)));
};

const textOf = (value: unknown, here: FlowContext): string => String(evaluate(value, here));

const unknown = (what: string): never => fail('unsupported', `no Maestro ${what} in a browser yet`);

const fieldsOf = (value: unknown): Fields =>
  typeof value === 'object' && value !== null ? (value as Fields) : {};

/** The value's fields, all of them known. */
const known = (what: string, value: unknown, names: readonly string[]): Fields => {
  const fields = fieldsOf(value);
  for (const name of Object.keys(fields))
    if (!names.includes(name)) unknown(`${what} field "${name}"`);
  return fields;
};

/** An id is a pattern to Maestro and a plain text here: one that is more than that fails. */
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
    : { by: 'id', value: idOf(id, here) };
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

/** Whether what the selector names shows. Only the screen says no: any other failure is one. */
const shows = async (selector: unknown, here: Here): Promise<boolean> => {
  if (fieldsOf(selector).id === KEYBOARD) return here.driver.phone.keyboardOpen();
  try {
    await look(selector, here, CONDITION_MS);
    return true;
  } catch (error) {
    if (error instanceof StoryContractError && error.code === 'red') return false;
    throw error;
  }
};

const CONDITIONS: Readonly<Record<string, (value: unknown, here: Here) => Promise<boolean>>> = {
  true: async (value, here) => textOf(value, here) === 'true',
  platform: async (value) => String(value).toLowerCase() === 'android',
  visible: shows,
  notVisible: async (value, here) => {
    await here.driver.settle();
    return !(await shows(value, here));
  },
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

/** `point: 95%,50%`: a part of the element's width and height. */
const pointIn = (
  point: unknown,
  { box }: { box: { x: number; y: number; width: number; height: number } },
) => {
  const [across, down] = String(point).split(',').map(Number.parseFloat) as [number, number];
  return { x: box.x + (box.width * across) / 100, y: box.y + (box.height * down) / 100 };
};

const tapOn = async (value: unknown, here: Here): Promise<void> => {
  const { repeat = 1, delay = 0, point, optional } = fieldsOf(value);
  if (optional === true && !(await shows(value, here))) return;
  const node = await tapped(value, here);
  for (let turn = 0; turn < Number(repeat); turn += 1) {
    if (turn > 0) await here.driver.phone.pause(Number(delay));
    await (point === undefined
      ? here.driver.touch(node)
      : here.driver.phone.touch(pointIn(point, node)));
  }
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

const runFlow = async (value: unknown, here: Here): Promise<void> => {
  const { when, commands, file } =
    typeof value === 'string'
      ? ({ file: value } as Fields)
      : known('runFlow', value, ['when', 'commands', 'file']);
  if (when !== undefined && !(await holds(when as Fields, here))) return;
  if (file !== undefined) await runMaestroFlow(path.resolve(here.folder, String(file)), here);
  await runCommands((commands ?? []) as Command[], here);
};

const SWIPE = ['start', 'end', 'direction', 'duration'];
const SCROLL = ['element', 'direction', 'speed', 'timeout', 'centerElement'];
const LAUNCH = ['appId', 'clearState', 'stopApp'];

/** A swipe between two points given as parts of the screen, or in a direction. */
const swipe = async (value: unknown, { driver }: Here): Promise<void> => {
  const { start, end, direction } = known('swipe', value, SWIPE);
  if (direction !== undefined) return driver.swipe(null, String(direction).toLowerCase() as 'up');
  const screen = { box: { x: 0, y: 0, ...driver.phone.size } };
  return driver.phone.drag(pointIn(start, screen), pointIn(end, screen));
};

const COMMANDS: Readonly<Record<string, (value: unknown, here: Here) => Promise<unknown>>> = {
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
  pressKey: (value, here) =>
    (KEYS[String(value).toLowerCase()] ?? unknown(`key "${String(value)}"`))(here),
  launchApp: (value, here) =>
    here.driver.open(known('launchApp', value, LAUNCH).clearState === true),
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

const runCommands = async (commands: readonly Command[], here: Here): Promise<void> => {
  for (const command of commands) {
    const [name, value] =
      typeof command === 'string' ? [command, null] : (Object.entries(command)[0] ?? ['', null]);
    const run = COMMANDS[name] ?? unknown(`command "${name}"`);
    await run(value, here);
  }
};

/** Runs the commands of a flow file: its YAML document that is a list. */
export const runMaestroFlow = async (file: string, context: FlowContext): Promise<void> => {
  const bytes = (await context.fs.read(file)) ?? fail('config', `there is no flow ${file}`);
  const commands = parseAllDocuments(toText(bytes))
    .map((document) => document.toJS() as unknown)
    .find((document) => Array.isArray(document));
  if (commands === undefined) fail('config', `${file} holds no Maestro commands`);
  await runCommands(commands as Command[], { ...context, folder: path.dirname(file) });
};
