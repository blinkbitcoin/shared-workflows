import path from 'node:path';
import { StoryContractError } from '../../domain/errors.mts';
import type { Action, ActionKind, ExecutionPlan, FixtureParams } from '../../domain/ir.mts';
import type { FlowVerdict } from '../../domain/run.mts';
import { toBytes, toText } from '../../domain/text.mts';
import type { ExclusiveFixture } from '../../domain/web-config.mts';
import { screenTexts } from '../../domain/web-screen.mts';
import type { FileSystem } from '../../ports/file-system.mts';
import type { FlowFile, FlowRunner } from '../../ports/flow-runner.mts';
import type { SelectorStrategy } from '../../ports/selector-strategy.mts';
import type { WebPhone } from '../../ports/web-phone.mts';
import { runMaestroFlow } from './maestro-flow.mts';
import { webActions } from './web-actions.mts';
import { WebDriver } from './web-driver.mts';

/*
 * Plays plans in a browser, several at once, each on a phone of its own. A red flow leaves
 * what a person needs to see why: the picture, the texts on screen and the page's log.
 */

/** A browser that hands out phones. */
export type PhoneShop = {
  phone(): WebPhone;
  close(): Promise<void>;
};

export type WebRunnerOptions = {
  readonly fs: FileSystem;
  readonly selectors: SelectorStrategy;
  readonly shop: () => Promise<PhoneShop>;
  /** Asks the fixture service for a fixture; answers what it answered. */
  readonly ask: (name: string, params: FixtureParams) => Promise<unknown>;
  /** The Maestro flow each fixture is followed by, by fixture name (`contract.fixtureFlows`). */
  readonly fixtureFlows: Readonly<Record<string, string>>;
  readonly workers: number;
  /** Flows with one of these fixtures are played one at a time, after the rest. */
  readonly exclusive: readonly ExclusiveFixture[];
  /** Where a red flow's picture, texts and log are kept, under its name. */
  readonly artifacts: string;
  /** Where a picture of every screen a story checks is kept, under its name; null: nowhere. */
  readonly shots: string | null;
  /** Where the runner puts each address a page was kept from. */
  readonly refused: Set<string>;
};

const CHECKS: ReadonlySet<ActionKind> = new Set([
  'expectVisible',
  'expectNotVisible',
  'expectBelow',
  'expectEnabled',
  'expectSwitch',
]);

const INFRASTRUCTURE =
  /has been closed|crashed|ERR_CONNECTION|ECONNREFUSED|fetch failed|the app’s page answered/;

/**
 * Whether the browser or the page's server failed, not the story. What this package says itself
 * never counts: it quotes the screen, which may read "crashed", and would be played again.
 */
const isInfrastructure = (error: Error): boolean =>
  !(error instanceof StoryContractError) && INFRASTRUCTURE.test(error.message);

/** Whether the story moves on from the screen it has just checked. */
const checkedLast = (actions: readonly Action[], index: number): boolean =>
  CHECKS.has((actions[index] as Action).kind) && !CHECKS.has(actions[index + 1]?.kind ?? 'launch');

const describeAction = ({ kind, ...fields }: Action): string => `${kind} ${JSON.stringify(fields)}`;

type Playing = { readonly name: string; readonly plan: ExecutionPlan; readonly driver: WebDriver };

const fixtureOf = (options: WebRunnerOptions, driver: WebDriver) => {
  const output: Record<string, unknown> = {};
  const ask = async (name: string, params: FixtureParams): Promise<void> => {
    output[name] = await options.ask(name, params);
  };
  return async (name: string, params: FixtureParams): Promise<void> => {
    await ask(name, params);
    const flow = options.fixtureFlows[name];
    if (flow !== undefined) await runMaestroFlow(flow, { driver, fs: options.fs, output, ask });
  };
};

const keepShot = async (options: WebRunnerOptions, { name, driver }: Playing, index: number) => {
  await driver.settle();
  const file = `${options.shots}/${name}/${String(index).padStart(2, '0')}.png`;
  await options.fs.write(file, await driver.phone.picture());
};

const play = async (options: WebRunnerOptions, playing: Playing): Promise<void> => {
  const { plan, driver } = playing;
  const fixture = fixtureOf(options, driver);
  const run = webActions({ driver, selectors: options.selectors, fixture });
  for (const [index, action] of plan.actions.entries()) {
    try {
      await run(action);
      if (options.shots !== null && checkedLast(plan.actions, index))
        await keepShot(options, playing, index + 1);
    } catch (error) {
      const step = `step ${index + 1} of ${plan.actions.length}, ${describeAction(action)}`;
      throw new Error(`${(error as Error).message} (${step})`, { cause: error });
    }
  }
};

/** Keeps what is left on the phone; a page too broken to read keeps its log alone. */
const keepArtifacts = async (options: WebRunnerOptions, { name, driver }: Playing) => {
  const to = `${options.artifacts}/${name}`;
  const { phone } = driver;
  await options.fs.write(`${to}/console.log`, toBytes(`${phone.log().join('\n')}\n`));
  try {
    const texts = screenTexts(await phone.screen()).join('\n');
    await options.fs.write(`${to}/screen.txt`, toBytes(`${texts}\n`));
    await options.fs.write(`${to}/screen.png`, await phone.picture());
  } catch {
    // The page is gone: its log is all there is.
  }
  return to;
};

const verdictOf = async (options: WebRunnerOptions, playing: Playing): Promise<FlowVerdict> => {
  const { driver } = playing;
  const red = await play(options, playing).then(
    () => null,
    (error: Error) => error,
  );
  const artifacts = red === null ? undefined : await keepArtifacts(options, playing);
  for (const address of driver.phone.refused()) options.refused.add(address);
  await driver.phone.close();
  const verdict = {
    passed: red === null,
    message: red === null ? '' : red.message,
    infrastructure: red !== null && isInfrastructure(red.cause as Error),
    warnings: driver.warnings(),
  };
  return artifacts === undefined ? verdict : { ...verdict, artifacts };
};

/** Whether the action asks for something only one flow can hold at a time. */
const takesTheOne =
  (exclusive: readonly ExclusiveFixture[]) =>
  (action: Action): boolean =>
    action.kind === 'runFixture' &&
    exclusive.some(
      ({ fixture, param, unless }) =>
        action.name === fixture &&
        param in action.params &&
        !Object.entries(unless).some(([name, value]) => action.params[name] === value),
    );

const planOf = async ({ fs }: WebRunnerOptions, { file }: FlowFile): Promise<ExecutionPlan> =>
  JSON.parse(toText((await fs.read(path.resolve(file))) as Uint8Array)) as ExecutionPlan;

type Waiting = { readonly name: string; readonly plan: ExecutionPlan };

/** Plays the flows, so many at once; each takes the next one waiting when it is done. */
const playAll = async (waiting: Waiting[], workers: number, one: (flow: Waiting) => unknown) => {
  const work = async (): Promise<void> => {
    for (let flow = waiting.shift(); flow !== undefined; flow = waiting.shift()) await one(flow);
  };
  await Promise.all(Array.from({ length: workers }, work));
};

export const webFlowRunner = (options: WebRunnerOptions): FlowRunner => ({
  run: async (flows) => {
    const waiting = await Promise.all(
      flows.map(async (flow) => ({ name: flow.name, plan: await planOf(options, flow) })),
    );
    const alone = ({ plan }: Waiting) => plan.actions.some(takesTheOne(options.exclusive));
    const shop = await options.shop();
    const verdicts = new Map<string, FlowVerdict>();
    const one = async ({ name, plan }: Waiting) => {
      const driver = new WebDriver(shop.phone());
      verdicts.set(name, await verdictOf(options, { name, plan, driver }));
    };
    try {
      await playAll(
        waiting.filter((flow) => !alone(flow)),
        options.workers,
        one,
      );
      await playAll(waiting.filter(alone), 1, one);
      return verdicts;
    } finally {
      await shop.close();
    }
  },
});
