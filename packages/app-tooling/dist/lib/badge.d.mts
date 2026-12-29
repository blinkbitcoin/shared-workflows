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
/** The name of one of `COLORS`. */
export type BadgeColor = keyof typeof COLORS;
/** What one badge says; `color` is a name from COLORS, checked when it is rendered. */
export interface Badge {
    label: string;
    message: string;
    color: string;
}
/** The text and colour one result stands for. */
export interface BadgeStyle {
    message: string;
    color: BadgeColor;
}
/** A coverage number that has no measurement behind it. */
export type Placeholder = keyof typeof PLACEHOLDERS;
/** The coverage badge's text, colour and the line that explains them. */
export interface Coverage {
    message: string;
    color: string;
    detail: string;
}
/** What `coverage-summary.json` holds that the badge reads. */
export interface CoverageSummary {
    total?: {
        lines?: {
            covered?: number;
            total?: number;
        };
    };
}
/** Coverage placeholders CI renders when there is no measured number. */
export declare const PLACEHOLDERS: {
    readonly failing: 'red';
    readonly pending: 'yellow';
};
export declare const STATUS_RESULTS: Record<'success' | 'failure' | 'cancelled' | 'skipped', BadgeStyle>;
export declare const SECURITY_VERDICTS: Record<'pass' | 'informational' | 'skipped' | 'fail' | 'disabled', {
    message: string | null;
    color: BadgeColor;
}>;
/** check-security.yml's verdict output (one line of JSON) -> the badge. */
export declare function securityBadgeFor(raw: string, label?: string): Badge;
export declare function colorFor(pct: number): BadgeColor;
export declare function formatPercent(pct: number): string;
/**
 * argv -> the requested placeholder status, or null when `--status` is absent.
 * Throws BadgeError on an unrecognised value; the CLI prints it and exits 1.
 */
export declare function parseStatus(argv: readonly string[]): Placeholder | null;
/**
 * The coverage number a `coverage-summary.json` reports, as `{ message, color,
 * detail }`. Line coverage, because that is what the README badge has always
 * claimed to show and what `jest.config.ts` enforces first.
 */
export declare function coverageFrom(summary: CoverageSummary | null | undefined): Coverage;
/** Rendered width of `text` in 11px Verdana, rounded up to whole pixels. */
export declare function textWidth(text: unknown): number;
export declare function escapeXml(value: unknown): string;
/**
 * One shields.io-shaped "flat" badge. `color` is a name from COLORS; an unknown
 * one is a BadgeError rather than a badge with no fill at all.
 */
export declare function renderBadgeSvg({ label, message, color }: Badge): string;
/** The shields.io endpoint JSON for the same badge, written next to the SVG. */
export declare function renderBadgeJson({ label, message, color }: Badge): string;
