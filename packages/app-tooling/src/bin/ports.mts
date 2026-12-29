#!/usr/bin/env node
// The ports of an app's local services, derived from one base.
//
//   ports            the table: each service's port, its offset and override
//   ports --sh       `export` lines for every derived value, to eval:
//                    eval "$(pnpm exec ports --sh)"
//   ports --root DIR  read DIR's app-tooling.json instead of the current directory's
//
// A Makefile's run targets eval the second form, so they work in a shell with no
// mise activated and `APP_PORT_BASE=8090 make dev` moves every service. The table
// is the family's (Metro +1, mock API +2, web preview +3) unless the `ports`
// section of app-tooling.json names another: `base`, `services` and `apiPath`.
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { ConfigError, portTable, readSection } from '../lib/config.mts';
import { isProgram } from '../lib/is-program.mts';
import { envLines, PortError, tableLines } from '../lib/ports.mts';
import { answerHelp } from '../lib/usage.mts';

const USAGE = 'usage: ports [--sh] [--root DIR]';

/** What main reads and writes, each defaulting to the process. */
export interface PortsIo {
  env?: Record<string, string | undefined>;
  cwd?: string;
  log?: (line: string) => void;
  error?: (line: string) => void;
  read?: (file: string) => string | null;
}

/** Command-line entry; returns the exit code. */
export function main(
  argv = process.argv.slice(2),
  {
    env = process.env,
    cwd = process.cwd(),
    log = console.log,
    error = console.error,
    read = (file) => {
      try {
        return readFileSync(file, 'utf8');
      } catch {
        return null;
      }
    },
  }: PortsIo = {},
): number {
  if (answerHelp(argv, import.meta.url, log)) return 0;
  let shell = false;
  let root = cwd;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--sh') shell = true;
    else if (argv[i] === '--root' && argv[i + 1]) root = path.resolve(cwd, argv[++i] as string);
    else {
      error(USAGE);
      return 2;
    }
  }
  try {
    const table = portTable(readSection(root, 'ports', read));
    // The real path: a checkout reached through a symlink keeps its own base.
    const checkout = realpathOr(root);
    log((shell ? envLines(env, table, checkout) : tableLines(env, table, checkout)).join('\n'));
    return 0;
  } catch (e) {
    if (!(e instanceof ConfigError || e instanceof PortError)) throw e;
    error(`ports: ${(e as Error).message}`);
    return 2;
  }
}

function realpathOr(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

if (isProgram(import.meta.url, process.argv[1])) process.exitCode = main();
