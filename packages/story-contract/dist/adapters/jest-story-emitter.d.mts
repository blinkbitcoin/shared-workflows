import type { JestLists } from '../domain/jest-config.mts';
import type { Emitter } from '../ports/emitter.mts';
export type JestStoryOptions = {
    /** The app's module that exports `story`, relative to the tests' directory (POSIX). */
    readonly story: string;
    /** The flow that follows each fixture's script, relative to the tests' directory (POSIX). */
    readonly fixtureFlows: Readonly<Record<string, string>>;
    readonly platform: string;
    readonly available: ReadonlySet<string>;
    readonly lists: JestLists;
};
export declare const jestStoryEmitter: (options: JestStoryOptions) => Emitter;
