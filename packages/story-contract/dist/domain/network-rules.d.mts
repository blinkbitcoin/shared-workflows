/**
 * What happens to the requests a rule is about: those it names, or all when it names none.
 * `refuse`: the connection drops, as with no server there. `hold`: no answer ever comes.
 * `answer`: the request gets the rule's own answer and never reaches the backend, for what
 * the backend under test cannot be brought to say; it always names its operations.
 */
export type Rule = {
    readonly operations?: readonly string[];
    readonly effect: 'refuse' | 'hold';
} | {
    readonly operations: readonly string[];
    readonly effect: 'answer';
    /** The reply's JSON body, sent with status 200 as a GraphQL answer is. */
    readonly answer: unknown;
};
/**
 * How long the app's requests must have been at rest before a fault comes on, and how long
 * that is waited for. A story's "the server is down" is an outage under an app that has loaded
 * what its screen shows; turned on at once it would land among the requests of the login
 * just done, and the story would pass or fail by which of them were through.
 */
export declare const QUIET_MS = 500;
export declare const QUIET_LIMIT_MS = 15000;
/** The operation name a GraphQL request body carries, or null for anything else. */
export declare const operationOf: (body: string) => string | null;
/** The rule a request falls under, the first that matches, or none. */
export declare const ruleOn: (rules: readonly Rule[], operation: string | null) => Rule | null;
/** Whether a connection that stays open (the live updates' socket) is cut and refused too. */
export declare const cutsConnections: (rules: readonly Rule[]) => boolean;
