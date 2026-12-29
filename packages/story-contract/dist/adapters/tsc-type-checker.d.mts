import type { FileSystem } from '../ports/file-system.mts';
import type { ProcessRunner } from '../ports/process-runner.mts';
import type { TypeChecker, TypeDiagnostic } from '../ports/type-checker.mts';
export type TscOptions = {
    readonly runner: ProcessRunner;
    readonly fs: FileSystem;
    /** TypeScript's `bin/tsc`, a Node script. */
    readonly tsc: string;
    /** Where @types/node is, for `node:` imports in a generated test. */
    readonly typeRoots: string;
};
export declare const COMPILER_OPTIONS: {
    readonly target: 'esnext';
    readonly lib: readonly ['esnext'];
    readonly module: 'preserve';
    readonly moduleResolution: 'bundler';
    readonly types: readonly ['node'];
    readonly noEmit: true;
    readonly allowImportingTsExtensions: true;
    readonly erasableSyntaxOnly: true;
    readonly verbatimModuleSyntax: true;
    readonly isolatedModules: true;
    readonly strict: true;
    readonly noUncheckedIndexedAccess: true;
    readonly noImplicitReturns: true;
    readonly noUnusedLocals: true;
    readonly noUnusedParameters: true;
    readonly skipLibCheck: true;
};
/** tsc's `file(line,col): error TS…: message` lines, paths made absolute from `cwd`. */
export declare const parseDiagnostics: (output: string, cwd: string) => TypeDiagnostic[];
export declare const tscTypeChecker: (options: TscOptions) => TypeChecker;
