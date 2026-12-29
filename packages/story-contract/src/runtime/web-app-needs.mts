import { createRequire } from 'node:module';
import path from 'node:path';
import { fail } from '../domain/errors.mts';

/*
 * What an app has to have installed for its web build. The packages are optional peers of this
 * one, since most of its users never build for a browser, so the build itself says what is
 * missing (docs/web-app.md has the same versions).
 */

/** Each package, and the oldest version that will do. */
export const NEEDS: Readonly<Record<string, string>> = {
  react: '19.0',
  'react-dom': '19.0',
  'react-native': '0.88',
  'react-native-web': '0.22',
  '@react-native/metro-config': '0.88',
};

const versionOf = (app: NodeJS.Require, name: string): string | null => {
  try {
    return (app(`${name}/package.json`) as { version: string }).version;
  } catch {
    return null;
  }
};

const isAtLeast = (version: string, oldest: string): boolean => {
  const [[major = 0, minor = 0], [least = 0, leastMinor = 0]] = [version, oldest].map((text) =>
    text.split('.').map(Number),
  ) as [number[], number[]];
  return major > least || (major === least && minor >= leastMinor);
};

/** Fails naming everything the app lacks, or has in too old a version. */
export const checkNeeds = (rootDir: string): void => {
  const app = createRequire(path.join(rootDir, 'package.json'));
  const lacking = Object.entries(NEEDS).flatMap(([name, oldest]) => {
    const version = versionOf(app, name);
    if (version !== null && isAtLeast(version, oldest)) return [];
    const there = version === null ? 'not installed' : `${version} is installed`;
    return [`${name} ${oldest} or newer (${there})`];
  });
  if (lacking.length > 0)
    fail('config', `the web build needs ${lacking.join(', ')}: docs/web-app.md`);
};
