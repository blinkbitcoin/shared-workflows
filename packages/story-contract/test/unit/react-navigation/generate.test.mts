import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ScreenReach } from '../../../src/dsl/index.mts';
import {
  generateAppMap,
  OUTPUT,
  OVERRIDES,
  renderAppMap,
  runAppMap,
  summary,
} from '../../../src/react-navigation/index.mts';
import { jsonAppMap } from '../../../src/testing/index.mts';
import { readTestApp, testString } from './__fixtures__/test-app.mts';

const withoutFile = (file: string) => (filePath: string) =>
  filePath === file ? null : readTestApp(filePath);

const io = (files: Record<string, string> = {}) => {
  const written = new Map<string, string>();
  const out: string[] = [];
  const err: string[] = [];
  return {
    written,
    out,
    err,
    io: {
      read: (file: string) => files[file] ?? written.get(file) ?? readTestApp(file),
      write: (file: string, text: string) => written.set(file, text),
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
    },
  };
};

describe('generateAppMap', () => {
  const map = generateAppMap(readTestApp, testString);
  const screen = (route: string) => map.screens.find((item) => item.route === route);

  it('lists the navigators, each in the screen that renders it', () => {
    assert.deepEqual(map.navigators, [
      { name: 'Root', kind: 'stack', host: null },
      { name: 'Unused', kind: 'stack', host: null },
      { name: 'Tab', kind: 'tabs', host: 'Primary' },
      { name: 'People', kind: 'stack', host: 'PeopleTab' },
    ]);
  });

  it('reads every screen with its titles, and a header title as its landmark', () => {
    assert.deepEqual(
      map.screens.map((item) => [item.route, item.navigator, item.titles]),
      [
        ['peopleHome', 'People', ['People']],
        ['contact', 'People', []],
        ['Home', 'Tab', ['Home']],
        ['PeopleTab', 'Tab', []],
        ['Primary', 'Root', []],
        ['settings', 'Root', ['Settings']],
        ['security', 'Root', ['Security']],
        ['login', 'Root', ['Create account', 'Log in']],
        ['card', 'Root', ['card screen']],
        ['limits', 'Root', []],
        ['pending', 'Root', []],
        ['deep', 'Root', []],
        ['nothing', 'Root', []],
        ['inline', 'Root', []],
      ],
    );
    assert.deepEqual(screen('settings')?.landmarks, [{ kind: 'text', value: 'Settings' }]);
    assert.deepEqual(screen('peopleHome')?.landmarks, []);
    assert.deepEqual(screen('Home')?.landmarks, [{ kind: 'text', value: 'Send' }]);
  });

  it('reaches tabs by their label and stacks by their initial screen or controls', () => {
    const home = { kind: 'tap', target: { kind: 'a11yLabel', value: 'Home' } };
    assert.deepEqual(screen('Home')?.reach, { from: null, actions: [home] });
    assert.deepEqual(screen('peopleHome')?.reach, { from: 'PeopleTab', actions: [] });
    assert.deepEqual(screen('settings')?.reach, [
      { from: null, actions: [], namespaces: ['logged-out'] },
      {
        from: 'Home',
        actions: [{ kind: 'tap', target: { kind: 'a11yLabel', value: 'Settings' } }],
        namespaces: ['custodial', 'non-custodial'],
      },
    ]);
    const row = { kind: 'text', value: 'Security row' };
    assert.deepEqual(screen('security')?.reach, {
      from: 'settings',
      actions: [
        { kind: 'scroll', until: row },
        { kind: 'tap', target: row },
      ],
    });
  });

  it('applies overlay reach overrides and leaves unreachable screens null', () => {
    assert.deepEqual(screen('limits')?.reach, { from: 'nothing', actions: [] });
    assert.equal(jsonAppMap(map).navigate('limits', null).kind, 'none', 'its from has no path');
    assert.deepEqual((screen('deep')?.reach as ScreenReach | null)?.from, null);
    assert.deepEqual(screen('contact')?.reach, { from: 'deep', actions: [] });
    assert.deepEqual(screen('card')?.reach, {
      from: 'Home',
      actions: [{ kind: 'tap', target: { kind: 'text', value: 'Card' } }],
      namespaces: ['custodial'],
    });
    assert.deepEqual(
      screen('pending')?.reach,
      { from: null, actions: [], namespaces: ['logged-out'] },
      'a control with no label is no path; a launch lands on it logged out',
    );
    assert.equal(screen('Primary')?.reach, null);
  });

  it('takes requirements from the overlay', () => {
    assert.deepEqual(screen('card')?.requires, ['backend:card']);
    assert.deepEqual(screen('settings')?.requires, []);
  });

  it('is a map the library reads, rendered as JSON', () => {
    assert.equal(jsonAppMap(map).navigate('Security', 'custodial').kind, 'route');
    assert.equal(
      jsonAppMap(map).navigate('Security', null).kind,
      'none',
      'Settings is not for none',
    );
    assert.equal(renderAppMap(map), `${JSON.stringify(map, null, 2)}\n`);
    assert.match(
      summary(map, new Set(['card'])),
      /^14 screens: \d+ reachable, \d+ derived from the source and 1 from the overrides$/,
    );
  });

  it('fails without the navigators or the overlay', () => {
    assert.throws(
      () => generateAppMap(withoutFile('app/navigation/root-navigator.tsx'), testString),
      /root-navigator\.tsx is missing/,
    );
    assert.throws(
      () => generateAppMap(withoutFile(OVERRIDES), testString),
      /app-map\.overrides\.json is missing/,
    );
  });
});

describe('runAppMap', () => {
  it('writes the map, then checks it', () => {
    const run = io();
    assert.equal(runAppMap([], run.io, testString), 0);
    assert.equal(run.written.get(OUTPUT), renderAppMap(generateAppMap(readTestApp, testString)));
    assert.match(run.out[0] ?? '', /^user-stories\/adapter\/app-map\.json: 14 screens: /);
    assert.equal(runAppMap(['--check'], run.io, testString), 0);
    assert.deepEqual(run.out.at(-1), `${OUTPUT} is up to date`);
  });

  it('fails a check on a stale map, and an argument it does not know', () => {
    const run = io({ [OUTPUT]: '{}\n' });
    assert.equal(runAppMap(['--check'], run.io, testString), 1);
    assert.match(run.err[0] ?? '', /is not what the app's source gives/);
    assert.equal(runAppMap(['--write'], run.io, testString), 2);
    assert.match(run.err[1] ?? '', /^usage: main\.mts \[--check\] \(not --write\)$/);
  });

  it('counts an overlay with no screens', () => {
    const run = io({ [OVERRIDES]: '{}' });
    assert.equal(runAppMap([], run.io, testString), 0);
    assert.match(run.out[0] ?? '', /and 0 from the overrides$/);
  });
});

describe('the test app', () => {
  it('has no string for a key it lacks', () => {
    assert.throws(() => testString('Home.nope'), /no string at Home\.nope/);
  });
});
