import { type Requirement } from './requirements.mts';
/**
 * Where a scenario variant stands. Compiling gives `ready`, `pending`, `blocked`,
 * `device-only`, `invalid` when the story breaks a rule the consumer sets for stories
 * (`background.mts`), or `needs-review` when a reviewed entry for it went stale (`review.mts`); a
 * run (later phases) gives `green`, `red` or `device-only-skipped`.
 */
export type StatusKind = 'ready' | 'pending' | 'blocked' | 'device-only' | 'needs-review'
/** The story breaks a rule the consumer sets for stories (a Background it requires). */
 | 'invalid' | 'green' | 'red' | 'device-only-skipped';
export type Status = {
    readonly kind: StatusKind;
    readonly reason: string;
};
/**
 * The status of a resolved scenario: ready, or held by its requirements (named in the reason).
 * A requirement the consumer says its setup has (`contract.available`) holds nothing.
 */
export declare const resolvedStatus: (requirements: readonly Requirement[], platform: string, available?: ReadonlySet<string>) => Status;
