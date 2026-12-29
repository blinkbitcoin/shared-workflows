// The one configuration file of this family: `app-tooling.json` at the
// repository root, a section per program. A rule that belongs to a repository
// - which files are sources, which paths are architecture - lives there as
// data, and the make recipe stays one short call:
//
//   {
//     "testSiblings": { "sources": {...}, "exclude": [...], "mirror": {...} },
//     "docs": { "architecture": [...], "allowTargetNames": {...} },
//     "appSuites": { "skip": {...} }
//   }
//
// The file is optional; a missing one reads as no section. One that is there
// is held to exactly this shape: a key this version does not know is an error,
// not something to skip, because `excludes` written for `exclude` would
// otherwise silently check nothing. A program's flags override its section,
// field by field.
import path from 'node:path';
import type { PortTable, Service } from './ports.mts';

export const CONFIG_FILE = 'app-tooling.json';

/** The sections the file may hold, and the keys each may hold. */
export const SECTIONS = {
  testSiblings: ['sources', 'exclude', 'mirror'],
  docs: ['architecture', 'allowTargetNames'],
  appSuites: ['skip'],
  ports: ['base', 'services', 'apiPath', 'allow', 'retired'],
  prebuild: ['scenarios', 'exclude', 'command'],
  testScripts: ['sources', 'tests'],
  dependencyAge: ['exceptions'],
};

/** A configuration file that is there and wrong; a program exits 2 on one. */
export class ConfigError extends Error {}

/** The name of a section the file may hold. */
export type SectionName = keyof typeof SECTIONS;

/** A section as read: its keys are known, its values not yet checked. */
export type ConfigSection = Record<string, unknown>;

/** One `dependencyAge` exception, checked. */
export interface DependencyAgeException {
  name: string;
  reason: string;
  version?: string;
  until?: string;
}

/** What a prebuild assertion asserts: a key of PREBUILD_ASSERTIONS. */
export type AssertionKind = keyof typeof PREBUILD_ASSERTIONS;

export interface PrebuildAssertion {
  kind: AssertionKind;
  value: string;
  file: string | null;
  message: string | null;
}

export interface PrebuildScenario {
  name: string;
  label: string;
  env: Record<string, string>;
  assertions: PrebuildAssertion[];
}

export interface PrebuildConfig {
  exclude: string[];
  command: string[];
  scenarios: PrebuildScenario[];
}

export interface TestScriptsConfig {
  sources: string[];
  tests: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Throws the ConfigError that names the file and the reason. */
function fail(reason: string): never {
  throw new ConfigError(`${CONFIG_FILE}: ${reason}`);
}

/**
 * The section `name` of `app-tooling.json` under `root`, or null when the file
 * or the section is absent. `read(file)` returns the text or null. Throws a
 * ConfigError naming the file and what is wrong with it.
 */
export function readSection(
  root: string,
  name: SectionName,
  read: (file: string) => string | null,
): ConfigSection | null {
  const file = path.join(root, CONFIG_FILE);
  const text = read(file);
  if (text === null) return null;
  let config: unknown;
  try {
    config = JSON.parse(text);
  } catch (e) {
    fail(`not valid JSON: ${(e as Error).message}`);
  }
  if (!isObject(config)) fail('the top level must be an object of sections');
  for (const key of Object.keys(config)) {
    if (!(key in SECTIONS)) fail(`unknown section "${key}"; the sections are ${Object.keys(SECTIONS).join(', ')}`);
  }
  const section = config[name];
  if (section === undefined) return null;
  if (!isObject(section)) fail(`"${name}" must be an object`);
  for (const key of Object.keys(section)) {
    if (!SECTIONS[name].includes(key))
      fail(`unknown key "${name}.${key}"; "${name}" takes ${SECTIONS[name].join(', ')}`);
  }
  return section;
}

/** `value` as a list of non-empty strings, or a ConfigError naming `where`. */
export function stringList(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || !value.every((item: unknown) => typeof item === 'string' && item !== '')) {
    throw new ConfigError(`${CONFIG_FILE}: "${where}" must be a list of non-empty strings`);
  }
  return value;
}

/** `value` as an object of non-empty strings, or a ConfigError naming `where`. */
export function stringMap(value: unknown, where: string): Record<string, string> {
  if (!isObject(value) || !Object.values(value).every((item) => typeof item === 'string' && item.trim() !== '')) {
    throw new ConfigError(`${CONFIG_FILE}: "${where}" must be an object of non-empty strings`);
  }
  return value as Record<string, string>;
}

/** `value` as a port table (base, services, apiPath), or a ConfigError naming the first thing wrong. */
export function portTable(section: ConfigSection | null): PortTable {
  const table: PortTable = {};
  if (section === null) return table;
  if (section.base !== undefined) {
    const base = section.base as number;
    if (!Number.isInteger(base) || base < 1 || base > 65535) fail('"ports.base" must be a port number (1-65535)');
    table.base = base;
  }
  if (section.apiPath !== undefined) {
    if (typeof section.apiPath !== 'string' || !section.apiPath.startsWith('/'))
      fail('"ports.apiPath" must be a path starting with /');
    table.apiPath = section.apiPath;
  }
  if (section.services !== undefined) {
    if (!isObject(section.services) || Object.keys(section.services).length === 0)
      fail('"ports.services" must be an object with at least one service');
    for (const [key, service] of Object.entries(section.services)) {
      const ok =
        isObject(service) &&
        Number.isInteger(service.offset) &&
        (service.offset as number) >= 1 &&
        typeof service.env === 'string' &&
        /^[A-Z][A-Z0-9_]*$/.test(service.env) &&
        typeof service.what === 'string';
      if (!ok)
        fail(
          `"ports.services.${key}" needs an integer offset (1 or more), an env variable name in capitals, and what listens there`,
        );
    }
    const services = section.services as Record<string, Service>;
    const offsets = Object.values(services).map((service) => service.offset);
    const names = Object.values(services).map((service) => service.env);
    if (new Set(offsets).size !== offsets.length) fail('"ports.services" gives two services the same offset');
    if (new Set(names).size !== names.length) fail('"ports.services" gives two services the same env variable');
    table.services = services;
  }
  return table;
}

/** The keys a dependencyAge exception takes. */
const EXCEPTION_KEYS = ['name', 'reason', 'version', 'until'];

/**
 * The `dependencyAge` section's exceptions, checked: a list of `{ name,
 * reason, version, until }`. `name` is a package or tool name, `*` matching
 * any run of characters (`expo-*`, `@expo/*`); `reason` says why it is held;
 * `version`, when given, holds the pin only while it is that version, so moving
 * the pin retires the exception; `until` (YYYY-MM-DD), when given, is the last
 * day it holds. None when the section is absent. A ConfigError names the first
 * thing wrong.
 */
export function dependencyAgeExceptions(section: ConfigSection | null): DependencyAgeException[] {
  if (section === null || section.exceptions === undefined) return [];
  if (!Array.isArray(section.exceptions)) fail('"dependencyAge.exceptions" must be a list of exceptions');
  return section.exceptions.map((exception: unknown, i) => {
    const where = `"dependencyAge.exceptions[${i}]"`;
    if (!isObject(exception)) fail(`${where} must be an object with a name and a reason`);
    for (const key of Object.keys(exception)) {
      if (!EXCEPTION_KEYS.includes(key))
        fail(`${where} has an unknown key "${key}"; an exception takes ${EXCEPTION_KEYS.join(', ')}`);
    }
    for (const key of ['name', 'reason']) {
      if (typeof exception[key] !== 'string' || exception[key].trim() === '')
        fail(`${where} needs a ${key}: a non-empty string`);
    }
    if (exception.version !== undefined && (typeof exception.version !== 'string' || exception.version.trim() === '')) {
      fail(`${where}.version must be a non-empty string`);
    }
    if (exception.until !== undefined) {
      const until = exception.until as string;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(until) ? new Date(`${until}T00:00:00Z`) : null;
      if (day === null || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== exception.until) {
        fail(`${where}.until must be a date, YYYY-MM-DD`);
      }
    }
    return exception as unknown as DependencyAgeException;
  });
}

/** The assertion forms a prebuild scenario holds: the key naming what is asserted, and what it asserts. */
export const PREBUILD_ASSERTIONS = {
  contains: 'a file matching `file` holds this text',
  absent: 'no file matching `file` holds this text',
  pattern: 'a file matching `file` has a match for this regular expression (`s` flag: `.` crosses lines)',
  exists: 'a path matching this pattern exists',
};

/**
 * The `prebuild` section checked and filled in: `{ exclude, command, scenarios }`, each scenario
 * `{ name, label, env, assertions }` and each assertion `{ kind, value, file, message }`. A ConfigError
 * names the first thing wrong, and says what the key takes.
 */
export function prebuildConfig(section: ConfigSection | null): PrebuildConfig {
  if (section === null) fail('no "prebuild" section: name at least one scenario');
  const exclude = section.exclude === undefined ? [] : stringList(section.exclude, 'prebuild.exclude');
  const command =
    section.command === undefined
      ? ['./node_modules/.bin/expo', 'prebuild', '--platform', 'all', '--clean', '--no-install']
      : stringList(section.command, 'prebuild.command');
  if (command.length === 0) fail('"prebuild.command" must name a program');
  if (!isObject(section.scenarios) || Object.keys(section.scenarios).length === 0) {
    fail('"prebuild.scenarios" must be an object with at least one scenario');
  }
  const scenarios = Object.entries(section.scenarios).map(([name, scenario]) => {
    const where = `prebuild.scenarios.${name}`;
    if (!isObject(scenario)) fail(`"${where}" must be an object`);
    for (const key of Object.keys(scenario)) {
      if (!['label', 'env', 'assert'].includes(key))
        fail(`unknown key "${where}.${key}"; a scenario takes label, env, assert`);
    }
    if (scenario.label !== undefined && typeof scenario.label !== 'string') fail(`"${where}.label" must be a string`);
    const env = scenario.env === undefined ? {} : stringMap(scenario.env, `${where}.env`);
    if (!Array.isArray(scenario.assert) || scenario.assert.length === 0)
      fail(`"${where}.assert" must be a list with at least one assertion`);
    const assertions = scenario.assert.map((assertion, index) => {
      const at = `${where}.assert[${index}]`;
      if (!isObject(assertion)) fail(`"${at}" must be an object`);
      const kinds = Object.keys(PREBUILD_ASSERTIONS).filter((kind) => kind in assertion);
      if (kinds.length !== 1) fail(`"${at}" needs exactly one of ${Object.keys(PREBUILD_ASSERTIONS).join(', ')}`);
      const kind = kinds[0] as AssertionKind;
      for (const key of Object.keys(assertion)) {
        if (!(kind === 'exists' ? [kind, 'message'] : [kind, 'file', 'message']).includes(key))
          fail(`unknown key "${at}.${key}"; "${kind}" takes ${kind}${kind === 'exists' ? '' : ', file'}, message`);
      }
      if (typeof assertion[kind] !== 'string' || assertion[kind] === '')
        fail(`"${at}.${kind}" must be a non-empty string`);
      if (kind === 'pattern') {
        try {
          RegExp(assertion.pattern as string, 's');
        } catch (e) {
          fail(`"${at}.pattern" is not a regular expression: ${(e as Error).message}`);
        }
      }
      if (kind !== 'exists' && (typeof assertion.file !== 'string' || assertion.file === ''))
        fail(`"${at}.file" must name the files to look in`);
      if (assertion.message !== undefined && typeof assertion.message !== 'string')
        fail(`"${at}.message" must be a string`);
      return {
        kind,
        value: assertion[kind] as string,
        file: (assertion.file as string | undefined) ?? null,
        message: (assertion.message as string | undefined) ?? null,
      };
    });
    return { name, label: (scenario.label as string | undefined) ?? name, env, assertions };
  });
  return { exclude, command, scenarios };
}

/**
 * The `testScripts` section with its defaults: `{ sources, tests }`, the path patterns of the
 * script modules held to 100% coverage and of the test files that run them.
 */
export function testScriptsConfig(section: ConfigSection | null): TestScriptsConfig {
  const sources =
    section?.sources === undefined ? ['scripts/**/*.mjs'] : stringList(section.sources, 'testScripts.sources');
  const tests =
    section?.tests === undefined ? ['scripts/**/*.test.mjs'] : stringList(section.tests, 'testScripts.tests');
  if (sources.length === 0)
    throw new ConfigError(`${CONFIG_FILE}: "testScripts.sources" must name at least one path pattern`);
  if (tests.length === 0)
    throw new ConfigError(`${CONFIG_FILE}: "testScripts.tests" must name at least one path pattern`);
  return { sources, tests };
}
