/**
 * A generated story as a Jest test: `story(name, steps)` and its marked kinds, for the app the
 * module gives. An app makes its own with `storiesOf`, and every generated test imports it.
 */
import { Driver } from './driver/driver';
import { keepFilesRun } from './files-run';
import { factoryReset, phone } from './phone/phone';
/** Names the story's step in a failure, as Maestro names the command that failed. */
const stepped = (app) => {
    let step = 0;
    return new Proxy(app, {
        get(target, name) {
            const member = Reflect.get(target, name, target);
            if (typeof member !== 'function')
                return member;
            return async (...args) => {
                step += 1;
                const at = step;
                try {
                    return await member.apply(target, args);
                }
                catch (error) {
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
const platform = () => jest.requireActual('react-native').Platform.OS;
const skip = (name, why) => {
    it.skip(`${name} [${why}]`, () => { });
};
/**
 * The stories of an app: `app` is its debug build as a story starts it, and `released` the
 * same app as a store ships it, when that differs in more than the build (the servers it asks).
 */
export const storiesOf = ({ app, released = app, }) => {
    const onBuild = (build) => {
        const run = (name, steps) => {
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
                }
                finally {
                    // The next story starts on a phone of its own, whatever this one left on it.
                    try {
                        await driver.stop();
                        // Its last files run as the app is taken down.
                        if (passed)
                            keepFilesRun();
                    }
                    finally {
                        factoryReset();
                    }
                }
            });
        };
        const only = (on, called) => (name, why, steps) => {
            if (platform() === on)
                run(name, steps);
            else
                skip(name, `${called} only: ${why}`);
        };
        return Object.assign(run, {
            onAndroid: only('android', 'Android'),
            onIphone: only('ios', 'iPhone'),
        });
    };
    return Object.assign(onBuild('debug'), {
        onReleaseBuild: onBuild('release'),
        needsPhone: (name, why) => skip(name, `needs a physical phone: ${why}`),
        blocked: (name, why) => skip(name, `blocked: ${why}`),
    });
};
