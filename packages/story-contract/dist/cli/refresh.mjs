import path from 'node:path';
import { renderRefresh } from '../adapters/markdown-refresh.mjs';
import { compileFlows } from '../app/compile-flows.mjs';
import { importStories } from '../app/import-stories.mjs';
import { readStories } from '../app/read-stories.mjs';
import { freshOutcomes, refreshReport, storySnapshots } from '../app/refresh.mjs';
import { reportStatus } from '../app/report-status.mjs';
import { verifyStories } from '../app/verify-stories.mjs';
import { fail, StoryContractError } from '../domain/errors.mjs';
import { ALL_FLOWS, REPORT_FILES } from '../domain/flows.mjs';
import { LAYOUT } from '../domain/layout.mjs';
import { diffSnapshots } from '../domain/refresh.mjs';
import { toBytes, toText } from '../domain/text.mjs';
import { isEmptyDiff } from '../domain/tree.mjs';
import { flowEmitter, importDeps, reporters, resolveDeps, verifyDeps } from './compose.mjs';
import { configOf } from './config.mjs';
import { prepare } from './contract-commands.mjs';
import { reportCompile, reportStatusFiles } from './contract-report.mjs';
import { llmEnabled } from './llm.mjs';
import { classifyCommand } from './llm-classify.mjs';
import { proposeSteps } from './llm-commands.mjs';
import { reportImport, reportVerify } from './report.mjs';
/*
 * `refresh`: what to run when new stories arrive upstream, in one command. Import, verify,
 * classify and compile, report, then refresh.md: what changed since the last import, which
 * reviewed entries went stale, and which new scenarios no rule classifies. With --llm, the
 * classify and step proposers run for the added and changed scenarios only, as proposals for
 * review; nothing is accepted. With no upstream change it writes nothing.
 */
const EVERY_STORY = { area: null, id: null };
/** The stories imported before, or none for a first import. */
const storiesBefore = async (runtime, outputDir) => {
    try {
        return await readStories(verifyDeps(runtime), outputDir);
    }
    catch (error) {
        if (error instanceof StoryContractError && error.code === 'not-imported')
            return [];
        throw error;
    }
};
/** The commit imported before, or null. */
const commitBefore = async (runtime, outputDir) => {
    const bytes = await runtime.fs.read(`${outputDir}/${LAYOUT.source}`);
    return bytes === null ? null : JSON.parse(toText(bytes)).sha;
};
/** The stories as they were, classified as they were, before the import moves them. */
const snapshotBefore = async (runtime, contract, outputDir) => {
    const stories = await storiesBefore(runtime, outputDir);
    const { deps } = await resolveDeps(runtime, contract, { stories });
    return {
        sha: await commitBefore(runtime, outputDir),
        stories: storySnapshots(stories, deps.classify),
    };
};
const importLatest = async (args, runtime, loaded) => {
    const result = await importStories(importDeps(loaded.config, runtime), {
        outputDir: loaded.outputDir,
        ref: args.ref,
        defaultRef: loaded.config.source.ref,
        check: false,
        skipUnavailable: args.skipUnavailable,
        shotsLimitBytes: loaded.config.shotsLimitBytes,
    });
    reportImport(result, runtime.logger);
    return result.kind === 'skipped' ? null : result;
};
/** Compile every flow and write the reports, as `compile` and `report` do. */
const compileAndReport = async (runtime, prepared) => {
    const { contract, outcomes, orphans } = prepared;
    const compiled = await compileFlows({ fs: runtime.fs, emitter: flowEmitter(contract) }, outcomes, {
        directory: contract.flows,
        scope: ALL_FLOWS,
        check: false,
        strict: false,
        orphans,
    });
    reportCompile(compiled, contract.flows, runtime.logger);
    const reported = await reportStatus({ fs: runtime.fs, reporters: reporters() }, outcomes, {
        directory: contract.reports,
        check: false,
        orphans,
    });
    reportStatusFiles(reported, { directory: contract.reports, check: false }, runtime.logger);
    return reported.report;
};
/** With --llm: the classify and step proposers, for the added and changed scenarios only. */
const proposeFresh = async (args, runtime, { prepared, changes }) => {
    if (!llmEnabled(args, runtime))
        return;
    const fresh = { ...prepared, outcomes: freshOutcomes(prepared.outcomes, changes) };
    if (prepared.contract.namespaces !== null)
        await classifyCommand(args, runtime, fresh);
    await proposeSteps(args, runtime, fresh);
};
const refreshFile = (contract) => path.join(contract.reports, REPORT_FILES.refresh);
export const refreshCommand = async (args, runtime) => {
    if (args.check || args.area !== null || args.id !== null)
        fail('usage', 'refresh covers every story and writes; --check, --area and --id are not for it');
    const loaded = await configOf(args, runtime);
    const contract = loaded.contract ??
        fail('config', `${args.config} has no contract section, which refresh needs`);
    const before = await snapshotBefore(runtime, contract, loaded.outputDir);
    const imported = await importLatest(args, runtime, loaded);
    if (imported === null)
        return;
    reportVerify(await verifyStories(verifyDeps(runtime), loaded.outputDir), loaded.outputDir, runtime.logger);
    const prepared = await prepare(args, runtime, { filter: EVERY_STORY });
    const status = await compileAndReport(runtime, prepared);
    if (isEmptyDiff(imported.diff)) {
        runtime.logger.info(`nothing changed upstream: ${REPORT_FILES.refresh} is left as it was`);
        return;
    }
    const changes = diffSnapshots(before.stories, storySnapshots(prepared.stories, prepared.deps.classify));
    const report = refreshReport({ from: before.sha, to: imported.sha }, changes, status);
    await runtime.fs.write(refreshFile(contract), toBytes(renderRefresh(report)));
    runtime.logger.info(`wrote ${refreshFile(contract)}`);
    await proposeFresh(args, runtime, { prepared, changes });
};
