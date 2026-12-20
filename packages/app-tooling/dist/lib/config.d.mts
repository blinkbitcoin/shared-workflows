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
/**
 * The section `name` of `app-tooling.json` under `root`, or null when the file
 * or the section is absent. `read(file)` returns the text or null. Throws a
 * ConfigError naming the file and what is wrong with it.
 */
export declare function readSection(root: any, name: any, read: any): any;
/** `value` as a list of non-empty strings, or a ConfigError naming `where`. */
export declare function stringList(value: any, where: any): any[];
/** `value` as an object of non-empty strings, or a ConfigError naming `where`. */
export declare function stringMap(value: any, where: any): any;
/** `value` as a port table (base, services, apiPath), or a ConfigError naming the first thing wrong. */
export declare function portTable(section: any): {
    base: any;
    apiPath: any;
    services: any;
};
/**
 * The `dependencyAge` section's exceptions, checked: a list of `{ name,
 * reason, version, until }`. `name` is a package or tool name, `*` matching
 * any run of characters (`expo-*`, `@expo/*`); `reason` says why it is held;
 * `version`, when given, holds the pin only while it is that version, so moving
 * the pin retires the exception; `until` (YYYY-MM-DD), when given, is the last
 * day it holds. None when the section is absent. A ConfigError names the first
 * thing wrong.
 */
export declare function dependencyAgeExceptions(section: any): any;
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
export declare function prebuildConfig(section: any): {
    exclude: any[];
    command: any[];
    scenarios: {
        name: string;
        label: any;
        env: any;
        assertions: any;
    }[];
};
/**
 * The `testScripts` section with its defaults: `{ sources, tests }`, the path patterns of the
 * script modules held to 100% coverage and of the test files that run them.
 */
export declare function testScriptsConfig(section: any): {
    sources: any[];
    tests: any[];
};
