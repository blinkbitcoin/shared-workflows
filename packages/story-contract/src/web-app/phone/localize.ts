export const getLocales = () => [
  { countryCode: 'US', languageTag: 'en-US', languageCode: 'en', isRTL: false },
];
/** The first of the phone's languages the app has, in the app's own spelling; undefined for none. */
export const findBestLanguageTag = (tags: readonly string[]) => {
  const has = tags.map((tag) => tag.toLowerCase());
  const at = has.includes('en-us') ? has.indexOf('en-us') : has.indexOf('en');
  const languageTag = tags[at];
  return languageTag === undefined ? undefined : { languageTag, isRTL: false };
};
export const findBestAvailableLanguage = findBestLanguageTag;
export const getNumberFormatSettings = () => ({ decimalSeparator: '.', groupingSeparator: ',' });
export const getCalendar = () => 'gregorian';
export const getCountry = () => 'US';
export const getCurrencies = () => ['USD'];
export const getTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const uses24HourClock = () => false;
export const usesMetricSystem = () => false;
