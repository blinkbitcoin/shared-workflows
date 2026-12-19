import type { Emitter } from '../ports/emitter.mts';
import type { SelectorStrategy } from '../ports/selector-strategy.mts';
export type MaestroOptions = {
    readonly selectors: SelectorStrategy;
    /** The fixture script flows run, relative to the flows directory (POSIX separators). */
    readonly fixtureScript: string;
    /**
     * The flow a fixture's script is followed by, by fixture name, relative to the flows
     * directory: what brings the app into the state the script made (logging in to the account
     * it created). A fixture without one is the script alone.
     */
    readonly fixtureFlows: Readonly<Record<string, string>>;
    /**
     * For a consumer with namespaces, the tag a flow names its namespace in (`account` →
     * `account:custodial`); null for one without, whose flows sit directly under their area.
     */
    readonly namespaces: {
        readonly tag: string;
    } | null;
    /**
     * The script a flow runs to tell the fixture service which story it is (`STORY`) and
     * which part of it is running (`PHASE`): `setup` right after it launches the app, `steps`
     * once the fixtures and switches that follow the launch are done, and `end` after the
     * last step, so the coverage of the setup's shortcuts does not count for the story and
     * its last steps' does. Relative to the flows directory;
     * null: none. It does nothing unless the run collects coverage.
     */
    readonly storyScript: string | null;
};
/**
 * How long a flow waits for something to show: a screen that loads (an invoice made, a map
 * drawn) can take longer than `assertVisible`'s few seconds. It returns as soon as it shows,
 * so only a flow that fails waits this long.
 */
export declare const SHOW_MS = 15000;
/**
 * How long a check right after a launch waits: a cold start (a debug build loading its bundle,
 * an instrumented one most of all) can take minutes. It too returns as soon as it shows.
 */
export declare const START_MS = 180000;
export declare const maestroYamlEmitter: (options: MaestroOptions) => Emitter;
