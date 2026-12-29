/**
 * Runs a Maestro flow file on the driver: the flows that follow a fixture on the phone
 * (`contract.fixtureFlows`), which log the app in and set its developer switches. They are
 * written once, as Maestro flows, and both the emulator and the Jest data adapter run them.
 *
 * A command this does not know fails by name, and so does a field of one: neither ever passes
 * silently.
 */
import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { parseAllDocuments } from 'yaml';
import type { Driver, Target } from './driver';
import { NotAsAsked } from './not-as-asked.ts';

type Command = string | Record<string, unknown>;
type Fields = Record<string, unknown>;

/** How long a tap the flow can do without looks for its element, as Maestro's own limit. */
const OPTIONAL_LOOKUP_MS = 7000;

/** A `${…}` of a flow, worked out as Maestro's own JavaScript does, with the fixtures' answers. */
const evaluate = (value: unknown, app: Driver): unknown => {
  if (typeof value !== 'string' || !value.includes('${')) return value;
  const run = (expression: string) =>
    new Function('output', `return (${expression});`)(app.outputs) as unknown;
  const whole = /^\$\{([\s\S]+)\}$/.exec(value);
  if (whole && !whole[1].includes('${')) return run(whole[1]);
  return value.replace(/\$\{([^}]+)\}/g, (_match, expression: string) => String(run(expression)));
};

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

/**
 * The fields a flow gives a command, each one this knows. Any other says something of the
 * command that would not happen here, so the story could pass where a phone fails.
 */
const known = (command: string, value: unknown, ...names: string[]): Fields => {
  const fields = (value ?? {}) as Fields;
  // A label is what a report calls the command, and nothing of what it does.
  for (const name of Object.keys(fields))
    if (name !== 'label' && !names.includes(name))
      throw new Error(`the Maestro field "${name}" of ${command} is not simulated`);
  return fields;
};

/** A command's fields, or the one value it may be given in their place. */
const fieldsOf = (command: string, value: unknown, [short, ...more]: string[]): Fields =>
  known(command, isFields(value) ? value : { [short]: value }, short, ...more);

/**
 * Maestro's selector: a text is a pattern the whole text or label must match; or an id, a
 * pattern as well. What else narrows one (`index`, `enabled`, `below`) is not simulated.
 */
const targetOf = (command: string, selector: unknown, app: Driver, ...more: string[]): Target => {
  if (!isFields(selector)) return { pattern: String(evaluate(selector, app)) };
  const { id, text } = known(command, selector, 'id', 'text', ...more);
  if ((id === undefined) === (text === undefined))
    throw new Error(`the Maestro selector ${JSON.stringify(selector)} is not simulated`);
  return id === undefined
    ? { pattern: String(evaluate(text, app)) }
    : { idPattern: String(evaluate(id, app)) };
};

const optionalOf = (value: unknown): unknown => isFields(value) && value.optional;

/** A step the flow can do without, when it says so: only the screen may be other than asked. */
const orWithout = async (optional: unknown, step: () => Promise<void>): Promise<void> => {
  try {
    await step();
  } catch (error) {
    if (optional !== true || !(error instanceof NotAsAsked)) throw error;
  }
};

/** A time in a flow, or undefined for the driver's own. */
const timeOf = (value: unknown, app: Driver): number | undefined =>
  value === undefined ? undefined : Number(evaluate(value, app));

/** What Maestro takes for true: any text but these (its Orchestra.kt, evaluateCondition). */
const isTrue = (value: unknown): boolean => {
  const text = String(value);
  return (
    text.trim() !== '' &&
    !['undefined', 'null'].includes(text) &&
    text.toLowerCase() !== 'false' &&
    Number(text) !== 0
  );
};

const holds = async (when: Fields | undefined, app: Driver): Promise<boolean> => {
  for (const [condition, value] of Object.entries(when ?? {})) {
    if (condition === 'true') {
      if (!isTrue(evaluate(value, app))) return false;
    } else if (condition === 'platform') {
      if (String(value).toLowerCase() !== app.platform) return false;
    } else if (condition === 'visible') {
      // The emulator's keyboard is asked for by the id of its window: there is none here.
      if (JSON.stringify(value).includes('inputmethod')) return false;
      if (!(await app.isVisible(targetOf('when', value, app)))) return false;
    } else if (condition === 'notVisible') {
      if (await app.isVisible(targetOf('when', value, app))) return false;
    } else {
      throw new Error(`the Maestro condition "${condition}" is not simulated`);
    }
  }
  return true;
};

const COMMANDS: Record<string, (value: unknown, app: Driver, folder: string) => Promise<void>> = {
  tapOn: async (value, app) => {
    const target = targetOf('tapOn', value, app, 'optional', 'repeat', 'delay', 'point');
    const { optional, repeat, delay, point } = (isFields(value) ? value : {}) as Fields;
    const looking = optional === true ? [OPTIONAL_LOOKUP_MS] : [];
    const times = Number(repeat ?? 1);
    await orWithout(optional, async () => {
      for (let turn = 0; turn < times; turn += 1) {
        if (point === undefined) await app.tap(target, ...looking);
        else await app.tapField(target, ...looking);
        if (turn + 1 < times) await app.delay(Number(delay ?? 0));
      }
    });
  },
  extendedWaitUntil: async (value, app) => {
    const name = 'extendedWaitUntil';
    const fields = known(name, value, 'visible', 'notVisible', 'timeout', 'optional');
    const { visible, notVisible, optional } = fields;
    const timeout = timeOf(fields.timeout, app);
    await orWithout(optional, async () => {
      if (visible !== undefined) await app.expectVisible(targetOf(name, visible, app), timeout);
      if (notVisible !== undefined)
        await app.expectNotVisible(targetOf(name, notVisible, app), timeout);
    });
  },
  assertVisible: async (value, app) => {
    const target = targetOf('assertVisible', value, app, 'optional');
    await orWithout(optionalOf(value), () => app.expectVisible(target));
  },
  assertNotVisible: async (value, app) => {
    const target = targetOf('assertNotVisible', value, app, 'optional');
    await orWithout(optionalOf(value), () => app.expectNotVisible(target));
  },
  scrollUntilVisible: async (value, app) => {
    const name = 'scrollUntilVisible';
    // How fast it scrolls and where on the screen it ends are of a screen that is drawn.
    const drawn = ['speed', 'centerElement', 'visibilityPercentage'];
    const fields = known(name, value, 'element', 'direction', 'timeout', 'optional', ...drawn);
    const target = targetOf(name, fields.element, app);
    const direction = String(fields.direction ?? 'DOWN').toLowerCase() as 'up' | 'down';
    await orWithout(fields.optional, () =>
      app.scroll(target, direction, timeOf(fields.timeout, app)),
    );
  },
  inputText: async (value, app) =>
    app.typeFocused(String(evaluate(fieldsOf('inputText', value, ['text']).text, app))),
  eraseText: async (value, app) => {
    fieldsOf('eraseText', value, ['charactersToErase']);
    await app.erase();
  },
  pressKey: async (value, app) => {
    const { key: named } = fieldsOf('pressKey', value, ['key']);
    const key = String(named).toLowerCase();
    if (key === 'enter') await app.submit();
    else if (key === 'back') await app.back();
    else if (key === 'home') await app.background();
    else throw new Error(`the Maestro key "${String(named)}" is not simulated`);
  },
  launchApp: async (value, app) => {
    // The phone has the one app, whatever its id.
    const fields = fieldsOf('launchApp', value, ['appId', 'clearState', 'stopApp']);
    const { clearState, stopApp } = fields;
    await app.launch({ clearState: clearState === true, stopApp: stopApp as boolean | undefined });
  },
  stopApp: async (value, app) => {
    fieldsOf('stopApp', value, ['appId']);
    await app.stop();
  },
  openLink: async (value, app) =>
    app.openLink(String(evaluate(fieldsOf('openLink', value, ['link']).link, app))),
  back: async (value, app) => {
    known('back', value);
    await app.back();
  },
  hideKeyboard: async (value, app) => {
    known('hideKeyboard', value);
    await app.hideKeyboard();
  },
  waitForAnimationToEnd: async (value, app) => {
    known('waitForAnimationToEnd', value, 'timeout');
    await app.settleScreen();
  },
  setLocation: async (value, app) => {
    const { latitude, longitude } = known('setLocation', value, 'latitude', 'longitude');
    app.setLocation(Number(latitude), Number(longitude));
  },
  // The fixture script, the one script a flow runs: it asks the fixture service.
  runScript: async (value, app) => {
    const { file, env } = fieldsOf('runScript', value, ['file', 'env']) as {
      file: string;
      env?: Record<string, string>;
    };
    if (basename(file) !== 'run-fixture.js' || !env?.FIXTURE)
      throw new Error(`the Maestro script ${file} is not simulated`);
    await app.fixture(env.FIXTURE, JSON.parse(String(evaluate(env.FIXTURE_PARAMS ?? '{}', app))));
  },
  runFlow: async (value, app, folder) => {
    const { when, commands, file } = fieldsOf('runFlow', value, ['file', 'when', 'commands']) as {
      when?: Fields;
      commands?: Command[];
      file?: string;
    };
    if (!(await holds(when, app))) return;
    if (file) await runFlowFile(app, resolve(folder, file));
    if (commands) await runCommands(app, commands, folder);
  },
};

const runCommands = async (app: Driver, commands: Command[], folder: string): Promise<void> => {
  for (const command of commands) {
    const [name, value] =
      typeof command === 'string' ? [command, undefined] : Object.entries(command)[0];
    const run = COMMANDS[name];
    if (!run) throw new Error(`the Maestro command "${name}" is not simulated`);
    await run(value, app, folder);
  }
};

/** Runs the commands of a flow file: its last YAML document, after the one naming the app. */
export const runFlowFile = async (app: Driver, file: string): Promise<void> => {
  const documents = parseAllDocuments(readFileSync(file, 'utf8')).map(
    (document) => document.toJS() as unknown,
  );
  const commands = documents.findLast((document) => Array.isArray(document)) as
    | Command[]
    | undefined;
  if (!commands) throw new Error(`${file} holds no Maestro commands`);
  await runCommands(app, commands, dirname(file));
};
