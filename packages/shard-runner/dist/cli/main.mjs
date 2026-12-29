#!/usr/bin/env node
import { runCli } from './run.mjs';
process.exitCode = await runCli(process.argv.slice(2));
