import path from 'node:path';
import { defaultSelectorStrategy } from '../adapters/default-selector-strategy.mts';
import { featureFileWriter } from '../adapters/feature-file-writer.mts';
import { gherkinParser } from '../adapters/gherkin-parser.mts';
import { githubMarkdownSource } from '../adapters/github-markdown-source.mts';
import { jestStoryEmitter } from '../adapters/jest-story-emitter.mts';
import { jsonReporter } from '../adapters/json-reporter.mts';
import { libraryStepResolver } from '../adapters/library-step-resolver.mts';
import { maestroYamlEmitter } from '../adapters/maestro-yaml-emitter.mts';
import { markdownReporter } from '../adapters/markdown-reporter.mts';
import { markdownStoriesParser } from '../adapters/markdown-stories-parser.mts';
import { yamlOverrideStore } from '../adapters/yaml-override-store.mts';
import { chainResolver } from '../app/chain-resolver.mts';
import type { ImportDeps } from '../app/import-stories.mts';
import { namespaceClassifier } from '../app/namespace-setup.mts';
import { overrideOrphans, overrideResolver } from '../app/override-resolver.mts';
import type { StoryScenarios } from '../app/read-stories.mts';
import type { ResolveDeps } from '../app/resolve-plans.mts';
import type { VerifyDeps } from '../app/verify-stories.mts';
import { backgroundProblem } from '../domain/background.mts';
import { namespaceProblem } from '../domain/classify.mts';
import type { ImportConfig } from '../domain/config.mts';
import type { ContractConfig } from '../domain/contract-config.mts';
import { type JestConfig, jestOrphans } from '../domain/jest-config.mts';
import { variantOf } from '../domain/namespaces.mts';
import type { Orphan } from '../domain/review.mts';
import type { Emitter } from '../ports/emitter.mts';
import type { Reporter } from '../ports/reporter.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import type { Runtime } from './runtime.mts';
import {
  loadAppMap,
  loadFixtureCatalog,
  loadStepLibrary,
  loadStringCatalog,
} from './step-library.mts';

/** The one place adapters are chosen and wired to the ports. */
export const importDeps = (config: ImportConfig, runtime: Runtime): ImportDeps => ({
  source: githubMarkdownSource({ ...config.source, runner: runtime.runner, fs: runtime.fs }),
  parser: markdownStoriesParser(),
  writer: featureFileWriter(),
  features: gherkinParser(),
  fs: runtime.fs,
});

export const verifyDeps = (runtime: Runtime): VerifyDeps => ({
  fs: runtime.fs,
  features: gherkinParser(),
});

export type ResolveSetup = {
  readonly deps: ResolveDeps;
  /** Reviewed entries (overrides, overlay entries, the Jest lists') for none of `stories`. */
  readonly orphans: readonly Orphan[];
};

const idsOf = (stories: readonly StoryScenarios[]): ReadonlySet<string> =>
  new Set(stories.map(({ entry }) => entry.id));

const libraryOf = async (
  runtime: Runtime,
  contract: ContractConfig,
  appMap: Awaited<ReturnType<typeof loadAppMap>>,
): Promise<StepResolver> =>
  libraryStepResolver({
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
export const resolveDeps = async (
  runtime: Runtime,
  contract: ContractConfig,
  { stories, llm }: { readonly stories: readonly StoryScenarios[]; readonly llm?: StepResolver },
): Promise<ResolveSetup> => {
  const overrides = await yamlOverrideStore({
    fs: runtime.fs,
    directory: contract.overrides,
  }).load();
  const appMap = await loadAppMap(runtime, contract.appMap);
  const library = await libraryOf(runtime, contract, appMap);
  const classifier = await namespaceClassifier(
    { fs: runtime.fs, config: contract.namespaces, appMap },
    stories,
  );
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
      invalid: (scenario, classification) =>
        backgroundProblem(scenario, contract.background, contract.namespaces) ??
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
const from = (directory: string, file: string): string =>
  path.relative(directory, file).split(path.sep).join('/');

const flowsFrom = (directory: string, { fixtureFlows }: ContractConfig): Record<string, string> =>
  Object.fromEntries(
    Object.entries(fixtureFlows).map(([name, flow]) => [name, from(directory, flow)]),
  );

/** The emitter of a contract's flows, which `run --runtime` uses alone. */
export const flowEmitter = (contract: ContractConfig): Emitter =>
  maestroYamlEmitter({
    selectors: defaultSelectorStrategy(),
    fixtureScript: from(contract.flows, contract.fixtureScript),
    fixtureFlows: flowsFrom(contract.flows, contract),
    namespaces: contract.namespaces === null ? null : { tag: contract.namespaces.tag },
    storyScript:
      contract.coverage === null ? null : from(contract.flows, contract.coverage.storyScript),
  });

export const jestEmitter = (
  contract: ContractConfig,
  { stories, story, lists }: JestConfig,
): Emitter =>
  jestStoryEmitter({
    story: from(stories, story).replace(/\.tsx?$/, ''),
    fixtureFlows: flowsFrom(stories, contract),
    platform: contract.platform,
    available: contract.available,
    lists,
  });

export type Output = { readonly directory: string; readonly emitter: Emitter };

/** What a contract compiles to, each output in a directory of its own. */
export const outputsOf = (contract: ContractConfig): Output[] => [
  { directory: contract.flows, emitter: flowEmitter(contract) },
  ...(contract.jest === null
    ? []
    : [{ directory: contract.jest.stories, emitter: jestEmitter(contract, contract.jest) }]),
];

/** pending-steps.md lists the patterns seen twice or more; status.json has every one. */
export const reporters = (): Reporter[] => [
  jsonReporter(),
  markdownReporter({ minPatternCount: 2 }),
];
