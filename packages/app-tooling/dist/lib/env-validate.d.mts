/** Names that read as a credential by their suffix. */
export declare const SECRETISH: RegExp;
/** Known credential names that the suffix rule alone would not catch. */
export declare const NEVER: Set<string>;
export declare const RESERVED: RegExp;
export declare const VALID_NAME: RegExp;
export declare const VALID_NAME_ANY_CASE: RegExp;
/**
 * Validates a flat JSON object of environment variables.
 *
 * @param {string} raw JSON text.
 * @param {string} label the input's name, used in every message.
 * @param {{allowLowerCase?: boolean}} [opts] `allowLowerCase` for env-json,
 *   whose keys reach a fastlane lane and may be lower-case by design.
 * @returns {Array<[string, string]>} key/value pairs, values stringified.
 * @throws {Error} with a message already formatted as a ::error:: annotation.
 */
export declare function validateEnvJson(raw: string, label: string, opts?: {
    allowLowerCase?: boolean;
}): Array<[string, string]>;
