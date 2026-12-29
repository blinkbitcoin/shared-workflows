// A page of jsdom's, with what every browser has and jsdom leaves out, from Node.
const { TestEnvironment } = require('jest-environment-jsdom');

module.exports = class Page extends TestEnvironment {
  async setup() {
    await super.setup();
    const { fetch, Request, Response, Headers, TextEncoder, TextDecoder } = globalThis;
    Object.assign(this.global, { fetch, Request, Response, Headers, TextEncoder, TextDecoder });
    // Of one kind with what Node's own functions give and take.
    this.global.Uint8Array = globalThis.Uint8Array;
    Object.defineProperty(this.global, 'crypto', { value: globalThis.crypto });
    // Said once, so that React does not say in every test that it is missing.
    this.global.IS_REACT_ACT_ENVIRONMENT = true;
  }
};
