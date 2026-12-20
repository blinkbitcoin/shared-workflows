import { type FixtureCatalog } from '../domain/fixture-catalog.mts';
import { type Override } from '../domain/override.mts';
import type { ProposedOverride } from '../domain/proposal.mts';
import type { StringCatalog } from '../ports/string-catalog.mts';
import type { Rejected } from './check-steps.mts';
export type OverrideTarget = {
    /** The batch's pending scenarios, by `<story id>--<slug>`, with their hashes. */
    readonly scenarios: ReadonlyMap<string, string>;
    /** The override files that exist already. */
    readonly existing: ReadonlySet<string>;
    readonly catalog: StringCatalog;
    /** What the consumer's fixtures make; null: unchecked. */
    readonly fixtures?: FixtureCatalog | null;
};
export type OverrideCheck = {
    readonly valid: readonly Override[];
    readonly rejected: readonly Rejected[];
};
export declare const checkOverrides: (target: OverrideTarget, proposals: readonly ProposedOverride[]) => OverrideCheck;
