import { type Badge } from './badge.mts';
/** Write `security.svg` + `security.json` into `outDir`; returns the badge. */
export declare function writeSecurityBadge({ outDir, label, verdict, }: {
    outDir?: string;
    label?: string;
    verdict: string;
}): Badge;
