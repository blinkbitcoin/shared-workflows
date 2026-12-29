import { PAGE_SETTINGS, type PageSettings } from '../domain/web-app.mts';

/*
 * The page the app is drawn in: Android's fonts under the names the app uses, and the few
 * rules that make a browser lay text out as a phone does.
 */

export type PageFonts = {
  /** The app's own fonts: the family it asks for, and the file. */
  readonly families: Readonly<Record<string, string>>;
  /** The families text is set in, inside which Android draws its own emoji. */
  readonly text: readonly string[];
};

const EMOJI = 'NotoColorEmoji.ttf';
const FLAGS = 'NotoColorEmojiFlags.ttf';
/** Android's own fonts, which no app ships: docs/web-app.md says where to get them. */
const SYSTEM = { Roboto: 'Roboto-Regular.ttf', Emoji: EMOJI, Flags: FLAGS };
const EMOJI_RANGE = 'U+1F000-1F1E5,U+1F200-1FAFF,U+2600-27BF,U+FE0F,U+200D';
const FLAGS_RANGE = 'U+1F1E6-1F1FF';

const face = (family: string, file: string, range = ''): string =>
  `@font-face{font-family:"${family}";src:url("/fonts/${file}");font-display:block${range && `;unicode-range:${range}`}}`;

const familiesOf = (fonts: PageFonts) => ({ ...fonts.families, ...SYSTEM });

/** The font files the page asks for. */
export const fontFiles = (fonts: PageFonts): string[] => Object.values(familiesOf(fonts));

const fontFaces = (fonts: PageFonts): string =>
  [
    ...Object.entries(familiesOf(fonts)).map(([family, file]) => face(family, file)),
    // Android's emoji, whatever the family of the text around them.
    ...[...fonts.text, 'Roboto'].flatMap((family) => [
      face(family, EMOJI, EMOJI_RANGE),
      face(family, FLAGS, FLAGS_RANGE),
    ]),
  ].join('\n');

const STYLE = `
html,body,#root{height:100%;margin:0}
body{overflow:hidden;background:#fff;-webkit-font-smoothing:antialiased}
#root{display:flex;flex-direction:column}
/* A phone never lays a text out wider than what it is in; a flex item in CSS may be. */
:where([dir="auto"]){max-width:100%}
input,textarea{outline:none}
/* React Navigation's back arrow, and so the title, where Android's toolbar puts them. */
[aria-label="Go back"],[aria-label$=", back"]{margin-left:14.6px!important;margin-right:5.5px!important}
*{scrollbar-width:none}
*::-webkit-scrollbar{display:none}
`;

/** System text is Roboto, as on Android, and not this computer's own font. */
const NO_SYSTEM_FONT = `
const insertRule = CSSStyleSheet.prototype.insertRule;
CSSStyleSheet.prototype.insertRule = function (rule, index) {
  const own = rule.replace(/-apple-system,\\s*BlinkMacSystemFont,\\s*"Segoe UI",\\s*/g, '');
  return insertRule.call(this, own, index);
};`;

/** A value as a script in the page reads it, whatever it holds. */
const inScript = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c');

const loadFonts = (fonts: PageFonts): string => `
for (const family of ${inScript(Object.keys(familiesOf(fonts)))})
  document.fonts.load('16px "' + family + '"');`;

export const pageHtml = (settings: PageSettings, fonts: PageFonts): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Stories</title>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>${fontFaces(fonts)}${STYLE}</style></head>
<body><div id="root"></div>
<script>globalThis.${PAGE_SETTINGS} = ${inScript(settings)};${NO_SYSTEM_FONT}${loadFonts(fonts)}</script>
<script src="/app.js"></script></body></html>`;
