import { sameBytes } from './text.mjs';
/**
 * Compares the planned files with the owned files already on disk: a planned file that is
 * missing or different is changed, an owned file the plan no longer has is removed.
 */
export const diffTree = (planned, existing) => {
    const plannedPaths = new Set(planned.map((file) => file.path));
    const differs = (file) => {
        const current = existing.get(file.path);
        return current === undefined || !sameBytes(current, file.bytes);
    };
    return {
        changed: planned.filter(differs),
        removed: [...existing.keys()].filter((path) => !plannedPaths.has(path)).toSorted(),
    };
};
export const isEmptyDiff = (diff) => diff.changed.length === 0 && diff.removed.length === 0;
