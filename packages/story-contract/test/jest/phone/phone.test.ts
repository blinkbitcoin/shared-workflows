/*
 * The virtual phone itself: what outlives a start of the app, what dies with it, and that
 * nothing it does not simulate ever answers.
 */
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Platform } from 'react-native';
import {
  diskPath,
  factoryReset,
  killApp,
  never,
  phone,
  processOf,
  strict,
  whereabouts,
} from '../../../src/jest/phone/phone';
import { outcome, outOfTheBox } from '../../../src/jest/phone/testing';

beforeEach(outOfTheBox);
afterAll(factoryReset);

describe('a phone', () => {
  it('is there before anything was done to it, with nothing on it', () => {
    delete (globalThis as { __virtualPhone?: unknown }).__virtualPhone;
    expect(phone()).toMatchObject({ clipboard: '', online: true, launchLink: null, opened: [] });
    expect(phone().storage.size).toBe(0);
  });

  it('is one and the same to every start of the app', () => {
    phone().clipboard = 'kept';
    jest.resetModules();
    expect(
      jest
        .requireActual<typeof import('../../../src/jest/phone/phone')>(
          '../../../src/jest/phone/phone',
        )
        .phone(),
    ).toBe(phone());
  });

  it('forgets everything, its files too, when it is reset', () => {
    phone().storage.set('key', 'value');
    const file = diskPath('/data/file');
    const folder = join(file, '..', '..');
    expect(existsSync(folder)).toBe(true);
    factoryReset();
    expect(phone().storage.size).toBe(0);
    expect(existsSync(folder)).toBe(false);
  });

  it('keeps a file of the app inside a folder of its own, wherever the app says it is', () => {
    const [first, second] = [diskPath('/one'), diskPath('/two')];
    expect(first.startsWith(tmpdir())).toBe(true);
    expect(join(first, '..')).toBe(join(second, '..'));
  });

  it(`says it is where the ${Platform.OS} emulator starts out, until a story moves it`, () => {
    const start =
      Platform.OS === 'android'
        ? { latitude: 37.4219983, longitude: -122.084 }
        : { latitude: 37.785834, longitude: -122.406417 };
    expect(whereabouts()).toEqual(start);
    phone().location = { latitude: 13.49, longitude: -89.43 };
    expect(whereabouts()).toEqual({ latitude: 13.49, longitude: -89.43 });
  });
});

describe('an app that is killed', () => {
  it('takes its listeners, requests and sockets with it, and leaves what it stored', () => {
    const request = new AbortController();
    const close = jest.fn();
    phone().storage.set('key', 'value');
    phone().running.requests.add(request);
    phone().running.sockets.add({ close });
    phone().running.linkListeners.add(() => {});
    phone().running.appState = 'background';

    killApp();

    expect(request.signal.aborted).toBe(true);
    expect(close).toHaveBeenCalledTimes(1);
    expect(phone().running.linkListeners.size).toBe(0);
    expect(phone().running.appState).toBe('active');
    expect(phone().storage.get('key')).toBe('value');
  });

  it('never runs what it had timed', async () => {
    const run = jest.fn();
    setTimeout(run, 1);
    setInterval(run, 1);
    killApp();
    await outcome(never());
    expect(run).not.toHaveBeenCalled();
  });

  it('is told apart from the one running now', () => {
    const app = processOf();
    expect(app.alive()).toBe(true);
    killApp();
    expect(app.alive()).toBe(false);
    expect(processOf().alive()).toBe(true);
  });

  it('gets no answer to a call', async () => {
    expect(await outcome(never())).toBe('nothing');
  });
});

describe('a library that is not simulated in full', () => {
  const library = strict('a-library', { known: 1, nothing: undefined });

  it('answers what is simulated, also when the answer is nothing', () => {
    expect(library.known).toBe(1);
    expect(library.nothing).toBeUndefined();
  });

  it('fails by name on anything else', () => {
    expect(() => (library as Record<string, unknown>).other).toThrow(
      'virtual phone: a-library.other is not simulated',
    );
  });

  it('can still be awaited, imported and looked at by React', () => {
    const asked = library as Record<PropertyKey, unknown>;
    for (const name of ['then', '$$typeof', 'default', Symbol.iterator])
      expect(asked[name]).toBeUndefined();
  });
});
