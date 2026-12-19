#!/usr/bin/env node
// The app stores of an integration run (scripts/integration/run.sh), joined
// to the network under every store host: App Store Connect, Google Play and
// its sign-in, and Huawei AppGallery.
//
//   stores-sink.mjs --log FILE --cert FILE --key FILE [--port N]
//
// No scenario may reach a store, so every request gets 403 over HTTPS (with
// the run's server certificate, so the client sees an answer naming the host,
// not a certificate error) and is one JSON line appended to FILE:
//
//   {"service":"stores","host":"api.appstoreconnect.apple.com","method":"GET","path":"/v1/apps","status":403}
//
// Any stores line fails the scenario, naming the host. Readiness, signals and
// exit codes are llm-stub.mjs's, whose serveFake this runs through.
import { serveFake } from './llm-stub.mjs';

export const USAGE = 'usage: stores-sink.mjs --log FILE --cert FILE --key FILE [--port N]';

/** Answer every request 403, naming HOST, the one loggedHandler logs it under. */
function refuse(request, response, host) {
  response.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
  response.end(`stores sink: ${host} is an app store, which an integration run never reaches\n`);
}

/** The whole program, resolving to its exit code once it stops. */
export function main(argv, io) {
  return serveFake(argv, io, { name: 'stores-sink', service: 'stores', usage: USAGE, handler: refuse });
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
