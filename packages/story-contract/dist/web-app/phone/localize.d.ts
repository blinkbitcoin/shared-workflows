export declare const getLocales: () => {
    countryCode: string;
    languageTag: string;
    languageCode: string;
    isRTL: boolean;
}[];
export declare const findBestLanguageTag: () => {
    languageTag: string;
    isRTL: boolean;
};
export declare const findBestAvailableLanguage: typeof findBestLanguageTag;
export declare const getNumberFormatSettings: () => {
    decimalSeparator: string;
    groupingSeparator: string;
};
export declare const getCalendar: () => string;
export declare const getCountry: () => string;
export declare const getCurrencies: () => string[];
export declare const getTimeZone: () => string;
export declare const uses24HourClock: () => boolean;
export declare const usesMetricSystem: () => boolean;
