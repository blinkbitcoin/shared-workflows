import { i18nStringCatalog, openStringCatalog } from '../adapters/i18n-string-catalog.mts';
import { emptyAppMap, jsonAppMap } from '../adapters/json-app-map.mts';
import type { Action } from '../domain/ir.mts';
import { type Resolution } from '../domain/resolution.mts';
import type { StepDefinition } from '../domain/step-definition.mts';
import { type Step } from '../domain/story.mts';
import type { AppMap } from '../ports/app-map.mts';
import type { StringCatalog } from '../ports/string-catalog.mts';
export type { AppMap, StringCatalog };
export { emptyAppMap, i18nStringCatalog, jsonAppMap, openStringCatalog };
/** A Gherkin step line (`When I tap "Send"`) as a step. */
export declare const parseStep: (line: string) => Step;
/**
 * Lines resolve as a scenario in the namespace (`namespaces.mts`) would, which picks its paths
 * through the app map; none by default, which takes only the paths that hold for every one.
 */
export type StepTester = {
    /** The resolution of a scenario made of these lines, as compiling would get it. */
    resolve(lines: string | readonly string[], namespace?: string | null): Promise<Resolution>;
    /** The actions the lines resolve to; fails naming the steps when any is pending. */
    actions(lines: string | readonly string[], namespace?: string | null): Promise<readonly Action[]>;
};
/**
 * A tester over the definitions; the catalog defaults to one that has every text, the app map
 * to one with no screens.
 */
export declare const stepTester: (definitions: readonly StepDefinition[], catalog?: StringCatalog, appMap?: AppMap) => StepTester;
