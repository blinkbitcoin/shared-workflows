import { flowStem } from '../../domain/flows.mts';
import { toBytes } from '../../domain/text.mts';
import type { Emitter } from '../../ports/emitter.mts';

/*
 * Plans as the files a run in a browser plays: the plan itself, as JSON. They are written to a
 * scratch directory for one run and never committed: the plans are the same ones the Maestro
 * flows are written from, so there is nothing in them to review twice.
 */

const FLOW = /^(?:[a-z0-9-]+\/)?[a-z0-9-]+\/[^/]+\.json$/;

export const webPlanEmitter = (): Emitter => ({
  emit: (plans) =>
    plans.map((plan) => ({
      path: `${flowStem(plan)}.json`,
      bytes: toBytes(`${JSON.stringify(plan, null, 2)}\n`),
    })),
  owns: (path) => FLOW.test(path),
});
