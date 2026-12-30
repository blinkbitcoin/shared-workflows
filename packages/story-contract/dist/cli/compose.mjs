import path from 'node:path';
import { defaultSelectorStrategy } from '../adapters/default-selector-strategy.mjs';
import { featureFileWriter } from '../adapters/feature-file-writer.mjs';
import { gherkinParser } from '../adapters/gherkin-parser.mjs';
import { githubMarkdownSource } from '../adapters/github-markdown-source.mjs';
import { jestStoryEmitter } from '../adapters/jest-story-emitter.mjs';
import { jsonReporter } from '../adapters/json-reporter.mjs';
import { libraryStepResolver } from '../adapters/library-step-resolver.mjs';
import { maestroYamlEmitter } from '../adapters/maestro-yaml-emitter.mjs';
import { markdownReporter } from '../adapters/markdown-reporter.mjs';
import { markdownStoriesParser } from '../adapters/markdown-stories-parser.mjs';
import { yamlOverrideStore } from '../adapters/yaml-override-store.mjs';
import { chainResolver } from '../app/chain-resolver.mjs';
import { namespaceClassifier } from '../app/namespace-setup.mjs';
import { overrideOrphans, overrideResolver } from '../app/override-resolver.mjs';
import { backgroundProblem } from '../domain/background.mjs';
import { namespaceProblem } from '../domain/classify.mjs';
import { jestOrphans } from '../domain/jest-config.mjs';
import { variantOf } from '../domain/namespaces.mjs';
import { loadAppMap, loadFixtureCatalog, loadStepLibrary, loadStringCatalog, } from './step-library.mjs';
/** The one place adapters are chosen and wired to the ports. */
export const importDeps = (config, runtime) => ({
    source: githubMarkdownSource({ ...config.source, runner: runtime.runner, fs: runtime.fs }),
    parser: markdownStoriesParser(),
    writer: featureFileWriter(),
    features: gherkinParser(),
    fs: runtime.fs,
});
export const verifyDeps = (runtime) => ({
    fs: runtime.fs,
    features: gherkinParser(),
});
const idsOf = (stories) => new Set(stories.map(({ entry }) => entry.id));
const libraryOf = async (runtime, contract, appMap) => libraryStepResolver({
    definitions: await loadStepLibrary(runtime, contract.steps),
    catalog: await loadStringCatalog(runtime, contract.strings),
    appMap,
    fixtures: await loadFixtureCatalog(runtime, contract.fixtureCatalog),
});
/**
 * The resolver chain for a contract: reviewed overrides, then the step library with the
 * app's strings and map, then the LLM resolver when one is given, which only runtime mode
 * with --llm does: compiling never calls one. Reviewed entries for no scenario of `stories`
 * are listed, never fatal.
 */
export const resolveDeps = async (runtime, contract, { stories, llm }) => {
    const overrides = await yamlOverrideStore({
        fs: runtime.fs,
        directory: contract.overrides,
    }).load();
    const appMap = await loadAppMap(runtime, contract.appMap);
    const library = await libraryOf(runtime, contract, appMap);
    const classifier = await namespaceClassifier({ fs: runtime.fs, config: contract.namespaces, appMap }, stories);
    return {
        deps: {
            resolver: chainResolver({
                override: overrideResolver(overrides),
                library,
                ...(llm === undefined ? {} : { llm }),
            }),
            platform: contract.platform,
            available: contract.available,
            noShotRules: contract.noShotRules,
            classify: classifier.classify,
            variant: variantOf(contract.namespaces),
            invalid: (scenario, classification) => backgroundProblem(scenario, contract.background, contract.namespaces) ??
                namespaceProblem(classification, contract.namespaces),
        },
        orphans: [
            ...overrideOrphans(overrides, stories),
            ...classifier.orphans,
            ...jestOrphans(contract.jest, idsOf(stories)),
        ],
    };
};
/** A path as a file in the directory names it: relative, with POSIX separators. */
const from = (directory, file) => path.relative(directory, file).split(path.sep).join('/');
const flowsFrom = (directory, { fixtureFlows }) => Object.fromEntries(Object.entries(fixtureFlows).map(([name, flow]) => [name, from(directory, flow)]));
/** The emitter of a contract's flows, which `run --runtime` uses alone. */
export const flowEmitter = (contract) => maestroYamlEmitter({
    selectors: defaultSelectorStrategy(),
    fixtureScript: from(contract.flows, contract.fixtureScript),
    fixtureFlows: flowsFrom(contract.flows, contract),
    namespaces: contract.namespaces === null ? null : { tag: contract.namespaces.tag },
    storyScript: contract.coverage === null ? null : from(contract.flows, contract.coverage.storyScript),
});
export const jestEmitter = (contract, { stories, story, lists }) => jestStoryEmitter({
    story: from(stories, story).replace(/\.tsx?$/, ''),
    fixtureFlows: flowsFrom(stories, contract),
    platform: contract.platform,
    available: contract.available,
    lists,
});
/** What a contract compiles to, each output in a directory of its own. */
export const outputsOf = (contract) => [
    { directory: contract.flows, emitter: flowEmitter(contract) },
    ...(contract.jest === null
        ? []
        : [{ directory: contract.jest.stories, emitter: jestEmitter(contract, contract.jest) }]),
];
/** pending-steps.md lists the patterns seen twice or more; status.json has every one. */
export const reporters = () => [
    jsonReporter(),
    markdownReporter({ minPatternCount: 2 }),
];
