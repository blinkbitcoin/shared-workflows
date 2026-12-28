import { type Rule } from '../domain/network-rules.mts';
export type StoryProxy = {
    /** The port it listens on, once it does; rejects when it cannot (the port is taken). */
    readonly ready: Promise<number>;
    /** The rules from now on. A request held by the old ones is let go, its connection closed. */
    rules(next: readonly Rule[]): void;
    /**
     * Resolves once no request is on its way to the backend and none has been for `forMs`
     * (QUIET_MS), or at the latest after `withinMs`.
     */
    quiet(forMs?: number, withinMs?: number): Promise<void>;
    close(): Promise<void>;
};
type Upstream = {
    readonly host: string;
    readonly port: number;
};
/**
 * An outside server the proxy plays itself under a path of its own: its answer
 * for a path, or null for a path that is the backend's. It is another service than
 * the backend, so the backend's faults do not reach it.
 */
export type Played = (path: string) => {
    status: number;
    body: unknown;
} | null;
export declare const startProxy: (port: number, upstream: Upstream, plays?: Played) => StoryProxy;
export {};
