import type { FixtureParams } from './ir.mts';
import type { Rule } from './network-rules.mts';

/*
 * The `network-fault` fixture: something a story breaks between the app and the backend, with
 * no code in the app. The faults and their rules are the app's own, by name; where they take
 * effect is the story proxy for an app on an emulator, and the virtual phone's own network in
 * a Jest story.
 */

/** Where the faults of a story take effect. */
export type Network = {
  /** The faults that are on, in the order they came on. */
  on(): readonly string[];
  /** Resolves once the app's requests are at rest (network-rules.mts, QUIET_MS). */
  quiet(): Promise<void>;
  /** Puts these faults, and no others, in effect. */
  turn(names: readonly string[], rules: readonly Rule[]): void;
};

/** The story proxy as that place. */
export const proxyNetwork = (proxy: {
  rules(next: readonly Rule[]): void;
  quiet(): Promise<void>;
}): Network => {
  let names: readonly string[] = [];
  return {
    on: () => names,
    quiet: () => proxy.quiet(),
    turn: (next, rules) => {
      names = next;
      proxy.rules(rules);
    },
  };
};

export type NetworkFaults = {
  /**
   * The network as a flow starts with it: whole, whatever the flow before left on, but for
   * the faults it asks for (comma-separated), which are then on before its login. That is the
   * only way to a fault the app must never have seen the other side of: what a request brought
   * once, the app keeps and shows.
   */
  readonly fromStart: (network: Network | null, asked: string | undefined) => void;
  /** The fixture: turns the fault `name` on or off (`on`: true or false). */
  readonly fixture: (
    network: Network | null,
  ) => (params: FixtureParams) => Promise<{ readonly on: string }>;
};

const NO_NETWORK = 'network-fault: no story proxy is running between the app and the backend';

/** `on` as a flow gives it: a fixture's parameters are text. */
const switched = (on: string | undefined): boolean => {
  if (on !== 'true' && on !== 'false')
    throw new Error(`network-fault: on must be true or false, not "${String(on)}"`);
  return on === 'true';
};

/** The faults that are on once this one is turned on, last of them, or off. */
const withFault = (names: readonly string[], name: string, on: boolean): string[] => {
  const others = names.filter((other) => other !== name);
  return on ? [...others, name] : others;
};

/** The faults an app's stories may turn on, each a rule for its requests. */
export const networkFaults = (faults: Readonly<Record<string, Rule>>): NetworkFaults => {
  const byName = new Map(Object.entries(faults));
  const ruleOf = (name: string | undefined): Rule => {
    const rule = byName.get(String(name));
    if (rule === undefined)
      throw new Error(
        `network-fault: no fault "${String(name)}" (${[...byName.keys()].join(', ')})`,
      );
    return rule;
  };
  return {
    fromStart: (network, asked) => {
      const names = asked ? asked.split(',') : [];
      const rules = names.map(ruleOf);
      if (network) network.turn(names, rules);
      else if (names.length > 0) throw new Error(NO_NETWORK);
    },
    fixture: (network) => async (params) => {
      const name = String(params.name);
      ruleOf(params.name);
      const on = switched(params.on);
      if (!network) throw new Error(NO_NETWORK);
      // Under an app that has loaded what it shows, not among the requests it is still making.
      if (on) await network.quiet();
      const names = withFault(network.on(), name, on);
      network.turn(names, names.map(ruleOf));
      return { on: names.join(',') };
    },
  };
};
