import type { PlanFixture } from './ir.mts';
import type { ScenarioOutcome } from './outcome.mts';
import { type Closeness, type Unlock } from './readiness.mts';
import { normalizeStep } from './resolution.mts';
import type { Orphan, Stale } from './review.mts';
import type { StatusKind } from './status.mts';
import { type ReviewSummary, type SameBehaviour } from './variants.mts';
export type { ScenarioOutcome };
/** The statuses compiling gives, in the order reports show them. */
export declare const COMPILE_STATUSES: readonly ['ready', 'device-only', 'blocked', 'pending', 'needs-review', 'invalid'];
export type CompileStatus = (typeof COMPILE_STATUSES)[number];
/** One variant: a scenario in one namespace (`kind`, null for a consumer without any). */
export type ReportRow = {
    readonly id: string;
    readonly kind: string | null;
    readonly area: string;
    readonly classifiedBy: string | null;
    readonly scenario: string;
    readonly flow: string;
    readonly status: StatusKind;
    /** Why it is not ready: every pending step, the requirements, or the stale entry. */
    readonly reasons: readonly string[];
    readonly by: string | null;
    readonly fixture: PlanFixture;
    readonly stale: Stale | null;
};
export type AreaCounts = {
    readonly area: string;
    readonly total: number;
    readonly counts: Readonly<Record<CompileStatus, number>>;
};
/** A pending step pattern (or unknown text), how often it occurs, and a few stories with it. */
export type Tally = {
    readonly text: string;
    readonly count: number;
    readonly stories: readonly string[];
};
/** How the scenarios came by their namespaces: by what, how many, and which none did. */
export type ClassificationSummary = {
    /** `overlay` and `rule: <name>`, with their scenario counts, the most first. */
    readonly by: readonly {
        readonly by: string;
        readonly count: number;
    }[];
    /** The flows of the scenarios nothing classified. */
    readonly unclassified: readonly string[];
};
/** A pending pattern with what it would complete (`readiness.mts`) and how often it occurs. */
export type UnlockTally = Unlock & Tally;
/** An area's variants counted by namespace, for per-namespace columns. */
export type AreaNamespaces = {
    readonly area: string;
    readonly namespaces: readonly AreaCounts[];
};
/** The one report model every reporter renders. */
export type StatusReport = {
    /** One per variant. */
    readonly rows: readonly ReportRow[];
    /** Scenarios by area, each at its worst variant's status (`variants.mts`). */
    readonly areas: readonly AreaCounts[];
    readonly total: AreaCounts;
    /** Every variant, by its own status. */
    readonly variants: AreaCounts;
    /** Variants by namespace (`area` names it); empty for a consumer without namespaces. */
    readonly namespaces: readonly AreaCounts[];
    /** Each area's variants by namespace; empty for a consumer without namespaces. */
    readonly areaNamespaces: readonly AreaNamespaces[];
    /** The scenarios verified in several namespaces, and those whose variants differ. */
    readonly sameBehaviour: SameBehaviour;
    readonly classification: ClassificationSummary;
    /** Scenarios held for review, and reviewed entries for no scenario. */
    readonly review: ReviewSummary;
    readonly patterns: readonly Tally[];
    readonly unknownTexts: readonly Tally[];
    /** Navigation steps the app map could not plan, by its reason and the screen named. */
    readonly unknownScreens: readonly Tally[];
    /** The pending variants one to three steps from ready, grouped by what they miss. */
    readonly closest: readonly Closeness[];
    /** The pending patterns by the variants they would complete, the most first. */
    readonly unlocks: readonly UnlockTally[];
};
export { normalizeStep };
type Hit = {
    readonly key: string;
    readonly story: string;
};
export declare const tally: (hits: readonly Hit[]) => Tally[];
/** The report over every variant, and the reviewed entries that are for no scenario. */
export declare const buildReport: (outcomes: readonly ScenarioOutcome[], orphans?: readonly Orphan[]) => StatusReport;
