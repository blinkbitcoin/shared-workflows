import { type RequestListener } from 'node:http';
/** A parsed request body: a chat completions or Messages request. */
export interface StubRequestBody {
    messages?: {
        role?: string;
        content?: string;
    }[];
    [field: string]: unknown;
}
/** One request the stub received. */
export interface StubRequest {
    url: string | undefined;
    body: StubRequestBody;
}
/** How the stub answers a request: the HTTP status and the assistant's message. */
export type StubReply = (body: StubRequestBody) => {
    status: number;
    content: string;
};
/** A started stub. */
export interface OpenAiStub {
    requests: StubRequest[];
    baseUrl: string;
    close(): Promise<unknown>;
}
/**
 * The stub's request handler, for any node:http or node:https server.
 * `reply(body)` gets each parsed request body and returns `{ status, content }`:
 * the HTTP status and the assistant message's content. Each request is pushed
 * onto REQUESTS as `{ url, body }`; a body that is not JSON gets 400 and is
 * neither recorded nor passed to `reply`.
 */
export declare function stubHandler(reply: StubReply, requests?: StubRequest[]): RequestListener;
/**
 * Starts the stub on a free port on the loopback interface, answering with
 * `reply` (see stubHandler). Resolves to the requests seen so far, the base
 * URL to use, and `close()`.
 */
export declare function startOpenAiStub(reply: StubReply): Promise<OpenAiStub>;
/** The system message of a chat completions request body, or '' when it has none. */
export declare function systemPrompt(body: StubRequestBody): string;
