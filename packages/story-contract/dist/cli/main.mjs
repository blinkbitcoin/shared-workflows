#!/usr/bin/env node
import { runCli } from './run.mjs';
import { nodeRuntime } from './runtime.mjs';
process.exitCode = await runCli(process.argv.slice(2), nodeRuntime());
