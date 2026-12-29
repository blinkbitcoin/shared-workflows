// A local stand-in for an OpenAI-compatible chat completions endpoint, for the
// tests that run the store notes generator with a model: the store-notes app
// suite and the chain test in this repository. Point OPENAI_BASE_URL at
// `baseUrl` and every request is recorded and answered by `reply`.
//
// The same handler answers the isolated integration run as both providers
// (scripts/integration/llm-stub.mjs): a request to a path ending in
// `/messages` gets the smallest Anthropic Messages answer llm-anthropic.mts
// reads, every other path the chat completions answer llm-openai.mts reads.
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A parsed request body: a chat completions or Messages request. */
export interface StubRequestBody {
  messages?: { role?: string; content?: string }[];
  [field: string]: unknown;
}

/** One request the stub received. */
export interface StubRequest {
  url: string | undefined;
  body: StubRequestBody;
}

/** How the stub answers a request: the HTTP status and the assistant's message. */
export type StubReply = (body: StubRequestBody) => { status: number; content: string };

/** A started stub. */
export interface OpenAiStub {
  requests: StubRequest[];
  baseUrl: string;
  close(): Promise<unknown>;
}

/** The answer body for CONTENT, in the shape the provider at URL's path answers in. */
function answerBody(url: string, content: string) {
  if ((url.split('?')[0] as string).endsWith('/messages')) {
    return { type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: content }] };
  }
  return { choices: [{ message: { content } }] };
}

/**
 * The stub's request handler, for any node:http or node:https server.
 * `reply(body)` gets each parsed request body and returns `{ status, content }`:
 * the HTTP status and the assistant message's content. Each request is pushed
 * onto REQUESTS as `{ url, body }`; a body that is not JSON gets 400 and is
 * neither recorded nor passed to `reply`.
 */
export function stubHandler(reply: StubReply, requests: StubRequest[] = []): RequestListener {
  return (request, response) => {
    let text = '';
    request.on('data', (chunk) => {
      text += chunk;
    });
    request.on('end', () => {
      let body: StubRequestBody;
      try {
        body = JSON.parse(text);
      } catch {
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'the request body is not JSON' } }));
        return;
      }
      requests.push({ url: request.url, body });
      const { status, content } = reply(body);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(answerBody(request.url as string, content)));
    });
  };
}

/**
 * Starts the stub on a free port on the loopback interface, answering with
 * `reply` (see stubHandler). Resolves to the requests seen so far, the base
 * URL to use, and `close()`.
 */
export async function startOpenAiStub(reply: StubReply): Promise<OpenAiStub> {
  const requests: StubRequest[] = [];
  const server = createServer(stubHandler(reply, requests));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    requests,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** The system message of a chat completions request body, or '' when it has none. */
export function systemPrompt(body: StubRequestBody): string {
  return body.messages?.find((message) => message.role === 'system')?.content ?? '';
}
