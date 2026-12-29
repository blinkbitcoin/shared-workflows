import { type Action } from './ir.mts';
import { type Requirement } from './requirements.mts';
/**
 * A reviewed plan for a scenario the step library cannot resolve, written by a person (or
 * proposed by the LLM resolver and reviewed). It is pinned to the scenario's content hash:
 * once the scenario changes upstream, the override is stale and compiling fails until
 * someone reviews it again.
 *
 *   # overrides/send-001--pay-an-invoice.yaml
 *   hash: sha256:…                      # the scenario's hash in index.json
 *   requires: [physical-device:camera]  # optional
 *   actions:
 *     - { kind: launch, clearState: true }
 *     - { kind: tap, target: { kind: text, value: Send } }
 *     - { kind: tap, target: { kind: testId, value: pin-key-1 } }  # by the element's own id
 */
export type Override = {
    /** The file name, `<story id>--<scenario slug>.yaml`. */
    readonly file: string;
    readonly hash: string;
    readonly actions: readonly Action[];
    readonly requirements: readonly Requirement[];
};
/** A list of IR actions as an override (or a proposal) spells them; `where` names it in errors. */
export declare const parseActions: (where: string, raw: unknown) => Action[];
export declare const parseOverride: (file: string, raw: unknown) => Override;
