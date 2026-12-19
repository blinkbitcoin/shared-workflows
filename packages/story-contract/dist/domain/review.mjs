/*
 * Reviewed data pinned to a scenario's hash (a namespace overlay entry, an override) goes
 * stale when the scenario changes upstream. That never fails a compile: the scenario's
 * variants are `needs-review`, with no flow, until someone reviews the entry again and
 * updates its hash. An entry for a scenario that is gone is listed the same way.
 */
export const staleReason = (stale) => `${stale.entry} was reviewed against ${stale.was}, but the scenario is now ${stale.now}: review it again and update its hash`;
export const orphanReason = (orphan) => `${orphan.entry} is for no scenario (renamed or removed upstream?): review it, then move or delete it`;
