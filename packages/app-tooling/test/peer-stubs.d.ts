// Types for what the tests import that has none: the stand-ins under
// test/fixtures/stubs/ and the files of expo/jest/ that Jest loads by path.
declare module '*/stubs/register.mjs' {
  /** Maps each bare specifier to a stand-in file, or to one picked from the importer's URL. */
  export function stubModules(map: Record<string, string | ((parentUrl: string) => string)>): void;
}

declare module '*/stubs/jest-globals.mjs' {
  /** The lifecycle callbacks registered through the stand-in globals. */
  export const registered: { beforeEach: (() => unknown)[]; afterEach: (() => unknown)[] };
}

declare module '*/jest/setup-console.cjs' {
  const setup: unknown;
  export default setup;
}

declare module '*/jest/import-meta-url.cjs' {
  /** A Babel plugin, given Babel's types. */
  const plugin: (babel: { types: unknown }) => {
    name: string;
    visitor: { MemberExpression(path: unknown, state: { filename?: string }): void };
  };
  export default plugin;
}

declare module '*/commitlint/today.mjs' {
  const config: import('../src/presets/commitlint.mts').CommitlintConfig;
  export default config;
}

declare module '*/commitlint/future.mjs' {
  const config: import('../src/presets/commitlint.mts').CommitlintConfig;
  export default config;
}
