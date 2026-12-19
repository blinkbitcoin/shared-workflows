import { type FixtureCatalog } from '../domain/fixture-catalog.mts';
import { effectiveKeywords, type StepDefinition } from '../domain/step-definition.mts';
import type { AppMap } from '../ports/app-map.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import type { StringCatalog } from '../ports/string-catalog.mts';
export type LibraryOptions = {
    readonly definitions: readonly StepDefinition[];
    readonly catalog: StringCatalog;
    /** The screens `navigateTo` reaches; without one, every navigation is declined. */
    readonly appMap?: AppMap;
    /**
     * What the consumer's fixtures make: a step asking for anything else is pending, not a
     * flow that fails at the fixture service. Without one, fixture requests are not checked.
     */
    readonly fixtures?: FixtureCatalog | null;
};
export { effectiveKeywords };
export declare const libraryStepResolver: ({ definitions, catalog, appMap, fixtures, }: LibraryOptions) => StepResolver;
