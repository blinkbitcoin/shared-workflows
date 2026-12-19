export type ProposedExample = {
    /** A step line with its effective keyword, as `When I tap "Send"`. */
    readonly line: string;
    /** The JSON array of IR actions the line must resolve to. */
    readonly actions: string;
};
export type ProposedStep = {
    /** The pending pattern it answers, as pending-steps.md writes it. */
    readonly pattern: string;
    /** One DSL call: `When('I tap it', () => [tap(text('Send'))], { requires: [...] })`. */
    readonly definition: string;
    readonly examples: readonly ProposedExample[];
};
export type ProposedOverride = {
    /** The scenario, as `<story id>--<scenario slug>`. */
    readonly scenario: string;
    readonly requires: readonly string[];
    /** The JSON array of IR actions of the whole scenario. */
    readonly actions: string;
};
export type ProposalOutput = {
    readonly steps: readonly ProposedStep[];
    readonly overrides: readonly ProposedOverride[];
};
/** Every object closed and every field required: what strict structured output asks for. */
export declare const PROPOSAL_SCHEMA: Readonly<Record<string, unknown>>;
/** A model's answer as a proposal, or a failure naming the first thing out of shape. */
export declare const parseProposalOutput: (value: unknown) => ProposalOutput;
