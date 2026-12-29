import type { BrowserType } from 'playwright-core';
import type { WebConfig } from '../../domain/web-config.mts';
import type { PhoneShop } from './web-flow-runner.mts';
type Playwright = {
    readonly chromium: Pick<BrowserType, 'launch'>;
    readonly version: string;
};
/** Starts the browser the config names, with no window. */
export declare const playwrightShop: (config: WebConfig, playwright?: () => Promise<Playwright>) => Promise<PhoneShop>;
export {};
