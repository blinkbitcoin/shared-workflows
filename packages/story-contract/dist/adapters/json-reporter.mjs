import { REPORT_FILES } from '../domain/flows.mjs';
import { renderJson } from '../domain/manifest.mjs';
import { toBytes } from '../domain/text.mjs';
/**
 * status.json, for tools: the scenario counts (each at its worst variant), the variant
 * counts, and one row per variant (a scenario in one namespace, `kind`).
 */
export const jsonReporter = () => ({
    render: (report) => [
        {
            path: REPORT_FILES.json,
            bytes: toBytes(renderJson({
                formatVersion: 2,
                total: report.total,
                areas: report.areas,
                variants: report.variants,
                namespaces: report.namespaces,
                sameBehaviour: report.sameBehaviour,
                classification: report.classification,
                review: report.review,
                rows: report.rows,
            })),
        },
    ],
});
