/** Write `security.svg` + `security.json` into `outDir`; returns the badge. */
export declare function writeSecurityBadge({ outDir, label, verdict }: {
    label?: string | undefined;
    outDir?: string | undefined;
    verdict: any;
}): {
    label: string;
    message: any;
    color: any;
};
