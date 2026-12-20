import type { Action, PlanFixture } from './ir.mts';
/**
 * The actions with the variant's fixture run once after the launch, every compatible request
 * of it merged in; unchanged when the variant has no fixture.
 */
export declare const withSetup: (actions: readonly Action[], fixture: PlanFixture) => readonly Action[];
