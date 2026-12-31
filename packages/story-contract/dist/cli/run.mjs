import { importStories } from '../app/import-stories.mjs';
import { verifyStories } from '../app/verify-stories.mjs';
import { fail, StoryContractError } from '../domain/errors.mjs';
import { parseCliArgs } from './args.mjs';
import { backgroundsCommand } from './backgrounds.mjs';
import { importDeps, verifyDeps } from './compose.mjs';
import { configOf } from './config.mjs';
import { CONTRACT_COMMANDS } from './contract-commands.mjs';
import { coverageCommand } from './coverage.mjs';
import { fixturesCommand } from './fixtures.mjs';
import { LLM_COMMANDS } from './llm-commands.mjs';
import { refreshCommand } from './refresh.mjs';
import { reportImport, reportVerify } from './report.mjs';
import { USAGE } from './usage.mjs';
const importCommand = async (args, runtime) => {
    const { config, outputDir } = await configOf(args, runtime);
    const result = await importStories(importDeps(config, runtime), {
        outputDir,
        ref: args.ref,
        defaultRef: config.source.ref,
        check: args.check,
        skipUnavailable: args.skipUnavailable,
        shotsLimitBytes: config.shotsLimitBytes,
    });
    reportImport(result, runtime.logger);
};
const verifyCommand = async (args, runtime) => {
    const { outputDir } = await configOf(args, runtime);
    reportVerify(await verifyStories(verifyDeps(runtime), outputDir), outputDir, runtime.logger);
};
const COMMANDS = {
    import: importCommand,
    verify: verifyCommand,
    ...CONTRACT_COMMANDS,
    ...LLM_COMMANDS,
    refresh: refreshCommand,
    fixtures: fixturesCommand,
    coverage: coverageCommand,
    backgrounds: backgroundsCommand,
};
const EXIT_CODES = { usage: 2 };
const exitCodeFor = (error, runtime) => {
    if (error instanceof StoryContractError) {
        runtime.logger.error(error.message);
        return EXIT_CODES[error.code] ?? 1;
    }
    runtime.logger.error(String(error instanceof Error ? error.stack : error));
    return 1;
};
const execute = async (args, runtime) => {
    if (args.help) {
        runtime.logger.info(USAGE);
        return 0;
    }
    const name = args.command ?? fail('usage', USAGE);
    const command = COMMANDS[name] ?? fail('usage', `unknown command "${name}"\n\n${USAGE}`);
    await command(args, runtime);
    return 0;
};
/** Runs the CLI and answers its exit code: 0 done or skipped, 1 failed, 2 misused. */
export const runCli = async (argv, runtime) => {
    try {
        return await execute(parseCliArgs(argv), runtime);
    }
    catch (error) {
        return exitCodeFor(error, runtime);
    }
};
