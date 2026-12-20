export type RemovedTool = {
    /**
     * the program a script runs it by
     */
    command: string;
    /**
     * the names it reads a configuration from
     */
    configurations: string[];
    /**
     * its ignore files, which nothing reads once it is gone
     */
    ignoreFiles: string[];
    /**
     * its configuration key in package.json
     */
    configKey: string;
    /**
     * whether a package is only the tool's
     */
    isOnly: (name: string) => boolean;
    /**
     * whether other code may import such a package
     */
    mayBeImported: (name: string) => boolean;
};
/** The app's source files under `root`, relative to it, outside node_modules, native and output directories and dot directories. */
export declare function sourceFiles(root: any, dir?: string): any;
/**
 * What to remove of `tool`, as `{ files, packages, kept, scripts, configKey }`:
 * the configuration and ignore files the app holds, each package only the tool
 * uses with the package.json field it is in (`{ name, field }`), the ones a
 * file outside the tool's configuration imports, which stay, as
 * `{ name, files }` (empty when none do), the scripts that run the tool
 * (scriptsRunning), and whether package.json holds the tool's configuration
 * key. `list(root)` names the app's source files.
 * @param {RemovedTool} tool
 */
export declare function removalPlan(tool: RemovedTool, pkg: any, root: any, io: any, list?: typeof sourceFiles): {
    files: string[];
    packages: {
        name: string;
        field: string;
    }[];
    kept: {
        name: string;
        files: any;
    }[];
    scripts: {
        name: string;
        have: any;
        want: any;
    }[];
    configKey: boolean;
};
/**
 * `pkg` without the packages `plan.packages` names, and without the tool's
 * configuration key when the plan found one.
 * @param {RemovedTool} tool
 */
export declare function withoutTool(tool: RemovedTool, pkg: any, plan: any): any;
