import { type ConfigFields, configRecord, configText } from './config.mts';
import { fail } from './errors.mts';

/*
 * The `contract.web` section: how `run --web` plays the stories in a browser, on a web build
 * of the app the consumer serves (docs/web.md). A story listed in `notDrawn` needs something
 * no browser draws or does, so it is left out with its reason and never counts as green.
 */

export type WebConfig = {
  /** Where the consumer serves the app's web build; the one host the page may reach. */
  readonly url: string;
  readonly screen: {
    readonly width: number;
    readonly height: number;
    /** Device pixels to a point. */
    readonly scale: number;
    /** The room the status bar and the gesture bar take. */
    readonly safeArea: { readonly top: number; readonly bottom: number };
  };
  /** The browser as Playwright names it: `chrome`, `msedge`, or `chromium` for its own. */
  readonly browser: string;
  /** How many stories play at once. */
  readonly workers: number;
  /**
   * Fixtures that take something there is one of (a username) from whoever has it: flows with
   * one of these are played one at a time, after the rest.
   */
  readonly exclusive: readonly ExclusiveFixture[];
  /** Stories, or variants, a browser cannot show, each with why. */
  readonly notDrawn: Readonly<Record<string, string>>;
};

/** A fixture with the parameter given, and none of the `unless` values. */
export type ExclusiveFixture = {
  readonly fixture: string;
  readonly param: string;
  readonly unless: Readonly<Record<string, string>>;
};

const DEFAULTS = { width: 390, height: 844, scale: 2, workers: 4, browser: 'chrome' } as const;

type Count = { readonly fields: ConfigFields; readonly label: string };

const count = ({ fields, label }: Count, key: string, fallback: number): number => {
  const value = fields[key] ?? fallback;
  return typeof value === 'number' && value >= 0
    ? value
    : fail('config', `${label}.${key} must be a number, not ${JSON.stringify(value)}`);
};

const whole = (at: Count, key: string, fallback: number): number => {
  const value = count(at, key, fallback);
  return Number.isInteger(value)
    ? value
    : fail('config', `${at.label}.${key} must be a whole number, not ${value}`);
};

const section = (value: unknown, label: string): Count => ({
  fields: configRecord(value ?? {}, label),
  label,
});

const texts = (value: unknown, label: string): Record<string, string> => {
  const fields = configRecord(value ?? {}, label);
  return Object.fromEntries(Object.keys(fields).map((name) => [name, configText(fields, name)]));
};

const exclusiveFixtures = (value: unknown): ExclusiveFixture[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return fail('config', 'contract.web.exclusive must be a list');
  return value.map((item, at) => {
    const label = `contract.web.exclusive[${at}]`;
    const fields = configRecord(item, label);
    return {
      fixture: configText(fields, 'fixture'),
      param: configText(fields, 'param'),
      unless: texts(fields.unless, `${label}.unless`),
    };
  });
};

/** The section, or null when the consumer has none and so has no web build to run on. */
export const parseWebConfig = (raw: unknown): WebConfig | null => {
  if (raw === undefined || raw === null) return null;
  const fields = configRecord(raw, 'contract.web');
  const screen = section(fields.screen, 'contract.web.screen');
  const safeArea = section(screen.fields.safeArea, 'contract.web.screen.safeArea');
  return {
    url: configText(fields, 'url'),
    screen: {
      width: count(screen, 'width', DEFAULTS.width),
      height: count(screen, 'height', DEFAULTS.height),
      scale: count(screen, 'scale', DEFAULTS.scale),
      safeArea: { top: count(safeArea, 'top', 0), bottom: count(safeArea, 'bottom', 0) },
    },
    browser: configText(fields, 'browser', DEFAULTS.browser),
    workers: Math.max(1, whole({ fields, label: 'contract.web' }, 'workers', DEFAULTS.workers)),
    exclusive: exclusiveFixtures(fields.exclusive),
    notDrawn: texts(fields.notDrawn, 'contract.web.notDrawn'),
  };
};
