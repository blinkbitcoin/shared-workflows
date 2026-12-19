import type { Reporter } from '../ports/reporter.mts';
/**
 * status.json, for tools: the scenario counts (each at its worst variant), the variant
 * counts, and one row per variant (a scenario in one namespace, `kind`).
 */
export declare const jsonReporter: () => Reporter;
