import type { OverlayEntry, ScenarioFacts } from './classify.mts';
import { type NamespaceConfig } from './namespaces.mts';
/** Scenarios per request: few enough to read each story whole, enough to fit the limits. */
export declare const CLASSIFY_BATCH_SIZE = 70;
export type ClassifyBatch = {
    readonly name: string;
    readonly scenarios: readonly ScenarioFacts[];
};
/** The scenarios, at most `top` of them, in batches of `size`. */
export declare const planClassifyBatches: (scenarios: readonly ScenarioFacts[], { top, size }: {
    readonly top: number;
    readonly size: number;
}) => ClassifyBatch[];
export declare const CLASSIFY_SCHEMA: {
    readonly type: 'object';
    readonly additionalProperties: false;
    readonly required: readonly ['classifications'];
    readonly properties: {
        readonly classifications: {
            readonly type: 'array';
            readonly items: {
                readonly type: 'object';
                readonly additionalProperties: false;
                readonly required: readonly ['scenario', 'namespaces', 'why'];
                readonly properties: {
                    readonly scenario: {
                        type: string;
                    };
                    readonly namespaces: {
                        readonly type: 'array';
                        readonly items: {
                            type: string;
                        };
                    };
                    readonly why: {
                        type: string;
                    };
                };
            };
        };
    };
};
export type Classified = {
    readonly scenario: string;
    /** Every namespace the scenario runs in; empty when the story does not say. */
    readonly namespaces: readonly string[];
    readonly why: string;
};
/** A model's answer as classifications; anything out of shape is null. */
export declare const parseClassifyOutput: (value: unknown) => readonly Classified[] | null;
export type ClassifyCheck = {
    readonly valid: ReadonlyMap<string, OverlayEntry>;
    /** What was left out, and why: an unknown scenario or namespace, or the model unsure. */
    readonly rejected: readonly {
        readonly proposal: string;
        readonly reason: string;
    }[];
};
/** The answers that check out, as overlay entries with the scenario's own hash, and the rest. */
export declare const checkClassifications: (config: NamespaceConfig, batch: ClassifyBatch, answers: readonly Classified[]) => ClassifyCheck;
/** An overlay file's content for the entries, as the overlay is written. */
export declare const renderOverlay: (comment: string, entries: ReadonlyMap<string, OverlayEntry>) => {
    $comment: string;
    scenarios: {
        [k: string]: OverlayEntry;
    };
};
