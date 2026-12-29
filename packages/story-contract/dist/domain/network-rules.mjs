/*
 * Network faults: what a story may break between the app and the backend under test, with
 * no code in the app. One set of rules, applied in two places that must agree: the Jest
 * runner's virtual phone applies them to the app's requests in process, and the story proxy
 * (adapters/story-proxy.mts) applies them in front of the backend for an app on an emulator.
 *
 * A request is told apart by its GraphQL operation name, which the app sends with every
 * request, also when it sends a hash in place of the query's text. So a rule can say which
 * requests, never which fields.
 */
/**
 * How long the app's requests must have been at rest before a fault comes on, and how long
 * that is waited for. A story's "the server is down" is an outage under an app that has loaded
 * what its screen shows; turned on at once it would land among the requests of the login
 * just done, and the story would pass or fail by which of them were through.
 */
export const QUIET_MS = 500;
export const QUIET_LIMIT_MS = 15_000;
/** The operation name a GraphQL request body carries, or null for anything else. */
export const operationOf = (body) => {
    try {
        const name = JSON.parse(body)?.operationName;
        return typeof name === 'string' ? name : null;
    }
    catch {
        return null;
    }
};
/** The rule a request falls under, the first that matches, or none. */
export const ruleOn = (rules, operation) => rules.find((rule) => !rule.operations || (operation !== null && rule.operations.includes(operation))) ?? null;
/** Whether a connection that stays open (the live updates' socket) is cut and refused too. */
export const cutsConnections = (rules) => rules.some((rule) => !rule.operations && rule.effect === 'refuse');
