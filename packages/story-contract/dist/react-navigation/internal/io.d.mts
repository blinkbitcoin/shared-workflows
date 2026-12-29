import type { Io } from './generate.mts';
type Stream = {
    write(text: string): unknown;
};
export declare const nodeIo: (root: string, streams: {
    out: Stream;
    err: Stream;
}) => Io;
export {};
