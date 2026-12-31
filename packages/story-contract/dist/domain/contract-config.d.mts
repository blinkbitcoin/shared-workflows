import { type BackgroundConfig } from './background.mts';
import { type CoverageConfig } from './coverage-config.mts';
import { type JestConfig } from './jest-config.mts';
import { type NamespaceConfig } from './namespaces.mts';
import type { NoShotRule } from './no-shot-rules.mts';
import { type WebConfig } from './web-config.mts';
/**
 * The `contract` section of a consumer's config: where its step library, app strings,
 * overrides, reports and compiled flows are, relative to the config module.
 */
export type ContractConfig = {
    /** The platform flows run on; a `platform:<other>` requirement blocks a scenario. */
    readonly platform: string;
    /**
     * The backends and credentials the setup the flows run against has (`credentials:breez`):
     * a variant needing them is ready, not blocked. Said here, not sensed, so a compile gives
     * the same flows on every machine; a run without them fails the flows that need them.
     */
    readonly available: ReadonlySet<string>;
    /** A directory of step-definition modules, each default-exporting a list of `step(…)`s. */
    readonly steps: string;
    /** A module whose default export holds the app's UI strings; null skips the text check. */
    readonly strings: string | null;
    /**
     * A module whose default export is the app map (`src/domain/app-map.mts`): the screens a
     * step's `navigateTo` reaches. Null: none, and every navigation step is declined.
     */
    readonly appMap: string | null;
    readonly overrides: string;
    readonly reports: string;
    /** Where `compile` writes the flows; the directory is the compiler's alone. */
    readonly flows: string;
    /** The script flows run to set up a fixture (the consumer's, phase 3). */
    readonly fixtureScript: string;
    /** The module whose default export is the consumer's fixtures by name; null for none. */
    readonly fixtures: string | null;
    /**
     * The module whose default export says what each fixture makes and the parameters it takes
     * (`fixture-catalog.mts`): what `propose` tells the model and holds proposals to; null for none.
     */
    readonly fixtureCatalog: string | null;
    /**
     * A JSON file of step patterns a reviewer declined, each with why (`declined.mts`), which
     * `propose` leaves out; null for none.
     */
    readonly declinedPatterns: string | null;
    /** The flow each fixture's script is followed by, by fixture name (`maestro-yaml-emitter`). */
    readonly fixtureFlows: Readonly<Record<string, string>>;
    /** How `run` runs the flows. */
    readonly run: RunConfig;
    /** The stories, or variants, `run --smoke` takes: a few that touch the most; null: none. */
    readonly smoke: readonly string[] | null;
    readonly noShotRules: readonly NoShotRule[];
    /**
     * How scenarios split by a state the stories do not tag (`namespaces.mts`), such as the
     * kind of account; null: they do not, and flows sit directly under their area.
     */
    readonly namespaces: NamespaceConfig | null;
    /** What a story's Background must be; by default nothing. */
    readonly background: BackgroundConfig;
    /** E2E coverage (`coverage-config.mts`); null: none is collected, and flows say no story. */
    readonly coverage: CoverageConfig | null;
    /** The Jest tests `compile` writes beside the flows (`jest-config.mts`); null: none. */
    readonly jest: JestConfig | null;
    /** How `run --web` plays the stories in a browser (`web-config.mts`); null: it cannot. */
    readonly web: WebConfig | null;
    /** The order `--provider auto` tries the subscription CLIs in. */
    readonly llmProviders: readonly string[];
    /** Where LLM answers are cached, keyed by their request; meant to be ignored by git. */
    readonly llmCache: string;
    /**
     * The consumer's formatter, as a command and its arguments, run in the config's directory
     * with the files appended: `accept` formats what it moves into the library. Null: none.
     */
    readonly format: readonly string[] | null;
};
export type RunConfig = {
    /** The Maestro CLI. */
    readonly command: string;
    /** Passed to every flow as `-e NAME=value`. */
    readonly env: Readonly<Record<string, string>>;
    /** Taken from the environment `run` runs in and passed the same way; each must be set. */
    readonly passEnv: readonly string[];
};
export declare const parseContractConfig: (raw: unknown) => ContractConfig;
