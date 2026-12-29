import type { ProposeDeps, ProposeWorkspace } from '../app/propose-steps.mts';
import type { StoryScenarios } from '../app/read-stories.mts';
import type { ContractConfig } from '../domain/contract-config.mts';
import { type FixtureCatalog } from '../domain/fixture-catalog.mts';
import type { ImportSource } from '../domain/proposal-module.mts';
import type { ScenarioOutcome } from '../domain/report.mts';
import type { StepDefinition } from '../domain/step-definition.mts';
import type { AppMap } from '../ports/app-map.mts';
import type { LlmProposer } from '../ports/llm-proposer.mts';
import type { StringCatalog } from '../ports/string-catalog.mts';
import type { Runtime } from './runtime.mts';
/** The built DSL, whose names a proposal may use: an installed package has no `src/`. */
export declare const DSL_FILE: string;
/** The library's own documentation and types of the DSL, sent as the reference, as shipped. */
export declare const REFERENCE: string[];
/** The directory of a package beside the library: its dependency, or the consumer's own (a peer). */
export declare const packageDirectory: (name: string, resolve?: (id: string) => string) => string;
export type Library = {
    readonly definitions: readonly StepDefinition[];
    readonly catalog: StringCatalog;
    readonly appMap: AppMap;
    /** What the consumer's fixtures make, or null when it keeps no catalog. */
    readonly fixtures: FixtureCatalog | null;
    readonly context: string;
    readonly sources: readonly ImportSource[];
};
/** The step library, its strings and map, the shared context and what a proposal may import. */
export declare const loadLibrary: (runtime: Runtime, contract: ContractConfig) => Promise<Library>;
export declare const proposeDeps: (runtime: Runtime, proposer: LlmProposer, library: Library) => ProposeDeps;
export type WorkspaceInput = {
    readonly contract: ContractConfig;
    readonly outputDir: string;
    readonly stories: readonly StoryScenarios[];
    readonly outcomes: readonly ScenarioOutcome[];
};
export declare const proposeWorkspace: (runtime: Runtime, library: Library, { contract, outputDir, stories, outcomes }: WorkspaceInput) => Promise<ProposeWorkspace>;
