import { fail } from '../domain/errors.mts';
import type { Action, ActionKind, ExecutionPlan, Selector } from '../domain/ir.mts';
import { selectorPattern } from '../domain/ir.mts';
import type { IphoneLists } from '../domain/jest-config.mts';

/*
 * A plan's actions as the steps of a Jest test: a call of the virtual phone's driver for each
 * (src/jest/driver). The plans are compiled for Android, so where an iPhone words or does a
 * thing its own way the test says both.
 */

/** How the steps of one story are written: what an iPhone has its own way, and the indent. */
type Style = {
  readonly words: IphoneLists['words'];
  readonly swipes: string | undefined;
  /** The button that is the story's way back on an iPhone, and why. */
  readonly taps: IphoneLists['tapsBack'][string] | undefined;
  readonly indent: string;
  /** Whether the action comes right after a launch, when the app may still be loading. */
  readonly afterLaunch: boolean;
};

type Writers = {
  readonly [Kind in ActionKind]: (action: Extract<Action, { kind: Kind }>, style: Style) => string;
};

const json = JSON.stringify;
const PLAIN: readonly string[] = ['text', 'dynamicText', 'a11yLabel'];

/** The object the driver takes for an element found by its text or label. */
const plain = (value: string, iphone: string | undefined): string =>
  `{ text: ${json(value)}${iphone === undefined ? '' : `, iphone: ${json(iphone)}`} }`;

const target = (selector: Selector, words: Style['words']): string => {
  // An element's id (React Native's testID), for what no text or label tells apart.
  if (selector.kind === 'testId') return `{ id: ${json(selector.value)} }`;
  if (PLAIN.includes(selector.kind))
    return plain(selector.value, words.find(({ android }) => android === selector.value)?.iphone);
  const pattern =
    selectorPattern(selector) ??
    fail('unsupported', `an element cannot be found by its ${selector.kind} ("${selector.value}")`);
  return `{ pattern: ${json(pattern)} }`;
};

const orNull = (selector: Selector | null, style: Style): string =>
  selector === null ? 'null' : target(selector, style.words);

const back = ({ taps, swipes, indent }: Style): string => {
  if (taps !== undefined)
    return `// On an iPhone: ${taps.why}.\n${indent}await app.back({ iphone: { tap: ${json(taps.button)} } });`;
  return swipes === undefined
    ? 'await app.back();'
    : `// On an iPhone: ${swipes}.\n${indent}await app.back({ iphone: "swipe" });`;
};

const WRITERS: Writers = {
  launch: ({ kind, ...how }) => `await app.${kind}(${json(how)});`,
  runFixture: ({ name, params }) => `await app.runFixture(${json(name)}, ${json(params)});`,
  setDevSwitch: ({ name, on }) => `await app.setDevSwitch(${json(name)}, ${on});`,
  tap: (action, style) => `await app.tap(${target(action.target, style.words)});`,
  expectNotVisible: (action, style) =>
    `await app.expectNotVisible(${target(action.target, style.words)});`,
  // Right after a start the app may still be loading, as the Maestro output allows for.
  expectVisible: (action, style) =>
    `await app.expectVisible(${target(action.target, style.words)}${style.afterLaunch ? ', START_MS' : ''});`,
  expectBelow: (action, { words }) =>
    `await app.expectBelow(${target(action.target, words)}, ${target(action.anchor, words)});`,
  expectEnabled: (action, { words }) =>
    `await app.expectEnabled(${target(action.target, words)}, ${action.enabled});`,
  expectSwitch: (action, { words }) =>
    `await app.expectSwitch(${target(action.target, words)}, ${action.on});`,
  type: (action, style) => `await app.type(${json(action.text)}, ${orNull(action.target, style)});`,
  scroll: ({ until, direction }, style) =>
    `await app.scroll(${orNull(until, style)}${direction ? `, ${json(direction)}` : ''});`,
  swipe: ({ from, direction }, style) =>
    `await app.swipe(${orNull(from, style)}, ${json(direction)});`,
  wait: ({ ms }) => `await app.wait(${ms});`,
  openLink: ({ url }) => `await app.openLink(${json(url)});`,
  setNetwork: ({ online }) => `await app.setNetwork(${json({ online })});`,
  back: (_action, style) => back(style),
  background: () => 'await app.background();',
  hideKeyboard: () => 'await app.hideKeyboard();',
  setSwitch: ({ target: which, on, after = [] }, style) =>
    `await app.setSwitch(${target(which, style.words)}, ${on}, async () => {\n${steps(after, { ...style, indent: `${style.indent}  ` })}\n${style.indent}});`,
};

const steps = (actions: readonly Action[], style: Style): string =>
  actions
    .map((action, index) => {
      const write = WRITERS[action.kind] as (action: Action, style: Style) => string;
      const afterLaunch = actions[index - 1]?.kind === 'launch';
      return `${style.indent}${write(action, { ...style, afterLaunch })}`;
    })
    .join('\n');

/** The plan's steps, as the lines inside its test's function. */
export const jestSteps = (
  { storyId, scenario, actions }: Pick<ExecutionPlan, 'storyId' | 'scenario' | 'actions'>,
  iphone: IphoneLists,
): string => {
  const labels = iphone.labels[storyId];
  const own = Object.entries(labels?.words ?? {}).map(([android, there]) => ({
    android,
    iphone: there,
  }));
  const written = steps(actions, {
    words: [...own, ...iphone.words],
    swipes: iphone.swipesBack[storyId],
    taps: iphone.tapsBack[storyId],
    indent: '  ',
    afterLaunch: false,
  });
  const unused = own.find((word) => !written.includes(plain(word.android, word.iphone)));
  if (unused !== undefined)
    fail(
      'config',
      `contract.jest.iphone.labels: "${unused.android}" is not a text of ${storyId}, scenario "${scenario}"`,
    );
  return labels === undefined ? written : `  // On an iPhone: ${labels.why}.\n${written}`;
};
