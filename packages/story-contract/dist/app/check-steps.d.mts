import type { Action } from '../domain/ir.mts';
import type { ProposedStep } from '../domain/proposal.mts';
import { type ImportSource } from '../domain/proposal-module.mts';
import { type StepDefinition } from '../domain/step-definition.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { ModuleLoader } from '../ports/module-loader.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import type { TypeChecker } from '../ports/type-checker.mts';
export type StepCheckDeps = {
    readonly fs: FileSystem;
    readonly typeChecker: TypeChecker;
    readonly loader: ModuleLoader;
    /**
     * A resolver over definitions as a compile builds one: with the app's strings, its map and
     * the fixture catalog, so a step that asks for what they lack is rejected as a compile
     * would hold it pending.
     */
    readonly resolverFor: (definitions: readonly StepDefinition[]) => StepResolver;
};
export type StepModuleTarget = {
    /** The absolute path the module is written to. */
    readonly file: string;
    readonly header: readonly string[];
    readonly sources: readonly ImportSource[];
    readonly live: readonly StepDefinition[];
    /**
     * The batch's pending lines, each with the namespace of the first scenario it is pending
     * in (which picks its paths through the app map); every example must be one of them.
     */
    readonly pendingLines: ReadonlyMap<string, string | null>;
};
/** An example line, the actions it must resolve to, and the namespace it resolves in. */
export type StepCase = readonly [string, readonly Action[], string | null];
export type CheckedStep = {
    readonly step: ProposedStep;
    readonly cases: readonly StepCase[];
};
export type Rejected = {
    readonly proposal: string;
    readonly reason: string;
};
export type StepCheck = {
    readonly valid: readonly CheckedStep[];
    readonly rejected: readonly Rejected[];
    /** The module of the valid steps, or null when none is. */
    readonly module: string | null;
};
export declare const checkSteps: (deps: StepCheckDeps, target: StepModuleTarget, steps: readonly ProposedStep[]) => Promise<StepCheck>;
