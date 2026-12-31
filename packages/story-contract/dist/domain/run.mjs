import { variantName } from './flows.mjs';
import { categoryOf } from './requirements.mjs';
const runnable = (outcome, hasDevice) => outcome.plan !== null &&
    (outcome.status.kind === 'ready' || (hasDevice && outcome.status.kind === 'device-only'));
/** How many variants no run plays yet, by their status. */
export const heldOf = (outcomes) => {
    const held = {};
    for (const { status } of outcomes)
        held[status.kind] = (held[status.kind] ?? 0) + 1;
    return held;
};
/** The variants a run takes, given whether a physical device is attached. */
export const pickRunnable = (outcomes, hasDevice) => {
    const run = outcomes.filter((outcome) => runnable(outcome, hasDevice));
    const deviceSkipped = outcomes.filter((outcome) => !hasDevice && outcome.status.kind === 'device-only');
    const rest = outcomes.filter((outcome) => !run.includes(outcome) && !deviceSkipped.includes(outcome));
    return {
        run: run.map((outcome) => ({
            name: variantName(outcome),
            outcome,
            plan: outcome.plan,
        })),
        deviceSkipped,
        held: heldOf(rest),
    };
};
/** The physical-device requirements of the skipped variants, each with how many need it. */
const deviceNeeds = (skipped) => {
    const totals = new Map();
    const kinds = skipped.flatMap((outcome) => outcome.plan?.requirements ?? []);
    for (const { kind } of kinds)
        if (categoryOf(kind) === 'physical-device')
            totals.set(kind, (totals.get(kind) ?? 0) + 1);
    return [...totals].map(([kind, total]) => `${kind} ${total}`).join(', ');
};
/** The loud warning for device-only variants skipped, or null when none were. */
export const deviceWarning = (skipped) => skipped.length === 0
    ? null
    : `WARNING: ${skipped.length} device-only variant(s) skipped, no physical device attached ` +
        `(${deviceNeeds(skipped)}); they never count as green: ${skipped.map(variantName).join(', ')}`;
/** A variant's run status from its verdict; a flow the runner did not report is red. */
export const runStatus = (verdict) => verdict === undefined
    ? { kind: 'red', reason: 'the runner reported nothing for this flow' }
    : verdict.passed
        ? { kind: 'green', reason: '' }
        : { kind: 'red', reason: verdict.message };
