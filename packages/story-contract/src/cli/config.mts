import path from 'node:path';
import { type ImportConfig, parseImportConfig } from '../domain/config.mts';
import { type ContractConfig, parseContractConfig } from '../domain/contract-config.mts';
import type { CoverageConfig } from '../domain/coverage-config.mts';
import { fail } from '../domain/errors.mts';
import type { CliArgs } from './args.mts';
import type { Runtime } from './runtime.mts';
import { USAGE } from './usage.mts';

export type LoadedConfig = {
  readonly config: ImportConfig;
  readonly outputDir: string;
  /** The `contract` section with its paths made absolute, or null when there is none. */
  readonly contract: ContractConfig | null;
  /** The config module's directory, which its relative paths start from. */
  readonly base: string;
};

/** A module's default export; a module that does not load is a config error naming it. */
export const loadDefault = async (runtime: Runtime, file: string): Promise<unknown> => {
  try {
    return ((await runtime.loadModule(file)) as { default?: unknown }).default;
  } catch (error) {
    return fail('config', `cannot load ${file}: ${(error as Error).message}`);
  }
};

type At = (relative: string) => string;
const orNull = (at: At, relative: string | null) => (relative === null ? null : at(relative));

const absoluteCoverage = (at: At, coverage: CoverageConfig) => {
  return {
    ...coverage,
    root: at(coverage.root),
    storyScript: at(coverage.storyScript),
    raw: at(coverage.raw),
    out: at(coverage.out),
    decisions: at(coverage.decisions),
    jest: orNull(at, coverage.jest),
    knip: orNull(at, coverage.knip),
  };
};

const absolute = (base: string, contract: ContractConfig): ContractConfig => {
  const at = (relative: string): string => path.resolve(base, relative);
  const { jest } = contract;
  return {
    ...contract,
    steps: at(contract.steps),
    strings: orNull(at, contract.strings),
    appMap: orNull(at, contract.appMap),
    overrides: at(contract.overrides),
    reports: at(contract.reports),
    flows: at(contract.flows),
    fixtureScript: at(contract.fixtureScript),
    fixtures: orNull(at, contract.fixtures),
    fixtureCatalog: orNull(at, contract.fixtureCatalog),
    declinedPatterns: orNull(at, contract.declinedPatterns),
    fixtureFlows: Object.fromEntries(
      Object.entries(contract.fixtureFlows).map(([name, flow]) => [name, at(flow)]),
    ),
    llmCache: at(contract.llmCache),
    coverage: contract.coverage === null ? null : absoluteCoverage(at, contract.coverage),
    jest: jest && {
      ...jest,
      stories: at(jest.stories),
      story: at(jest.story),
      config: orNull(at, jest.config),
    },
    namespaces:
      contract.namespaces === null
        ? null
        : { ...contract.namespaces, overrides: at(contract.namespaces.overrides) },
  };
};

/** Loads the consumer's config module; the paths in it are relative to the module. */
export const loadConfig = async (runtime: Runtime, configPath: string): Promise<LoadedConfig> => {
  const file = path.resolve(runtime.cwd, configPath);
  const raw = await loadDefault(runtime, file);
  const config = parseImportConfig(raw);
  const base = path.dirname(file);
  const contract = (raw as { contract?: unknown }).contract;
  return {
    config,
    base,
    outputDir: path.resolve(base, config.outputDir),
    contract: contract === undefined ? null : absolute(base, parseContractConfig(contract)),
  };
};

/** The config `--config` names; every command but help needs one. */
export const configOf = (args: CliArgs, runtime: Runtime): Promise<LoadedConfig> =>
  loadConfig(
    runtime,
    args.config ?? fail('usage', `${args.command} needs --config <path>\n\n${USAGE}`),
  );
