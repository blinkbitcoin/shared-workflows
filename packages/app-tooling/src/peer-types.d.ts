// What this repository type-checks against for the peers an app installs and
// this package does not: only the parts the presets write. It is never emitted,
// so the built declarations still import each type from the peer itself, and an
// app gets the peer's full type.
declare module 'jest' {
  /** Jest's configuration, as far as the preset writes it. */
  export interface Config {
    projects?: {
      displayName?: string;
      preset?: string;
      testEnvironment?: string;
      testTimeout?: number;
      setupFiles?: string[];
      setupFilesAfterEnv?: string[];
      moduleNameMapper?: Record<string, string>;
      fakeTimers?: { doNotFake?: string[] };
      transform?: Record<string, string | [string, Record<string, unknown>]>;
      transformIgnorePatterns?: string[];
      testMatch?: string[];
      testPathIgnorePatterns?: string[];
      modulePathIgnorePatterns?: string[];
      coveragePathIgnorePatterns?: string[];
    }[];
    collectCoverageFrom?: string[];
    coverageReporters?: string[];
    coverageThreshold?: { global: Record<string, number> };
  }
}

declare module '@playwright/test' {
  /** A server Playwright starts before the suite. */
  interface WebServer {
    command: string;
    url?: string;
    reuseExistingServer?: boolean;
    timeout?: number;
    stdout?: 'pipe' | 'ignore';
  }

  /** Playwright's configuration, as far as the preset writes it. */
  export interface PlaywrightTestConfig {
    testDir?: string;
    timeout?: number;
    use?: { baseURL?: string };
    webServer?: WebServer | WebServer[];
  }
}
