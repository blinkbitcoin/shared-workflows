import { fail } from '../domain/errors.mjs';
import { listLines } from '../domain/text.mjs';
/*
 * Which provider answers: `auto` takes the first subscription CLI that is installed and
 * signed in, in the order given, and falls back to a pay-per-token one only when no CLI is
 * available; a name forces that provider.
 */
export const AUTO = 'auto';
const detect = async (proposer) => {
    const availability = await proposer.available();
    return {
        name: proposer.name,
        billing: proposer.billing,
        ok: availability.ok,
        reason: availability.ok ? 'available' : availability.reason,
    };
};
const describe = (detected) => listLines(detected.map((item) => `${item.name} (${item.billing}): ${item.reason}`));
const BILLING_ORDER = ['subscription', 'pay-per-token'];
const firstAvailable = (detected) => BILLING_ORDER.map((billing) => detected.find((item) => item.ok && item.billing === billing)).find((item) => item !== undefined);
export const selectProvider = async (proposers, wanted) => {
    const names = proposers.map((proposer) => proposer.name);
    if (wanted !== AUTO && !names.includes(wanted))
        fail('usage', `no provider "${wanted}"; one of: ${[AUTO, ...names].join(', ')}`);
    const detected = await Promise.all(proposers.map(detect));
    const chosen = firstAvailable(detected.filter((item) => wanted === AUTO || item.name === wanted));
    if (chosen === undefined)
        fail('llm', `no LLM provider is available for "${wanted}":\n${describe(detected)}`);
    const proposer = proposers[names.indexOf(chosen.name)];
    return { proposer, detected };
};
/** The detection as lines for the log: what was found, and which one answers. */
export const detectionLines = ({ proposer, detected }) => [
    `LLM providers detected:\n${describe(detected)}`,
    `using ${proposer.name} (${proposer.billing}, model ${proposer.model})`,
];
