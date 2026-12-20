/** What kind of reviewed data went stale: a classification or a plan. */
export type StaleKind = 'classification' | 'override';
/** A reviewed entry whose scenario has changed since: what it is, and the hashes. */
export type Stale = {
    readonly kind: StaleKind;
    /** Names the entry: `the namespace overlay's <key>`, `override <file>`. */
    readonly entry: string;
    /** The hash it was reviewed against. */
    readonly was: string;
    /** The scenario's hash now. */
    readonly now: string;
};
export declare const staleReason: (stale: Stale) => string;
/** A reviewed entry no scenario has any more (renamed or removed upstream). */
export type Orphan = {
    readonly entry: string;
};
export declare const orphanReason: (orphan: Orphan) => string;
