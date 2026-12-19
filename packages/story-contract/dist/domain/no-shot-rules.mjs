export const noShotRequirements = (noShot, rules) => {
    if (noShot === null)
        return [];
    const reason = noShot.reason.toLowerCase();
    return rules
        .filter((rule) => reason.includes(rule.match.toLowerCase()))
        .map((rule) => ({ kind: rule.requires, reason: `no_shots.json mentions "${rule.match}"` }));
};
