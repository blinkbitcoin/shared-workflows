import type { PortTable } from './ports.mts';
export declare const CONFIG_FILE = "app-tooling.json";
/** The sections the file may hold, and the keys each may hold. */
export declare const SECTIONS: {
    testSiblings: string[];
    docs: string[];
    appSuites: string[];
    ports: string[];
    prebuild: string[];
    testScripts: string[];
    dependencyAge: string[];
};
/** A configuration file that is there and wrong; a program exits 2 on one. */
export declare class ConfigError extends Error {
}
/** The name of a section the file may hold. */
export type SectionName = keyof typeof SECTIONS;
/** A section as read: its keys are known, its values not yet checked. */
export type ConfigSection = Record<string, unknown>;
/** One `dependencyAge` exception, checked. */
export interface DependencyAgeException {
    name: string;
    reason: string;
    version?: string;
    until?: string;
}
/** What a prebuild assertion asserts: a key of PREBUILD_ASSERTIONS. */
export type AssertionKind = keyof typeof PREBUILD_ASSERTIONS;
export interface PrebuildAssertion {
    kind: AssertionKind;
    value: string;
    file: string | null;
    message: string | null;
}
export interface PrebuildScenario {
    name: string;
    label: string;
    env: Record<string, string>;
    assertions: PrebuildAssertion[];
}
export interface PrebuildConfig {
    exclude: string[];
    command: string[];
    scenarios: PrebuildScenario[];
}
export interface TestScriptsConfig {
    sources: string[];
    tests: string[];
}
/**
 * The section `name` of `app-tooling.json` under `root`, or null when the file
 * or the section is absent. `read(file)` returns the text or null. Throws a
 * ConfigError naming the file and what is wrong with it.
 */
export declare function readSection(root: string, name: SectionName, read: (file: string) => string | null): ConfigSection | null;
/** `value` as a list of non-empty strings, or a ConfigError naming `where`. */
export declare function stringList(value: unknown, where: string): string[];
/** `value` as an object of non-empty strings, or a ConfigError naming `where`. */
export declare function stringMap(value: unknown, where: string): Record<string, string>;
/** `value` as a port table (base, services, apiPath), or a ConfigError naming the first thing wrong. */
export declare function portTable(section: ConfigSection | null): PortTable;
/**
 * The `dependencyAge` section's exceptions, checked: a list of `{ name,
 * reason, version, until }`. `name` is a package or tool name, `*` matching
 * any run of characters (`expo-*`, `@expo/*`); `reason` says why it is held;
 * `version`, when given, holds the pin only while it is that version, so moving
 * the pin retires the exception; `until` (YYYY-MM-DD), when given, is the last
 * day it holds. None when the section is absent. A ConfigError names the first
 * thing wrong.
 */
export declare function dependencyAgeExceptions(section: ConfigSection | null): DependencyAgeException[];
/** The assertion forms a prebuild scenario holds: the key naming what is asserted, and what it asserts. */
export declare const PREBUILD_ASSERTIONS: {
    contains: string;
    absent: string;
    pattern: string;
    exists: string;
};
/**
 * The `prebuild` section checked and filled in: `{ exclude, command, scenarios }`, each scenario
 * `{ name, label, env, assertions }` and each assertion `{ kind, value, file, message }`. A ConfigError
 * names the first thing wrong, and says what the key takes.
 */
export declare function prebuildConfig(section: ConfigSection | null): PrebuildConfig;
/**
 * The `testScripts` section with its defaults: `{ sources, tests }`, the path patterns of the
 * script modules held to 100% coverage and of the test files that run them.
 */
export declare function testScriptsConfig(section: ConfigSection | null): TestScriptsConfig;
