import { type PatternOrder } from '../domain/proposal-batches.mts';
import type { Shard } from '../domain/run-selection.mts';
/** What propose asks the LLM for. */
export declare const PROPOSE_MODES: readonly ['steps', 'classify'];
export type ProposeMode = (typeof PROPOSE_MODES)[number];
/** The phones a Jest story runs as. */
export declare const PHONES: readonly ['android', 'ios'];
export type StoryPhone = (typeof PHONES)[number];
export type CliArgs = {
    readonly command: string | null;
    readonly config: string | null;
    readonly ref: string | null;
    readonly check: boolean;
    readonly skipUnavailable: boolean;
    readonly strict: boolean;
    readonly area: string | null;
    readonly id: string | null;
    readonly runtime: boolean;
    readonly dryRun: boolean;
    readonly help: boolean;
    /** The LLM-assisted proposer and resolver, off unless asked for. */
    readonly llm: boolean;
    readonly provider: string | null;
    readonly top: number | null;
    /** The order propose takes the pending patterns in: `unlock` (default) or `frequency`. */
    readonly order: PatternOrder;
    /** What propose asks for: step definitions (`steps`, default) or namespaces (`classify`). */
    readonly mode: ProposeMode;
    readonly maxCost: number | null;
    readonly maxRequests: number | null;
    /** The file `accept` takes. */
    readonly target: string | null;
    /** The port `fixtures` listens on. */
    readonly port: number;
    /** The device `run` runs on; ANDROID_SERIAL, or the one Maestro picks, when unset. */
    readonly device: string | null;
    /** fixtures: collect the app's coverage; run: have the flows say which story they are. */
    readonly coverage: boolean;
    /** run: play the stories in a browser, on the app's web build (contract.web). */
    readonly web: boolean;
    /** run --web: keep a picture of every screen a story checks. */
    readonly shots: boolean;
    /** run --web, --jest: how many stories play at once; the config's or Jest's, when unset. */
    readonly workers: number | null;
    /** run: the generated story tests, in the app's Jest (contract.jest). */
    readonly jest: boolean;
    /** run --jest: the one phone to run as; both, one after the other, when unset. */
    readonly phone: StoryPhone | null;
    /** run --jest: where Jest keeps what it compiled; where Jest itself does, when unset. */
    readonly cache: string | null;
    /** run --jest: note which files each story runs, in <reports>/files-run.json. */
    readonly record: boolean;
    /** run --jest: such a record, to run only the stories changed since then. */
    readonly affected: string | null;
    /** run: the smoke set alone (contract.smoke). */
    readonly smoke: boolean;
    /** run: requirements whose stories are left out. */
    readonly without: readonly string[];
    /** run: one part of the stories, for a run split between machines. */
    readonly shard: Shard | null;
    /** run: where its report and artifacts go, in place of contract.reports. */
    readonly reports: string | null;
};
export declare const parseCliArgs: (argv: readonly string[]) => CliArgs;
