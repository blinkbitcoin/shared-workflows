import type { Action, ActionKind, FixtureParams, Selector } from '../../domain/ir.mts';
import type { WebTarget } from '../../domain/web-screen.mts';
import type { SelectorStrategy } from '../../ports/selector-strategy.mts';
import type { WebDriver } from './web-driver.mts';

/* A plan's actions, each as what it does with the driver. */

export type WebActionsDeps = {
  readonly driver: WebDriver;
  readonly selectors: SelectorStrategy;
  /** Runs a fixture and the flow that follows it. */
  readonly fixture: (name: string, params: FixtureParams) => Promise<void>;
};

type Context = WebActionsDeps & { readonly to: (selector: Selector) => WebTarget };

type Actions = {
  readonly [Kind in ActionKind]: (
    action: Extract<Action, { kind: Kind }>,
    context: Context,
  ) => Promise<unknown>;
};

const ACTIONS: Actions = {
  launch: ({ clearState, stopApp }, { driver }) =>
    stopApp === false && !clearState ? driver.phone.tell('foreground') : driver.open(clearState),
  tap: ({ target }, { driver, to }) => driver.tap(to(target)),
  type: async ({ text, target }, { driver, to }) => {
    if (target !== null) await driver.tap(to(target));
    await driver.type(text);
  },
  expectVisible: ({ target }, { driver, to }) => driver.show(to(target)),
  expectNotVisible: ({ target }, { driver, to }) => driver.absent(to(target)),
  expectBelow: ({ target, anchor }, { driver, to }) => driver.below(to(target), to(anchor)),
  expectEnabled: ({ target, enabled }, { driver, to }) => driver.expectEnabled(to(target), enabled),
  scroll: ({ until, direction }, { driver, to }) =>
    until === null ? driver.scroll() : driver.scrollTo(to(until), direction),
  swipe: ({ from, direction }, { driver, to }) =>
    driver.swipe(from === null ? null : to(from), direction),
  // Taps only a switch in the other state, so setting one already set changes nothing.
  setSwitch: async ({ target, on, after = [] }, context) => {
    const { driver, to } = context;
    await driver.settle();
    await driver.expectSwitch(to(target), null);
    const other = await driver.switchNow(to(target), !on);
    if (other !== null) {
      await driver.touch(other);
      for (const action of after) await runAction(action, context);
    }
    await driver.expectSwitch(to(target), on);
  },
  expectSwitch: ({ target, on }, { driver, to }) => driver.expectSwitch(to(target), on),
  setNetwork: ({ online }, { driver }) => driver.phone.setOnline(online),
  back: async (_action, { driver }) => {
    await driver.settle();
    await driver.phone.tell('back');
  },
  openLink: ({ url }, { driver }) => driver.phone.tell('openLink', url),
  background: (_action, { driver }) => driver.phone.tell('background'),
  hideKeyboard: (_action, { driver }) => driver.phone.hideKeyboard(),
  wait: ({ ms }, { driver }) => driver.phone.pause(ms),
  runFixture: ({ name, params }, { fixture }) => fixture(name, params),
  setDevSwitch: ({ name, on }, { fixture }) => fixture('dev-switch', { name, on: String(on) }),
};

const runAction = async (action: Action, context: Context): Promise<void> => {
  await (ACTIONS[action.kind] as (action: Action, context: Context) => Promise<unknown>)(
    action,
    context,
  );
};

export const webActions = (deps: WebActionsDeps): ((action: Action) => Promise<void>) => {
  const context: Context = { ...deps, to: (selector) => deps.selectors.target(selector) };
  return (action) => runAction(action, context);
};
