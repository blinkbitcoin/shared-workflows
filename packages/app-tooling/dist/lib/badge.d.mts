export declare class BadgeError extends Error {
}
/** Where the coverage number is read from, relative to the consumer root. */
export declare const SUMMARY_PATH = "coverage/coverage-summary.json";
/** Where every badge is written, relative to the consumer root. */
export declare const BADGE_DIR = "coverage/badge";
/** shields.io's named colours, the only ones this repo's badges use. */
export declare const COLORS: {
    brightgreen: string;
    green: string;
    yellowgreen: string;
    yellow: string;
    orange: string;
    red: string;
    lightgrey: string;
    blue: string;
};
/** Coverage placeholders CI renders when there is no measured number. */
export declare const PLACEHOLDERS: {
    failing: string;
    pending: string;
};
export declare const STATUS_RESULTS: {
    success: {
        message: string;
        color: string;
    };
    failure: {
        message: string;
        color: string;
    };
    cancelled: {
        message: string;
        color: string;
    };
    skipped: {
        message: string;
        color: string;
    };
};
export declare const SECURITY_VERDICTS: {
    pass: {
        message: string;
        color: string;
    };
    informational: {
        message: null;
        color: string;
    };
    skipped: {
        message: string;
        color: string;
    };
    fail: {
        message: string;
        color: string;
    };
    disabled: {
        message: string;
        color: string;
    };
};
/** check-security.yml's verdict output (one line of JSON) -> the badge. */
export declare function securityBadgeFor(raw: any, label?: string): {
    label: string;
    message: any;
    color: any;
};
export declare function colorFor(pct: any): "brightgreen" | "green" | "red" | "yellow" | "yellowgreen";
export declare function formatPercent(pct: any): string;
/**
 * argv -> the requested placeholder status, or null when `--status` is absent.
 * Throws BadgeError on an unrecognised value; the CLI prints it and exits 1.
 */
export declare function parseStatus(argv: any): any;
/**
 * The coverage number a `coverage-summary.json` reports, as `{ message, color,
 * detail }`. Line coverage, because that is what the README badge has always
 * claimed to show and what `jest.config.ts` enforces first.
 */
export declare function coverageFrom(summary: any): {
    message: string;
    color: string;
    detail: string;
};
/** Rendered width of `text` in 11px Verdana, rounded up to whole pixels. */
export declare function textWidth(text: any): number;
export declare function escapeXml(value: any): string;
/**
 * One shields.io-shaped "flat" badge. `color` is a name from COLORS; an unknown
 * one is a BadgeError rather than a badge with no fill at all.
 */
export declare function renderBadgeSvg({ label, message, color }: {
    color: any;
    label: any;
    message: any;
}): string;
/** The shields.io endpoint JSON for the same badge, written next to the SVG. */
export declare function renderBadgeJson({ label, message, color }: {
    color: any;
    label: any;
    message: any;
}): string;
