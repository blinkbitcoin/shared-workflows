import path from 'node:path';
import { renderJson } from '../domain/manifest.mjs';
import { toBytes } from '../domain/text.mjs';
export const COMPILER_OPTIONS = {
    target: 'esnext',
    lib: ['esnext'],
    module: 'preserve',
    moduleResolution: 'bundler',
    types: ['node'],
    noEmit: true,
    allowImportingTsExtensions: true,
    erasableSyntaxOnly: true,
    verbatimModuleSyntax: true,
    isolatedModules: true,
    strict: true,
    noUncheckedIndexedAccess: true,
    noImplicitReturns: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    skipLibCheck: true,
};
const DIAGNOSTIC = /^(.+?)\((\d+),\d+\): error (.+)$/;
/** tsc's `file(line,col): error TS…: message` lines, paths made absolute from `cwd`. */
export const parseDiagnostics = (output, cwd) => output.split('\n').flatMap((line) => {
    const match = DIAGNOSTIC.exec(line.trim());
    if (match === null)
        return [];
    const [, file, row, message] = match;
    return [{ file: path.resolve(cwd, file), line: Number(row), message }];
});
export const tscTypeChecker = (options) => ({
    check: async (files) => {
        const scratch = await options.fs.makeTempDir('story-contract-tsc-');
        // tsc names files relative to its working directory: the files' own, which has no
        // symlinked parent (a temp directory can: /var is /private/var on macOS).
        const cwd = path.dirname(files[0] ?? scratch);
        try {
            const config = {
                compilerOptions: { ...COMPILER_OPTIONS, typeRoots: [options.typeRoots] },
                files,
            };
            const tsconfig = `${scratch}/tsconfig.json`;
            await options.fs.write(tsconfig, toBytes(renderJson(config)));
            const args = [options.tsc, '-p', tsconfig, '--pretty', 'false'];
            const result = await options.runner.run(process.execPath, args, { cwd });
            return parseDiagnostics(`${result.stdout}\n${result.stderr}`, cwd);
        }
        finally {
            await options.fs.removeTempDir(scratch);
        }
    },
});
