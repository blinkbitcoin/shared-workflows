/**
 * A generated story as a Jest test: `story(name, steps)` and its marked kinds, for the app the
 * module gives. An app makes its own with `storiesOf`, and every generated test imports it.
 */
import { type AppUnderTest, Driver } from './driver/driver';
type Steps = (app: Driver) => Promise<void>;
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
/**
 * The stories of an app: `app` is its debug build as a story starts it, and `released` the
 * same app as a store ships it, when that differs in more than the build (the servers it asks).
 */
export declare const storiesOf: ({ app, released, }: {
    app: AppUnderTest;
    released?: AppUnderTest;
}) => Story;
export {};
