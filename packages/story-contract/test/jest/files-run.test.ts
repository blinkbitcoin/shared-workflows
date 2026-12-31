/* The files a story runs: the note each compiled file makes, and what a story leaves of them. */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type PluginItem, transformSync } from '@babel/core';
import { keepFilesRun, noteFilesRun, noteLookedFor } from '../../src/jest/files-run';

type Noting = { __storyFilesRun?: Set<string>; __storyLookedFor?: Set<string> };
const noted = () => [...((globalThis as Noting).__storyFilesRun ?? [])];

/** What a module gives, compiled as a file of the app's is while a run notes them. */
const load = (source: string, filename = '/app/src/pay.js', plugins: PluginItem[] = []) => {
  const plugin = jest.requireActual('../../runtime/jest-files-run.cjs');
  const built = transformSync(source, {
    filename,
    babelrc: false,
    configFile: false,
    plugins: [[plugin, { root: '/app' }], ...plugins],
  })?.code as string;
  const module = { exports: {} as Record<string, (...args: unknown[]) => unknown> };
  const jestAsked = () => ({ jest: { mock: () => undefined } });
  new Function('exports', 'require', built)(module.exports, jestAsked);
  return module.exports;
};

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'files-run-'));
  process.env.STORY_FILES_RUN = directory;
});
afterEach(() => {
  delete process.env.STORY_FILES_RUN;
  delete (globalThis as Noting).__storyFilesRun;
  delete (globalThis as Noting).__storyLookedFor;
  rmSync(directory, { recursive: true });
});

it('notes a file when a function of it is called, not when it is loaded', () => {
  noteFilesRun();
  const { pay, sum } = load(
    'exports.sum = (a, b) => a + b; exports.pay = function () { return new (class { go() { return 2; } })().go(); };',
  );
  expect(noted()).toEqual([]);
  expect(sum?.(1, 2)).toBe(3);
  expect(pay?.()).toBe(2);
  expect(noted()).toEqual(['src/pay.js']);
});

it('does not take what another plugin adds and runs on loading for the file running', () => {
  noteFilesRun();
  const adds: PluginItem = ({ template }: typeof import('@babel/core')) => ({
    visitor: {
      Program: {
        exit: (program: { pushContainer: (to: 'body', what: unknown) => void }) =>
          program.pushContainer(
            'body',
            template.statement('exports.kind = (function () { return 1; })();')(),
          ),
      },
    },
  });
  expect(load('exports.a = () => 1;', '/app/src/pay.js', [adds]).kind).toBe(1);
  expect(noted()).toEqual([]);
});

it('leaves what jest.mock makes a module of as it is, for Jest refuses a name from outside', () => {
  noteFilesRun();
  const hoist = jest.requireActual('babel-plugin-jest-hoist');
  const source = `jest.mock('a', () => ({ b: () => 1 })); exports.c = () => 2;`;
  const module = load(source, '/app/src/setup.js', [hoist]);
  expect(module.c?.()).toBe(2);
  expect(noted()).toEqual(['src/setup.js']);
});

it('leaves the packages, and what is outside the app, alone', () => {
  noteFilesRun();
  load('exports.a = () => 1;', '/app/node_modules/a/index.js').a?.();
  load('exports.a = () => 1;', '/other/index.js').a?.();
  expect(noted()).toEqual([]);
});

it('keeps what a story ran and looked for, by its test', () => {
  jest.isolateModules(() => jest.requireActual('../../src/jest/phone/note-files'));
  noteLookedFor({ text: 'Say "hi"' });
  noteLookedFor({ pattern: 'You sent .*' });
  load('exports.a = () => 1;').a?.();
  keepFilesRun();
  const [file, ...rest] = readdirSync(directory);
  expect(rest).toEqual([]);
  expect(JSON.parse(readFileSync(join(directory, file as string), 'utf8'))).toEqual({
    test: expect.getState().testPath,
    files: ['src/pay.js'],
    lookedFor: ['text: "Say \\"hi\\""', 'pattern: "You sent .*"'],
  });
});

it('keeps an empty note when nothing was noted', () => {
  keepFilesRun();
  expect(readFileSync(join(directory, readdirSync(directory)[0] as string), 'utf8')).toContain(
    '"files":[]',
  );
});

it('does neither in a run that does not ask', () => {
  delete process.env.STORY_FILES_RUN;
  noteFilesRun();
  noteLookedFor({ text: 'Send' });
  expect(load('exports.a = () => 1;').a?.()).toBe(1);
  expect(noted()).toEqual([]);
  keepFilesRun();
  expect(readdirSync(directory)).toEqual([]);
});
