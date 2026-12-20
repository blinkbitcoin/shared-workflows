import type { DeviceProbe } from '../ports/device-probe.mts';
import type { ProcessRunner } from '../ports/process-runner.mts';
export declare const adbDeviceProbe: (runner: ProcessRunner) => DeviceProbe;
