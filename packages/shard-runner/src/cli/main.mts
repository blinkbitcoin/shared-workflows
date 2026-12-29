#!/usr/bin/env node
import { runCli } from './run.mts';

process.exitCode = await runCli(process.argv.slice(2));
