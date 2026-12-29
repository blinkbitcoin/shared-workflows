// What a module of this package's is to the app that asks for it: it fails by name on what it
// does not have, where a plain object would answer undefined and let the app carry on without.
// Metro's worker puts these two around the code it bundles (runtime/web-worker.cjs).
import { PROBED, strict } from '../phone/phone.ts';

/** Answers undefined for a setting that is not set, on a phone too. */
const SETTINGS = 'react-native-config';

/** React asks a component for much that it need not have, so a component stays as it is. */
const isRecord = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !('$$typeof' in value);

/** The stand-in for a library, strict in its named parts and in its main one. */
export const strictLibrary = (library: string, parts: Record<string, unknown>): object => {
  const { default: main } = parts;
  const named = strict(library, parts);
  if (!isRecord(main) || library === SETTINGS) return named;
  const strictMain = strict(library, main);
  return new Proxy(named, {
    get: (target, name, receiver) =>
      name === 'default' ? strictMain : Reflect.get(target, name, receiver),
  });
};

/** Something that can be called and made one of, and has no parts of its own. */
const CALLABLE = Object.bind(null);

/**
 * A file of React Native's own, by its path without the ending. Many a library asks for one that
 * only its code for phones uses, so asking is fine; reading, calling or drawing it is not.
 */
export const unknownModule = (file: string): object => {
  const missing = (what: string): never => {
    throw new Error(
      `[web] ${file}${what} has no stand-in in the web build: give one for ${file} in standIns`,
    );
  };
  const failing = (known: ReadonlyMap<string | symbol, unknown>): object =>
    new Proxy(CALLABLE, {
      get: (_target, name) => {
        if (typeof name !== 'string' || known.has(name) || PROBED.has(name)) return known.get(name);
        return missing(`.${name}`);
      },
      apply: () => missing('()'),
      construct: () => missing('()'),
    });
  const main = failing(new Map());
  return failing(
    new Map<string, unknown>([
      ['__esModule', true],
      ['default', main],
    ]),
  );
};
