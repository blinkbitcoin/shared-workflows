import type { Action } from './ir.mts';
import type { Requirement } from './requirements.mts';
import type { Stale } from './review.mts';
/**
 * Why a step of a scenario has no plan yet: no definition matches it, the one that matches
 * declined it (its builder answered null), its actions quote text the app does not have, or
 * it declined because the app map cannot reach the screen it names, or because it navigates
 * from the app's start after an earlier step has moved the app.
 */
export type PendingKind = 'unmatched' | 'declined' | 'unknown-text'
/** It asks a fixture for one the consumer does not have, or a parameter it does not take. */
 | 'unknown-fixture' | 'unknown-screen'
/** It navigates from the app's start after an earlier step has moved the app. */
 | 'mid-scenario'
/** It checks that something is absent before anything showed the screen has loaded. */
 | 'unproven-absence';
export type PendingStep = {
    /** The step with its effective keyword (`And` resolved), as `When I tap "Send"`. */
    readonly step: string;
    readonly kind: PendingKind;
    /**
     * The text the app does not have, the definition that declined, or the app map's reason
     * (`screen not in the app map: "Card limits"`); empty when unmatched.
     */
    readonly detail: string;
};
/**
 * What a resolver makes of a scenario: a plan, the steps it could not resolve, nothing to
 * say (an override resolver with no override for it), so the next resolver is asked, or a
 * reviewed plan gone stale, which holds the scenario for review.
 */
export type Resolution = {
    readonly kind: 'resolved';
    readonly actions: readonly Action[];
    readonly requirements: readonly Requirement[];
    /** Which resolver answered: `library`, or `override <file>`. */
    readonly by: string;
} | {
    readonly kind: 'pending';
    readonly steps: readonly PendingStep[];
} | {
    readonly kind: 'stale';
    readonly stale: Stale;
} | {
    readonly kind: 'abstain';
};
export declare const ABSTAIN: Resolution;
export declare const describePending: (step: PendingStep) => string;
/** A step with its quoted text replaced, so `I tap "Send"` and `I tap "Back"` group together. */
export declare const normalizeStep: (step: string) => string;
