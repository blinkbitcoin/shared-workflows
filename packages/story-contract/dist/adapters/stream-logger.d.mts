import type { Logger } from '../ports/logger.mts';
type Sink = {
    write(text: string): unknown;
};
/** Information to `out`; warnings and errors to `err`, marked so they stand out in CI logs. */
export declare const streamLogger: (out: Sink, err: Sink) => Logger;
export {};
