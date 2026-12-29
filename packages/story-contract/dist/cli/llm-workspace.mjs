import { createRequire } from 'node:module';
import path from 'node:path';
import { libraryStepResolver } from '../adapters/library-step-resolver.mjs';
import { tscTypeChecker } from '../adapters/tsc-type-checker.mjs';
import { renderOverride, yamlOverrideStore } from '../adapters/yaml-override-store.mjs';
import { renderContext } from '../app/proposal-prompt.mjs';
import { proposedDir } from '../app/write-proposals.mjs';
import { fail } from '../domain/errors.mjs';
import { describeFixtures } from '../domain/fixture-catalog.mjs';
import { flowName } from '../domain/flows.mjs';
import { relativeSpecifier } from '../domain/paths.mjs';
import { toText } from '../domain/text.mjs';
import { LIBRARY_ROOT } from './llm.mjs';
import { loadAppMap, loadFixtureCatalog, loadStepLibrary, loadStringCatalog, } from './step-library.mjs';
/*
 * What the proposer works from, read once per run: the DSL as the library documents and types
 * it, the consumer's step library and the helper modules it imports, the app's strings and
 * map, the existing overrides and the scenarios' hashes; and the adapters that check a proposal.
 */
/** What a proposal imports the library by: its package name, as the consumer's own steps do. */
const DSL = '@blinkbitcoin/story-contract/dsl';
const TESTING = '@blinkbitcoin/story-contract/testing';
/** The built DSL, whose names a proposal may use: an installed package has no `src/`. */
export const DSL_FILE = path.join(LIBRARY_ROOT, 'dist/dsl/index.mjs');
/** The library's own documentation and types of the DSL, sent as the reference, as shipped. */
export const REFERENCE = [
    'docs/steps.md',
    'dist/dsl/actions.d.mts',
    'dist/dsl/steps.d.mts',
    'dist/domain/step-definition.d.mts',
    'dist/domain/ir.d.mts',
    'dist/domain/requirements.d.mts',
];
const STEP_MODULE = /^[^/]+\.mts$/;
const RELATIVE_IMPORT = /from\s+'(\.\.?\/[^']+)'/g;
/** The file's text. A missing one fails: sent as nothing, it would leave the model guessing. */
const readText = async (runtime, file) => toText((await runtime.fs.read(file)) ?? fail('config', `propose reads ${file}, which is missing`));
const resolveFromLibrary = createRequire(import.meta.url).resolve;
/** The directory of a package beside the library: its dependency, or the consumer's own (a peer). */
export const packageDirectory = (name, resolve = resolveFromLibrary) => {
    try {
        return path.dirname(resolve(`${name}/package.json`));
    }
    catch {
        return fail('config', `propose type-checks what a model writes, which needs ${name}: add it to the app's devDependencies`);
    }
};
const stepModules = async (runtime, directory) => {
    const files = (await runtime.fs.list(directory)).filter((file) => STEP_MODULE.test(file) && !file.endsWith('.test.mts'));
    return Promise.all(files.map(async (name) => ({ name, text: await readText(runtime, `${directory}/${name}`) })));
};
/** The consumer modules the step library imports from, as absolute paths. */
const helperFiles = (directory, modules) => [
    ...new Set(modules
        .flatMap((module) => [...module.text.matchAll(RELATIVE_IMPORT)].map((match) => match[1]))
        .map((specifier) => path.resolve(directory, specifier))),
];
const importSource = async (runtime, specifier, file) => {
    const namespace = (await runtime.loadModule(file));
    return {
        specifier,
        names: Object.keys(namespace).filter((name) => name !== 'default'),
    };
};
/** The step library, its strings and map, the shared context and what a proposal may import. */
export const loadLibrary = async (runtime, contract) => {
    const library = await stepModules(runtime, contract.steps);
    const helpers = helperFiles(contract.steps, library);
    const catalog = await loadStringCatalog(runtime, contract.strings);
    const appMap = await loadAppMap(runtime, contract.appMap);
    const fixtures = await loadFixtureCatalog(runtime, contract.fixtureCatalog);
    const sources = {
        reference: await Promise.all(REFERENCE.map(async (name) => ({
            name,
            text: await readText(runtime, path.join(LIBRARY_ROOT, name)),
        }))),
        helpers: await Promise.all(helpers.map(async (file) => ({
            name: path.basename(file),
            text: await readText(runtime, file),
        }))),
        library,
        strings: catalog.strings(),
        appMap: appMap.describe(),
        fixtures: fixtures === null ? '' : describeFixtures(fixtures),
    };
    const proposed = proposedDir(contract.steps);
    return {
        definitions: await loadStepLibrary(runtime, contract.steps),
        catalog,
        appMap,
        fixtures,
        context: renderContext(sources),
        sources: await Promise.all([
            importSource(runtime, DSL, DSL_FILE),
            ...helpers.map((file) => importSource(runtime, relativeSpecifier(proposed, file), file)),
        ]),
    };
};
export const proposeDeps = (runtime, proposer, library) => ({
    fs: runtime.fs,
    proposer,
    renderOverride,
    typeChecker: tscTypeChecker({
        runner: runtime.runner,
        fs: runtime.fs,
        tsc: path.join(packageDirectory('typescript'), 'bin/tsc'),
        typeRoots: path.dirname(packageDirectory('@types/node')),
    }),
    loader: {
        load: async (file) => (await runtime.loadFresh(file)),
    },
    resolverFor: (definitions) => libraryStepResolver({
        definitions,
        catalog: library.catalog,
        appMap: library.appMap,
        fixtures: library.fixtures,
    }),
});
export const proposeWorkspace = async (runtime, library, { contract, outputDir, stories, outcomes }) => {
    const overrides = await yamlOverrideStore({
        fs: runtime.fs,
        directory: contract.overrides,
    }).load();
    return {
        dirs: {
            steps: contract.steps,
            overrides: contract.overrides,
            testing: TESTING,
            strings: contract.strings,
            appMap: contract.appMap,
        },
        requests: {
            outputDir,
            entries: new Map(stories.map((story) => [story.entry.id, story.entry])),
            context: library.context,
        },
        sources: library.sources,
        live: library.definitions,
        catalog: library.catalog,
        fixtures: library.fixtures,
        existingOverrides: new Set(overrides.map((override) => override.file)),
        hashes: new Map(stories.flatMap(({ entry, scenarios }) => scenarios.map((scenario) => [flowName(entry.id, scenario.slug), scenario.hash]))),
        outcomes,
    };
};
