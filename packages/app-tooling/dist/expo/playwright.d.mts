/**
 * @param {object} [options]
 * @param {Record<string, string | undefined>} [options.env] where the ports and base path are read from
 * @param {string} [options.testDir]
 * @param {string} [options.mockApiCommand] starts the mock API at EXPO_PUBLIC_API_URL
 * @param {string} [options.previewCommand] serves the export at WEB_PREVIEW_PORT (this package's serve-dist)
 */
export declare function createPlaywrightConfig({ env, testDir, mockApiCommand, previewCommand, }?: {
    env?: NodeJS.ProcessEnv | undefined;
    mockApiCommand?: string | undefined;
    previewCommand?: string | undefined;
    testDir?: string | undefined;
}): {
    testDir: string;
    timeout: number;
    use: {
        baseURL: string;
    };
    webServer: ({
        command: string;
        url: any;
        reuseExistingServer: boolean;
        timeout: number;
        stdout: string;
    } | {
        stdout?: undefined;
        command: string;
        url: string;
        reuseExistingServer: boolean;
        timeout: number;
    })[];
};
