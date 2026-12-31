/*
 * How a generated story becomes a test, and which build of the app that test starts. The
 * module is loaded anew for each case with a list of its own in place of Jest's `it`, and a
 * driver that only notes what it is asked: no app is started.
 */
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { Platform } from 'react-native';
import type { AppUnderTest } from '../../src/jest/driver/driver';

const phoneIs = Platform.OS as 'android' | 'ios';
type Registered = { name: string; skipped: boolean; run: () => Promise<void> };
/** Two builds of an app, told apart by where their fixtures are. */
const APP = { fixturesUrl: 'http://debug' } as AppUnderTest;
const RELEASED = { fixturesUrl: 'http://released' } as AppUnderTest;

const load = (apps: { app: AppUnderTest; released?: AppUnderTest } = { app: APP }) => {
  const registered: Registered[] = [];
  const started: AppUnderTest[] = [];
  const done: string[] = [];
  /** The phone each story ran on, as it was at the story's end. */
  const ranOn: { platform: string; build: string }[] = [];
  class NotingDriver {
    readonly depth = 3;
    constructor(app: AppUnderTest) {
      started.push(app);
    }
    async tap({ text: what }: { text: string }) {
      done.push(`tap ${what}`);
      if (what === 'nothing') throw new Error(`no ${what} on the screen`);
      if (what === 'words') throw 'only words';
    }
    async isVisible({ text }: { text: string }) {
      return text === 'Send';
    }
    async setSwitch(_what: unknown, _on: boolean, after: () => Promise<void>) {
      await after();
    }
    async end() {
      done.push('end');
      if (apps.app.fixturesUrl === 'http://broken') throw new Error('it cannot start');
    }
    async stop() {
      done.push('stop');
      const { platform, build } = phoneModule.phone();
      ranOn.push({ platform, build });
    }
  }
  let module = null as unknown as typeof import('../../src/jest/story');
  let phoneModule = null as unknown as typeof import('../../src/jest/phone/phone');
  jest.isolateModules(() => {
    jest.doMock('../../src/jest/driver/driver', () => ({ Driver: NotingDriver }));
    jest.doMock('../../src/jest/files-run', () => ({ keepFilesRun: () => done.push('keep') }));
    phoneModule = jest.requireActual('../../src/jest/phone/phone');
    module = jest.requireActual('../../src/jest/story');
  });
  jest.dontMock('../../src/jest/driver/driver');
  jest.dontMock('../../src/jest/files-run');
  phoneModule.factoryReset();
  const story = module.storiesOf(apps);
  const { it: jestIt } = globalThis;
  /** What `it` was given while these stories registered. */
  const register = (stories: (of: typeof story) => void): Registered[] => {
    const list = (skipped: boolean) => (name: string, run: () => Promise<void>) =>
      registered.push({ name, skipped, run });
    globalThis.it = Object.assign(list(false), { skip: list(true) }) as unknown as typeof jestIt;
    try {
      stories(story);
    } finally {
      globalThis.it = jestIt;
    }
    return registered;
  };
  return {
    phone: phoneModule.phone,
    diskPath: phoneModule.diskPath,
    register,
    started,
    done,
    ranOn,
  };
};
const noSteps = async () => {};
const failureOf = (run: () => Promise<void>): Promise<unknown> =>
  run().then(
    () => null,
    (error: unknown) => error,
  );

describe('a story', () => {
  it('is one test of its name, on a debug build of the phone this run is', async () => {
    const { register, ranOn, done } = load();
    const [story, ...rest] = register((of) =>
      of('sending works', async (app) => {
        await app.tap({ text: 'Send' });
      }),
    );
    expect(rest).toEqual([]);
    expect(story).toMatchObject({ name: 'sending works', skipped: false });
    await story.run();
    expect(ranOn).toEqual([{ platform: phoneIs, build: 'debug' }]);
    // Kept last: what the app runs as it is taken down is the story's as well.
    expect(done).toEqual(['tap Send', 'end', 'stop', 'keep']);
  });

  it('fails when the app it launched last cannot start', async () => {
    const { register, done } = load({ app: { ...APP, fixturesUrl: 'http://broken' } });
    const [story] = register((of) => of('restarts', noSteps));
    expect(String(await failureOf(story.run))).toContain('it cannot start');
    expect(done).toEqual(['end', 'stop']);
  });

  it.each(['passes', 'fails'])('that %s leaves nothing on the phone for the next', async (how) => {
    const { register, phone, diskPath } = load();
    let folder = '';
    const [story] = register((of) =>
      of(how, async (app) => {
        folder = dirname(diskPath('/file'));
        phone().camera.sees = () => 'a code';
        phone().permissions.set('camera', 'blocked');
        phone().keychain.set('pin', { username: 'a', password: 'b' });
        if (how === 'fails') await app.tap({ text: 'nothing' });
      }),
    );
    expect((await failureOf(story.run)) === null).toBe(how === 'passes');
    expect(phone().camera.sees()).toBeNull();
    expect([phone().permissions.size, phone().keychain.size]).toEqual([0, 0]);
    expect(folder).not.toBe('');
    expect(existsSync(folder)).toBe(false);
  });

  it('gets what a step answers, and what the driver holds that is no step', async () => {
    const got: unknown[] = [];
    const [story] = load().register((of) =>
      of('reads', async (app) => {
        got.push(
          await app.isVisible({ text: 'Send' }),
          (app as unknown as { depth: number }).depth,
        );
      }),
    );
    await story.run();
    expect(got).toEqual([true, 3]);
  });

  it('fails naming the step that failed, counted from the first, and stops the app', async () => {
    const { register, done } = load();
    const [story] = register((of) =>
      of('fails', async (app) => {
        await app.tap({ text: 'Send' });
        await app.tap({ text: 'nothing' });
      }),
    );
    expect(await failureOf(story.run)).toMatchObject({
      message: 'no nothing on the screen\nat step 2: tap({"text":"nothing"})',
    });
    expect(done).toEqual(['tap Send', 'tap nothing', 'stop']);
  });

  it('names only the innermost of steps within steps, and once', async () => {
    const [story] = load().register((of) =>
      of('fails', async (app) => {
        await app.setSwitch({ text: 'Dark' }, true, async () => {
          await app.tap({ text: 'nothing' });
        });
      }),
    );
    expect(await failureOf(story.run)).toMatchObject({
      message: 'no nothing on the screen\nat step 2: tap({"text":"nothing"})',
    });
  });

  it('leaves the steps a step was given out of its name', async () => {
    const [story] = load().register((of) =>
      of('fails', async (app) => {
        await app.setSwitch({ text: 'Dark' }, true, () => Promise.reject(new Error('gave up')));
      }),
    );
    expect(await failureOf(story.run)).toMatchObject({
      message: 'gave up\nat step 1: setSwitch({"text":"Dark"}, true)',
    });
  });

  it('fails with what was thrown when that is no error', async () => {
    const { register, done } = load();
    const [story] = register((of) =>
      of('fails', async (app) => {
        await app.tap({ text: 'words' });
      }),
    );
    expect(await failureOf(story.run)).toBe('only words');
    expect(done).toContain('stop');
  });

  it('fails when the app asked an outside host nobody listed, and still stops the app', async () => {
    const { register, phone, done } = load();
    const [story] = register((of) =>
      of('asks around', async () => {
        phone().refused.push('https://tracker.example');
      }),
    );
    expect(String(await failureOf(story.run))).toContain('https://tracker.example');
    expect(done).toEqual(['end', 'stop']);
  });
});

describe('a story that cannot run everywhere', () => {
  it('runs on Android alone, and is skipped on an iPhone with why', async () => {
    const { register, ranOn, done } = load();
    const [story] = register((of) => of.onAndroid('back key', 'an iPhone has none', noSteps));
    if (phoneIs === 'android') {
      expect(story).toMatchObject({ name: 'back key', skipped: false });
      await story.run();
      expect(ranOn).toMatchObject([{ build: 'debug' }]);
      expect(done).toEqual(['end', 'stop', 'keep']);
    } else {
      expect(story).toMatchObject({
        name: 'back key [Android only: an iPhone has none]',
        skipped: true,
      });
      expect(story.run()).toBeUndefined();
    }
  });

  it('runs on an iPhone alone, and is skipped on Android with why', async () => {
    const { register, done } = load();
    const [story] = register((of) => of.onIphone('share sheet', 'Android saves it', noSteps));
    if (phoneIs === 'ios') {
      expect(story).toMatchObject({ name: 'share sheet', skipped: false });
      await story.run();
      expect(done).toEqual(['end', 'stop', 'keep']);
    } else {
      expect(story).toMatchObject({
        name: 'share sheet [iPhone only: Android saves it]',
        skipped: true,
      });
      expect(story.run()).toBeUndefined();
    }
  });

  it('runs on a release build when it is about one', async () => {
    const { register, ranOn } = load();
    const [story] = register((of) => of.onReleaseBuild('no test links', noSteps));
    expect(story).toMatchObject({ name: 'no test links', skipped: false });
    await story.run();
    expect(ranOn).toMatchObject([{ build: 'release' }]);
  });

  it('runs on a release build on Android alone when it is about both', async () => {
    const { register, ranOn } = load();
    const [story] = register((of) => of.onReleaseBuild.onAndroid('both', 'as above', noSteps));
    expect(story.skipped).toBe(phoneIs === 'ios');
    if (phoneIs === 'android') {
      await story.run();
      expect(ranOn).toMatchObject([{ build: 'release' }]);
    }
  });

  it('runs on a release build on an iPhone alone when it is about both', async () => {
    const { register, ranOn } = load();
    const [story] = register((of) => of.onReleaseBuild.onIphone('both', 'as above', noSteps));
    expect(story.skipped).toBe(phoneIs === 'android');
    if (phoneIs === 'ios') {
      await story.run();
      expect(ranOn).toMatchObject([{ build: 'release' }]);
    }
  });

  it('is skipped with why when it needs a physical phone or what nobody has', () => {
    const skipped = load().register((of) => {
      of.needsPhone('scanning', 'a camera');
      of.blocked('a card', 'a card processor');
    });
    expect(skipped).toMatchObject([
      { name: 'scanning [needs a physical phone: a camera]', skipped: true },
      { name: 'a card [blocked: a card processor]', skipped: true },
    ]);
    for (const { run } of skipped) expect(run()).toBeUndefined();
  });
});

describe('the app a story starts', () => {
  const both = (apps: Parameters<typeof load>[0]) => {
    const loaded = load(apps);
    const stories = loaded.register((of) => {
      of('any', noSteps);
      of.onReleaseBuild('any', noSteps);
    });
    return { ...loaded, stories };
  };

  it('is the one the module was made for, as a store ships it for a release build', async () => {
    const { stories, started } = both({ app: APP, released: RELEASED });
    for (const { run } of stories) await run();
    expect(started).toEqual([APP, RELEASED]);
  });

  it('is the same for both when the app does not say otherwise', async () => {
    const { stories, started } = both({ app: APP });
    for (const { run } of stories) await run();
    expect(started).toEqual([APP, APP]);
  });
});
