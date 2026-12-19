import libCoverage from 'istanbul-lib-coverage';
import libReport from 'istanbul-lib-report';
import reports from 'istanbul-reports';
/*
 * The merged coverage as istanbul's own reports: browsable html, lcov for editors and
 * services, json-summary for totals by file, and the full json, which tools merge further.
 */
const REPORTS = ['html', 'lcovonly', 'json-summary', 'json'];
export const istanbulCoverageReporter = () => ({
    write: async (files, directory) => {
        const coverageMap = libCoverage.createCoverageMap({});
        for (const file of files)
            coverageMap.addFileCoverage(file);
        const context = libReport.createContext({
            dir: directory,
            coverageMap,
            defaultSummarizer: 'nested',
        });
        for (const name of REPORTS)
            reports.create(name).execute(context);
    },
});
