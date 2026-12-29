import type { Driver } from './driver';
/** Runs the commands of a flow file: its last YAML document, after the one naming the app. */
export declare const runFlowFile: (app: Driver, file: string) => Promise<void>;
