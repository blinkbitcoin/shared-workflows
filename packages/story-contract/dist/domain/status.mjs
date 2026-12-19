import { categoryOf, nameOf } from './requirements.mjs';
/** What a requirement of each category makes of a resolved scenario on the target platform. */
const CATEGORY_STATUS = {
    'physical-device': () => 'device-only',
    backend: () => 'blocked',
    credentials: () => 'blocked',
    platform: (name, platform) => (name === platform ? null : 'blocked'),
};
/** Blocked wins over device-only: a real device does not bring a missing backend. */
const RANK = ['blocked', 'device-only'];
/**
 * The status of a resolved scenario: ready, or held by its requirements (named in the reason).
 * A requirement the consumer says its setup has (`contract.available`) holds nothing.
 */
export const resolvedStatus = (requirements, platform, available = new Set()) => {
    const held = requirements.map((requirement) => ({
        kind: requirement.kind,
        status: available.has(requirement.kind)
            ? null
            : CATEGORY_STATUS[categoryOf(requirement.kind)](nameOf(requirement.kind), platform),
    }));
    const worst = RANK.find((status) => held.some((item) => item.status === status));
    if (worst === undefined)
        return { kind: 'ready', reason: '' };
    const kinds = held.filter((item) => item.status === worst).map((item) => item.kind);
    return { kind: worst, reason: `needs ${kinds.join(', ')}` };
};
