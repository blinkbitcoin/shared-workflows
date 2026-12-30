import { pickRunnable, runStatus, } from '../domain/run.mjs';
/** Not the flow's own failure, and so worth a second run: no verdict, or the device's fault. */
const isInfrastructure = (verdict) => verdict === undefined || (!verdict.passed && verdict.infrastructure);
/**
 * Runs the flows, then once more each one the device or runner failed: a failed assertion is
 * never run again, so a retry cannot hide a flow that fails on its own.
 */
const runWithRetry = async (runner, flows) => {
    const first = await runner.run(flows);
    const again = flows.filter((flow) => isInfrastructure(first.get(flow.name)));
    const second = again.length === 0 ? new Map() : await runner.run(again);
    const retried = new Set(again.map((flow) => flow.name));
    const verdict = (name) => (retried.has(name) ? second.get(name) : first.get(name));
    return { verdict, retried };
};
/**
 * Runs the variants that can run, each from the flow file `fileOf` gives its plan, and answers
 * what each came to; device-only variants are skipped unless a physical device is attached.
 */
export const runFlows = async (deps, outcomes, fileOf) => {
    const pick = pickRunnable(outcomes, await deps.probe.hasPhysicalDevice());
    deps.announce(pick);
    if (pick.run.length === 0)
        return { pick, rows: [] };
    const restore = await deps.preparer.prepare();
    try {
        const flows = pick.run.map(({ name, plan }) => ({ name, file: fileOf(plan) }));
        const { verdict, retried } = await runWithRetry(deps.runner, flows);
        return {
            pick,
            rows: pick.run.map((variant) => ({
                variant,
                status: runStatus(verdict(variant.name)),
                retried: retried.has(variant.name),
                infrastructure: isInfrastructure(verdict(variant.name)),
                artifacts: verdict(variant.name)?.artifacts ?? null,
                warnings: verdict(variant.name)?.warnings ?? [],
            })),
        };
    }
    finally {
        await restore();
    }
};
