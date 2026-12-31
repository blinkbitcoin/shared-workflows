/**
 * A generated story as a Jest test: `story(name, steps)` and its marked kinds, for the app the
 * module gives. An app makes its own with `storiesOf`, and every generated test imports it.
 */
import { type AppUnderTest, Driver } from './driver/driver';
import { keepFilesRun } from './files-run';
import { factoryReset, type Phone, phone } from './phone/phone';

type Steps = (app: Driver) => Promise<void>;
type Build = Phone['build'];
type Always = (name: string, steps: Steps) => void;
type OnOnePhone = (name: string, why: string, steps: Steps) => void;
type Never = (name: string, why: string) => void;
type OnBuild = Always & {
  /** A story about what only Android has or does: run there, skipped as an iPhone, with why. */
  onAndroid: OnOnePhone;
  /** A story about what only an iPhone does: run there, skipped on Android, with why. */
  onIphone: OnOnePhone;
};

/** One story on a virtual phone of its own, on the platform this Jest project runs as. */
export type Story = OnBuild & {
  /**
   * A story about the app as a store ships it: the same steps on the same phone, with a
   * release build installed in place of the debug build every other story runs on.
   */
  onReleaseBuild: OnBuild;
  /** A story that needs what only a physical phone has: skipped, with why. */
  needsPhone: Never;
  /** A story that needs a backend or credentials the setup does not have: skipped, with why. */
  blocked: Never;
};

/** Names the story's step in a failure, as Maestro names the command that failed. */
const stepped = (app: Driver): Driver => {
  let step = 0;
  return new Proxy(app, {
    get(target, name) {
      const member = Reflect.get(target, name, target) as unknown;
      if (typeof member !== 'function') return member;
      return async (...args: unknown[]) => {
        step += 1;
        const at = step;
        try {
          return await (member as (...given: unknown[]) => unknown).apply(target, args);
        } catch (error) {
          const shown = args
            .filter((arg) => typeof arg !== 'function')
            .map((arg) => JSON.stringify(arg));
          if (error instanceof Error && !error.message.includes('\nat step '))
            error.message += `\nat step ${at}: ${String(name)}(${shown.join(', ')})`;
          throw error;
        }
      };
    },
  });
};

const platform = (): Phone['platform'] => jest.requireActual('react-native').Platform.OS;

const skip = (name: string, why: string): void => {
  it.skip(`${name} [${why}]`, () => {});
};

/**
 * The stories of an app: `app` is its debug build as a story starts it, and `released` the
 * same app as a store ships it, when that differs in more than the build (the servers it asks).
 */
export const storiesOf = ({
  app,
  released = app,
}: {
  app: AppUnderTest;
  released?: AppUnderTest;
}): Story => {
  const onBuild = (build: Build): OnBuild => {
    const run: Always = (name, steps) => {
      it(name, async () => {
        phone().platform = platform();
        phone().build = build;
        const driver = new Driver(build === 'release' ? released : app);
        let passed = false;
        try {
          await steps(stepped(driver));
          await driver.end();
          // An outside host the app tried to reach, and no one said it may, fails the story.
          expect(phone().refused).toEqual([]);
          passed = true;
        } finally {
          // The next story starts on a phone of its own, whatever this one left on it.
          try {
            await driver.stop();
            // Its last files run as the app is taken down.
            if (passed) keepFilesRun();
          } finally {
            factoryReset();
          }
        }
      });
    };
    const only =
      (on: Phone['platform'], called: string): OnOnePhone =>
      (name, why, steps) => {
        if (platform() === on) run(name, steps);
        else skip(name, `${called} only: ${why}`);
      };
    return Object.assign(run, {
      onAndroid: only('android', 'Android'),
      onIphone: only('ios', 'iPhone'),
    });
  };
  return Object.assign(onBuild('debug'), {
    onReleaseBuild: onBuild('release'),
    needsPhone: (name: string, why: string) => skip(name, `needs a physical phone: ${why}`),
    blocked: (name: string, why: string) => skip(name, `blocked: ${why}`),
  });
};
