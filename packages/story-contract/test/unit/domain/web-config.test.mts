import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseWebConfig } from '../../../src/domain/web-config.mts';

describe('parseWebConfig', () => {
  it('is null without the section', () => {
    assert.equal(parseWebConfig(undefined), null);
    assert.equal(parseWebConfig(null), null);
  });

  it('needs only the url', () => {
    assert.deepEqual(parseWebConfig({ url: 'http://localhost:8083' }), {
      url: 'http://localhost:8083',
      screen: { width: 390, height: 844, scale: 2, safeArea: { top: 0, bottom: 0 } },
      browser: 'chrome',
      workers: 4,
      exclusive: [],
      notDrawn: {},
    });
    assert.throws(() => parseWebConfig({}), /url/);
  });

  it('reads the rest', () => {
    const screen = { width: 360, height: 640, scale: 3, safeArea: { top: 24, bottom: 16 } };
    const exclusive = [
      { fixture: 'account', param: 'username' },
      { fixture: 'account', param: 'email', unless: { kind: 'guest' } },
    ];
    const config = parseWebConfig({
      url: 'http://localhost:1',
      screen,
      browser: 'chromium',
      workers: 0,
      exclusive,
      notDrawn: { 'map-001': 'the map is the phone’s own' },
    });
    assert.deepEqual(config?.screen, screen);
    assert.equal(config?.browser, 'chromium');
    assert.equal(config?.workers, 1);
    assert.deepEqual(config?.exclusive, [{ ...exclusive[0], unless: {} }, exclusive[1]]);
    assert.deepEqual(config?.notDrawn, { 'map-001': 'the map is the phone’s own' });
  });

  it('names the field that is wrong', () => {
    const url = 'http://localhost:1';
    for (const [fields, message] of [
      [{ screen: { width: 'wide' } }, /contract\.web\.screen\.width must be a number, not "wide"/],
      [{ workers: -1 }, /contract\.web\.workers must be a number, not -1/],
      [{ workers: 2.5 }, /contract\.web\.workers must be a whole number, not 2\.5/],
      [{ exclusive: {} }, /contract\.web\.exclusive must be a list/],
      [{ exclusive: ['account'] }, /contract\.web\.exclusive\[0\]/],
      [{ notDrawn: { 'map-001': 3 } }, /map-001/],
    ] as const)
      assert.throws(() => parseWebConfig({ url, ...fields }), message);
  });
});
