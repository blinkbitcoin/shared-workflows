import { type ConfigFields, configRecord, configText } from './config.mts';
import { fail } from './errors.mts';
import type { Orphan } from './review.mts';

/**
 * The `contract.jest` section: every plan is also written as a Jest test that runs on the
 * virtual phone (src/jest). The plans are the ones the Maestro flows come from, compiled for
 * one platform; the lists say what the tests need to know besides, by story.
 */
export type JestConfig = {
  /** Where `compile` writes the tests; the directory is the compiler's alone. */
  readonly stories: string;
  /** The app's module that exports `story`, made with `storiesOf` (story-contract/jest). */
  readonly story: string;
  /** The Jest configuration `run --jest` runs the tests with; null: it cannot. */
  readonly config: string | null;
  /** The app's Jest, as a command and its arguments, run where `story-contract` is. */
  readonly command: readonly string[];
  /** Files no story in Jest reads (native code, other tests), as globs from the app's root. */
  readonly ignore: readonly string[];
  /** The files of the app's texts, one language each, as globs from the app's root. */
  readonly texts: readonly string[];
  readonly lists: JestLists;
};

/** By story id, or by the text on an Android phone. */
type Texts = Readonly<Record<string, string>>;

export type JestLists = {
  /**
   * The fixture parameters that claim what only one story at a time can hold on the backend,
   * `unless` another parameter has the value given: those stories run one after another.
   */
  readonly exclusive: readonly {
    readonly fixture: string;
    readonly param: string;
    readonly unless: Texts;
  }[];
  /**
   * The requirements a release build of the app answers. A release build here is the same
   * JavaScript started with the developer flag off, so a story that needs one runs, also
   * when the setup the flows run on has none (`contract.available`).
   */
  readonly releaseBuild: readonly string[];
  /**
   * What the stories that need a physical phone hold in their hands, by story: the parameters
   * of the app's own `hardware` fixture. A story that needs one and is not here is skipped.
   */
  readonly hardware: Readonly<Record<string, Texts>>;
  readonly iphone: IphoneLists;
};

/** What an iPhone words or does its own way. */
export type IphoneLists = {
  /** What the app calls a thing on either phone ("Google Drive", "Apple iCloud"). */
  readonly words: readonly { readonly android: string; readonly iphone: string }[];
  /**
   * The stories with a text an iPhone gives a test another way than Android does, since the
   * app labels the element it is in: why, and that label for each such text.
   */
  readonly labels: Readonly<Record<string, { readonly why: string; readonly words: Texts }>>;
  /** The stories whose step back is the swipe from the edge of an iPhone, and why. */
  readonly swipesBack: Texts;
  /** The stories whose step back is a button on an iPhone: why, and what it says. */
  readonly tapsBack: Readonly<Record<string, { readonly why: string; readonly button: string }>>;
  /** The stories about what only Android has, and why. */
  readonly androidOnly: Texts;
};

const listOf = <Item,>(
  value: unknown,
  where: string,
  item: (value: unknown, where: string) => Item,
): Item[] => {
  if (value === undefined) return [];
  return Array.isArray(value)
    ? value.map((each, index) => item(each, `${where}[${index}]`))
    : fail('config', `${where} must be a list`);
};

const recordOf = <Item,>(
  value: unknown,
  where: string,
  item: (value: unknown, where: string) => Item,
): Record<string, Item> =>
  value === undefined
    ? {}
    : Object.fromEntries(
        Object.entries(configRecord(value, where)).map(([name, each]) => [
          name,
          item(each, `${where}.${name}`),
        ]),
      );

const text = (value: unknown, where: string): string =>
  typeof value === 'string' && value !== ''
    ? value
    : fail('config', `${where} must be a non-empty string`);

const texts = (value: unknown, where: string): Texts => recordOf(value, where, text);

/** An entry of a list, each of its fields a text. */
const entry =
  <Name extends string>(...names: readonly Name[]) =>
  (value: unknown, where: string): Record<Name, string> => {
    const fields = configRecord(value, where);
    return Object.fromEntries(
      names.map((name) => [name, text(fields[name], `${where}.${name}`)]),
    ) as Record<Name, string>;
  };

const claim = (value: unknown, where: string): JestLists['exclusive'][number] => ({
  ...entry('fixture', 'param')(value, where),
  unless: texts(configRecord(value, where).unless, `${where}.unless`),
});

const label = (value: unknown, where: string): IphoneLists['labels'][string] => ({
  ...entry('why')(value, where),
  words: texts(configRecord(value, where).words, `${where}.words`),
});

const iphoneLists = (value: unknown): IphoneLists => {
  const where = 'contract.jest.iphone';
  const fields: ConfigFields = value === undefined ? {} : configRecord(value, where);
  return {
    words: listOf(fields.words, `${where}.words`, entry('android', 'iphone')),
    labels: recordOf(fields.labels, `${where}.labels`, label),
    swipesBack: texts(fields.swipesBack, `${where}.swipesBack`),
    tapsBack: recordOf(fields.tapsBack, `${where}.tapsBack`, entry('why', 'button')),
    androidOnly: texts(fields.androidOnly, `${where}.androidOnly`),
  };
};

const commandOf = (value: unknown, where: string): string[] => {
  const command = value === undefined ? ['pnpm', 'exec', 'jest'] : listOf(value, where, text);
  return command.length > 0 ? command : fail('config', `${where} must name a command`);
};

export const parseJestConfig = (value: unknown): JestConfig | null => {
  if (value === undefined) return null;
  const where = 'contract.jest';
  const fields = configRecord(value, where);
  return {
    stories: configText(fields, 'stories'),
    story: configText(fields, 'story'),
    config: fields.config === undefined ? null : configText(fields, 'config'),
    command: commandOf(fields.command, `${where}.command`),
    ignore: listOf(fields.ignore, `${where}.ignore`, text),
    texts: listOf(fields.texts, `${where}.texts`, text),
    lists: {
      exclusive: listOf(fields.exclusive, `${where}.exclusive`, claim),
      releaseBuild: listOf(fields.releaseBuild, `${where}.releaseBuild`, text),
      hardware: recordOf(fields.hardware, `${where}.hardware`, texts),
      iphone: iphoneLists(fields.iphone),
    },
  };
};

/** The entries by story for a story that is gone: like any other, they never fail a compile. */
export const jestOrphans = (jest: JestConfig | null, stories: ReadonlySet<string>): Orphan[] => {
  if (jest === null) return [];
  const { hardware, iphone } = jest.lists;
  const lists: readonly (readonly [name: string, list: Readonly<Record<string, unknown>>])[] = [
    ['hardware', hardware],
    ['iphone.labels', iphone.labels],
    ['iphone.swipesBack', iphone.swipesBack],
    ['iphone.tapsBack', iphone.tapsBack],
    ['iphone.androidOnly', iphone.androidOnly],
  ];
  return lists.flatMap(([name, list]) =>
    Object.keys(list)
      .filter((story) => !stories.has(story))
      .map((story) => ({ entry: `contract.jest.${name}'s ${story}` })),
  );
};
