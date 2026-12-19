import type { DevicePreparer } from '../ports/device-preparer.mts';
import type { ProcessRunner } from '../ports/process-runner.mts';
export declare const adbDevicePreparer: (runner: ProcessRunner, device: string | null) => DevicePreparer;
