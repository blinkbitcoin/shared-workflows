// cross-fetch as a phone loads it (its dist/react-native-ponyfill.js): the phone's own fetch.
// Jest would take the library's Node build, which goes round the virtual phone's network.
const { fetch, Headers, Request, Response } = globalThis;
module.exports = Object.assign(fetch, { default: fetch, fetch, Headers, Request, Response });
