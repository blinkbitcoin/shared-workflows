import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fail } from '../domain/errors.mts';

/*
 * The packages stories in Jest run on, and the oldest of each that has what the virtual phone
 * uses. The app brings them. They are peers of any version in package.json: a package manager
 * holds an app to the range of an optional peer too, so a range there would refuse to install
 * this package in an app that runs its stories as Maestro flows alone.
 */
const OLDEST: Readonly<Record<string, readonly [major: number, minor?: number]>> = {
  '@testing-library/react-native': [14],
  jest: [30],
  react: [19],
  'react-native': [0, 88],
};

/** The version of a package the app has: in its node_modules, or in one further up. */
const versionOf = (name: string, directory: string): string | null => {
  const manifest = path.join(directory, 'node_modules', name, 'package.json');
  if (existsSync(manifest)) return JSON.parse(readFileSync(manifest, 'utf8')).version;
  const above = path.dirname(directory);
  return above === directory ? null : versionOf(name, above);
};

const isOlder = (version: string, [major, minor = 0]: readonly [number, number?]): boolean => {
  const [itsMajor, itsMinor] = version.split('.').map(Number) as [number, number];
  return itsMajor === major ? itsMinor < minor : itsMajor < major;
};

/** Fails naming every package the app lacks, or has too old for stories in Jest. */
export const checkJestVersions = (rootDir: string): void => {
  const wrong = Object.entries(OLDEST).flatMap(([name, oldest]) => {
    const version = versionOf(name, rootDir);
    if (version !== null && !isOlder(version, oldest)) return [];
    const found = version === null ? 'not installed' : `found ${version}`;
    return [`${name} ${oldest.join('.')} or later (${found})`];
  });
  if (wrong.length > 0)
    fail('config', `stories in Jest need ${wrong.join(', ')}: see docs/jest.md`);
};
