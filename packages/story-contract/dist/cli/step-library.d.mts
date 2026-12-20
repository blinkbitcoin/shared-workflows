import { type Declined } from '../domain/declined.mts';
import { type FixtureCatalog } from '../domain/fixture-catalog.mts';
import { type StepDefinition } from '../domain/step-definition.mts';
import type { AppMap } from '../ports/app-map.mts';
import type { StringCatalog } from '../ports/string-catalog.mts';
import type { Runtime } from './runtime.mts';
/**
 * Every step module directly in the directory (tests and subdirectories aside, so proposals
 * under `proposed/` stay out), in name order, as one list of steps.
 */
export declare const loadStepLibrary: (runtime: Runtime, directory: string) => Promise<StepDefinition[]>;
/** The app's strings from the configured module, or a catalog that has every text. */
export declare const loadStringCatalog: (runtime: Runtime, file: string | null) => Promise<StringCatalog>;
/** The app map from the configured module, or one with no screens. */
export declare const loadAppMap: (runtime: Runtime, file: string | null) => Promise<AppMap>;
/** What the consumer's fixtures make, from the configured catalog module; null for none. */
export declare const loadFixtureCatalog: (runtime: Runtime, file: string | null) => Promise<FixtureCatalog | null>;
/** The patterns a reviewer declined, from the configured JSON file; none without one. */
export declare const loadDeclined: (runtime: Runtime, file: string | null) => Promise<Declined>;
