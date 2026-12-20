#!/usr/bin/env node
// The AI provider of an integration run (scripts/integration/run.sh), joined
// to the network as api.openai.com and api.anthropic.com.
//
//   llm-stub.mjs --log FILE --cert FILE --key FILE [--port N]
//
// It serves the store notes generator's stand-in model
// (packages/app-tooling/dist/lib/openai-stub.mjs) over HTTPS with the run's server
// certificate, so the store notes generator and the security review reach it
// at the provider's real address. A request to `/v1/messages` gets an
// Anthropic Messages answer, any other a chat completions one, and both carry
// the same fixed note: a JSON object with an empty `findings` list, which the
// security review accepts as a review with no findings, and NOTE under each
// locale the store notes request names on its `Locales:` line, which the store
// notes rewrite accepts as every locale's notes.
//
// Each request is one JSON line appended to FILE:
//
//   {"service":"llm","host":"api.openai.com","method":"POST","path":"/v1/chat/completions","status":200}
//
// Once listening it prints `ready port=N service=llm` on stdout (run.sh waits
// for it), and it stops on SIGTERM or SIGINT, exiting 0. Exit 2 is a usage
// error, 1 a certificate it cannot read or a port it cannot listen on.
//
// serveFake is the program around it, shared with stores-sink.mjs.
import { appendFileSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { parseArgs } from 'node:util';
import { stubHandler } from '../../packages/app-tooling/dist/lib/openai-stub.mjs';
import { NO_NAME } from './resolver-sink.mjs';

export const USAGE = 'usage: llm-stub.mjs --log FILE --cert FILE --key FILE [--port N]';

/** The note every requested locale gets. */
export const NOTE = 'Notes written by the integration test model.';

/** The locales the last user turn of BODY names on its `Locales:` line, or none. */
export function requestedLocales(body) {
  const user = body.messages?.findLast((message) => message.role === 'user')?.content;
  const line = typeof user === 'string' ? /^Locales: (.*)$/m.exec(user) : null;
  return line ? line[1].split(',').map((locale) => locale.trim()) : [];
}

/** The fixed answer to BODY: no findings, and NOTE for every locale it asks for. */
export function fixedAnswer(body) {
  return JSON.stringify({ findings: [], ...Object.fromEntries(requestedLocales(body).map((locale) => [locale, NOTE])) });
}

/**
 * HANDLER, with one `{ service: SERVICE, host, method, path, status }` entry
 * passed to LOG as each response finishes: the host from the Host header,
 * without its port and in lower case, or NO_NAME without one. HANDLER gets
 * that host as its third argument.
 *
 * A HANDLER that throws, or returns a promise that rejects, fails that one
 * request, never the fake: it is answered 500 naming the error, or, when its
 * headers already went out, its connection is ended, and either way its entry
 * carries `outcome: 'error'` and the `reason`, which assert-run counts.
 */
export function loggedHandler(service, handler, log) {
  return (request, response) => {
    const host = (request.headers.host ?? '').replace(/:\d+$/, '').toLowerCase() || NO_NAME;
    const entry = () => ({ service, host, method: request.method, path: request.url, status: response.statusCode });
    let failure = {};
    response.on('finish', () => {
      log({ ...entry(), ...failure });
    });
    // The executor runs HANDLER at once, and turns a throw into a rejection.
    new Promise((resolve) => {
      resolve(handler(request, response, host));
    })
      .catch((error) => {
        failure = { outcome: 'error', reason: error.message };
        if (response.headersSent) {
          // No status is left to give: the connection ends, and no finish logs it.
          response.destroy();
          log({ ...entry(), ...failure });
          return;
        }
        response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        response.end(`the fake ${service} failed: ${error.message}\n`);
      })
      // The log itself failing never takes the fake down with it.
      .catch(() => response.destroy());
  };
}

/**
 * A promise that resolves on the first SIGTERM or SIGINT SIGNALS emits. Made
 * before the ready line goes out: a stop sent the moment a caller reads it
 * would otherwise find no listener, and the default action kills the process.
 */
function whenSignalled(signals) {
  return new Promise((resolve) => {
    signals.once('SIGTERM', resolve);
    signals.once('SIGINT', resolve);
  });
}

/** Start SERVER on PORT on every interface; rejects with the listen error. */
function listenOn(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', resolve);
  });
}

/**
 * An HTTPS fake program, resolving to its exit code once it stops: ARGV is
 * `--log FILE --cert FILE --key FILE [--port N]` (443 by default), HANDLER
 * answers each request, logged as SERVICE (loggedHandler), and NAME and USAGE
 * head its errors. Its streams, the log writer, the stop signal and LISTEN
 * arrive as arguments, so the tests reach every path in-process.
 */
export async function serveFake(
  argv,
  { stdout = process.stdout, stderr = process.stderr, append = appendFileSync, stopped, signals = process } = {},
  { name, service, usage, handler, listen = listenOn },
) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: { log: { type: 'string' }, cert: { type: 'string' }, key: { type: 'string' }, port: { type: 'string', default: '443' } },
    }));
  } catch (error) {
    stderr.write(`${error.message}\n${usage}\n`);
    return 2;
  }
  const port = /^\d+$/.test(values.port) && Number(values.port) <= 65535 ? Number(values.port) : null;
  if (!values.log || !values.cert || !values.key || port === null) {
    stderr.write(`${usage}\n`);
    return 2;
  }
  const file = values.log;
  let server;
  try {
    const log = (entry) => append(file, `${JSON.stringify(entry)}\n`);
    server = https.createServer({ cert: readFileSync(values.cert), key: readFileSync(values.key) }, loggedHandler(service, handler, log));
  } catch (error) {
    stderr.write(`${name}: ${error.message}\n`);
    return 1;
  }
  try {
    await listen(server, port);
  } catch (error) {
    stderr.write(`${name}: could not listen on port ${port}: ${error.message}\n`);
    return 1;
  }
  const stop = stopped ?? whenSignalled(signals);
  stdout.write(`ready port=${server.address().port} service=${service}\n`);
  await stop;
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return 0;
}

/** The whole program: serveFake answering with the fixed note. */
export function main(argv, io) {
  return serveFake(argv, io, {
    name: 'llm-stub',
    service: 'llm',
    usage: USAGE,
    handler: stubHandler((body) => ({ status: 200, content: fixedAnswer(body) })),
  });
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
