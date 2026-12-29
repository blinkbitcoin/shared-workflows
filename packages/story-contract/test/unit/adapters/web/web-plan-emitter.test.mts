import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { webPlanEmitter } from '../../../../src/adapters/web/web-plan-emitter.mts';
import { toText } from '../../../../src/domain/text.mts';
import { planOf } from '../../../support/web-plan.mts';

describe('webPlanEmitter', () => {
  it('writes each plan as JSON, under its namespace and area', () => {
    const plan = planOf([{ kind: 'back' }]);
    const [file] = webPlanEmitter().emit([plan]);
    assert.equal(file?.path, 'send/send-001--pay.json');
    assert.deepEqual(JSON.parse(toText(file?.bytes as Uint8Array)), plan);
  });

  it('owns the plans it writes and nothing else', () => {
    const { owns } = webPlanEmitter();
    assert.equal(owns('custodial/send/send-001--pay.json'), true);
    assert.equal(owns('send/send-001--pay.json'), true);
    assert.equal(owns('send/send-001--pay.yaml'), false);
  });
});
