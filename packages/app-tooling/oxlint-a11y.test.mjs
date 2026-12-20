import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import plugin, { DEFAULT_OPTIONS, elementName } from './src/presets/oxlint-a11y.mjs';
import { createOxlintConfig } from './src/presets/oxlint.mjs';

// oxlint is the app's, not this package's: the rule runs here under the oxlint
// .mise.toml pins (versions.json), the same version apps install, through its
// RuleTester, in this process, so the rule's coverage counts. It is found on
// PATH, as the other tests find tsc and biome, and loaded from the package it
// belongs to, whichever layout mise's npm backend gave it.
const OXLINT = process.env.PATH.split(path.delimiter)
  .map((directory) => path.join(directory, 'oxlint'))
  .find((file) => existsSync(file));
assert.ok(OXLINT, 'could not find oxlint on PATH: it is pinned in .mise.toml; run mise install, then make test-package');
const { RuleTester } = await import(pathToFileURL(createRequire(realpathSync(OXLINT)).resolve('oxlint/plugins-dev')).href);

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'tsx' } } });
const rule = plugin.rules['accessible-name'];

const control = { messageId: 'control' };
const input = { messageId: 'input' };
const image = { messageId: 'image' };

tester.run('accessible-name: controls', rule, {
  valid: [
    // A name prop, of any kind that may hold text.
    '<Pressable onPress={go} accessibilityLabel={t("close")} />',
    '<Pressable onPress={go} accessibilityLabel="Close" />',
    '<Pressable onPress={go} aria-label={label} />',
    '<Pressable onPress={go} accessibilityLabel={`Close ${name}`} />',
    '<Pressable onPress={go} accessibilityLabel={`Close`} />',
    '<Pressable onPress={go} accessibilityLabel={open ? t("a") : t("b")} />',
    // Visible text: a Text with content, even only a value.
    '<Pressable onPress={go}><Text>Send</Text></Pressable>',
    '<Pressable onPress={go}><Text>{amount}</Text></Pressable>',
    '<Pressable onPress={go}><Text>{0}</Text></Pressable>',
    '<Pressable onPress={go}><Text><Bold>x</Bold></Text></Pressable>',
    '<Pressable onPress={go}><View><Text>{t("send")}</Text></View></Pressable>',
    '<Pressable onPress={go}><><Text>Send</Text></></Pressable>',
    // Text written straight in, or passed through.
    '<Chip onPress={go}>Send</Chip>',
    '<Chip onPress={go}>{"Send"}</Chip>',
    '<Chip onPress={go}>{`Send ${n}`}</Chip>',
    '<Chip onPress={go}>{t("send")}</Chip>',
    '<Pressable onPress={go}>{children}</Pressable>',
    '<Pressable onPress={go}>{props.children}</Pressable>',
    "<Pressable onPress={go}>{props['children']}</Pressable>",
    '<Chip onPress={go}>{t`send`}</Chip>',
    // A text prop, a named or labelled element inside.
    '<Button title={t("send")} onPress={go} />',
    '<Row text="Send" onPress={go} />',
    '<Pressable onPress={go}><Chip label="Send" /></Pressable>',
    '<Pressable onPress={go}><Icon accessibilityLabel="Send" /></Pressable>',
    { code: '<Pressable onPress={go}><Pill currency="BTC" /></Pressable>', options: [{ namedComponents: ['Pill'] }] },
    // A component that names itself is checked where it is written, not where used.
    { code: '<Keypad onPress={go} />', options: [{ namedComponents: ['Keypad'] }] },
    // Conditions: the branches that draw something all have text.
    '<Pressable onPress={go}>{ready && <Text>Send</Text>}</Pressable>',
    '<Pressable onPress={go}>{ready && <><Text>Send</Text></>}</Pressable>',
    '<Pressable onPress={go}>{ready ? <Text>Send</Text> : null}</Pressable>',
    '<Pressable onPress={go}>{ready ? undefined : <Text>Wait</Text>}</Pressable>',
    '<Pressable onPress={go}>{ready ? <Text>Send</Text> : <Text>Wait</Text>}</Pressable>',
    "<Chip onPress={go}>{ready ? 'Send' : null}</Chip>",
    // A variable the component declares, by what it holds.
    'function A() { const content = <Text>Send</Text>; return <Pressable onPress={go}>{content}</Pressable> }',
    'function A() { let other; const content = <Text>Send</Text>; return <Pressable onPress={go}>{content}</Pressable> }',
    'function A() { const a = <Pressable onPress={go}>{content}</Pressable>; const content = <Text>Send</Text>; return a }',
    // The same variable twice is no cycle: each use reads what it holds.
    'function A() { const label = <Text>Send</Text>; return <Pressable onPress={go}>{ready ? label : label}</Pressable> }',
    // Spreads: a label function, props passed through, an object that names or hides it.
    { code: '<Pressable onPress={go} {...labelled(t("a"))} />', options: [{ labelFunctions: ['labelled'] }] },
    '<Pressable onPress={go} {...props} />',
    '<Pressable onPress={go} {...props.button} />',
    '<Pressable onPress={go} {...{ accessibilityLabel: label }} />',
    "<Pressable onPress={go} {...{ 'aria-label': label }} />",
    '<Pressable onPress={go} {...{ ...rest }} />',
    '<Pressable onPress={go} {...(own ? { accessibilityLabel: label } : { accessible: false })} />',
    '<Pressable onPress={go} {...(own ?? { accessibilityLabel: label })} />',
    '<Pressable onPress={go} {...(own || { accessibilityLabel: label })} />',
    // Kept from screen readers on purpose: a backdrop, a wrapper that only catches touches.
    '<Pressable onPress={dismiss} accessible={false} />',
    '<TouchableOpacity onPress={go} importantForAccessibility="no" />',
    '<Pressable onPress={go} importantForAccessibility="no-hide-descendants" />',
    '<Pressable onPress={go} accessibilityElementsHidden />',
    '<Pressable onPress={go} aria-hidden={true} />',
    // A Text with onPress is a link with its own text, and anything else is no control.
    '<Text onPress={go}>Terms</Text>',
    '<View />',
    '<View><Icon accessible={false} /></View>',
  ],
  invalid: [
    // Nothing to read.
    '<Pressable onPress={go} />',
    '<TouchableOpacity onPress={go}><Icon name="close" /></TouchableOpacity>',
    '<Switch value={on} onValueChange={set} />',
    '<Pressable>{icon}</Pressable>',
    '<Pressable onPress={go}>{item.icon}</Pressable>',
    '<Pressable onPress={go}>{render}</Pressable>',
    '<Pressable onPress={go}>{({ pressed }) => <Icon />}</Pressable>',
    '<Pressable onPress={go}>{...items}</Pressable>',
    '<Pressable onPress={go}>   </Pressable>',
    '<Pressable onPress={go}>{/* nothing */}</Pressable>',
    '<Pressable onPress={go}>{" "}</Pressable>',
    '<Pressable onPress={go}>{1}</Pressable>',
    '<Pressable onPress={go}><Text /></Pressable>',
    '<Pressable onPress={go}><Text>  </Text></Pressable>',
    '<Pressable onPress={go}><Text>{null}</Text></Pressable>',
    '<Pressable onPress={go}><Text>{""}</Text></Pressable>',
    '<Pressable onPress={go}><Text>{/* c */}</Text></Pressable>',
    '<Pressable onPress={go}><View importantForAccessibility="no-hide-descendants"><Text>x</Text></View></Pressable>',
    '<Pressable onPress={go}><></></Pressable>',
    // Empty, blank or absent names.
    '<Pressable onPress={go} accessibilityLabel="" />',
    '<Pressable onPress={go} accessibilityLabel=" " />',
    '<Pressable onPress={go} accessibilityLabel={``} />',
    '<Pressable onPress={go} accessibilityLabel={undefined} />',
    '<Pressable onPress={go} accessibilityLabel={null} />',
    '<Pressable onPress={go} accessibilityLabel={false} />',
    '<Pressable onPress={go} title="" />',
    // A spinner, or nothing at all, in place of the text.
    '<Pressable onPress={go}>{loading ? <Spinner /> : <Text>Send</Text>}</Pressable>',
    '<Pressable onPress={go}>{ready ? null : false}</Pressable>',
    '<Pressable onPress={go}>{ready && <Icon />}</Pressable>',
    // A variable that holds no text, one it cannot see, or one used in its own value.
    'function A() { const content = <Spinner />; return <Pressable onPress={go}>{content}</Pressable> }',
    'function A({ content }) { return <Pressable onPress={go}>{content}</Pressable> }',
    'function A() { let content; return <Pressable onPress={go}>{content}</Pressable> }',
    'const content = <Pressable onPress={go}>{content}</Pressable>',
    // Variables that hold each other: the rule stops where it came round, with no name.
    'function A() { var a = b; var b = a; return <Pressable onPress={go}>{a}</Pressable> }',
    'function A() { var a = <View>{b}</View>; var b = <View>{a}</View>; return <Pressable onPress={go}>{a}</Pressable> }',
    // A key that is not `children`, read by name or computed.
    '<Pressable onPress={go}>{props[key]}</Pressable>',
    "<Pressable onPress={go}>{props['icon']}</Pressable>",
    // Spreads that do not name it in every case.
    '<Pressable onPress={go} {...testProps("close")} />',
    '<Pressable onPress={go} {...a.labelled("close")} />',
    '<Pressable onPress={go} {...{ testID: "close" }} />',
    '<Pressable onPress={go} {...{ accessible: true }} />',
    '<Pressable onPress={go} {...{ accessible: hidden }} />',
    '<Pressable onPress={go} {...(own ? { accessibilityLabel: label } : {})} />',
    // `own && {...}` spreads nothing when `own` is false: no name then.
    '<Pressable onPress={go} {...(own && { accessibilityLabel: label })} />',
    '<Pressable onPress={go} {...[]} />',
    // A name prop that is not one: the attribute is namespaced.
    '<Pressable onPress={go} a:accessibilityLabel="x" />',
    // onLongPress alone makes a control too.
    '<Row onLongPress={go} />',
    // A branch that draws a variable it cannot see.
    '<Pressable onPress={go}>{ready ? icon : null}</Pressable>',
    'function A(props) { const { content } = props; return <Pressable onPress={go}>{content}</Pressable> }',
  ].map((code) => ({ code, errors: [control] })),
});

tester.run('accessible-name: inputs', rule, {
  valid: [
    '<TextInput accessibilityLabel={t("a")} />',
    '<TextInput placeholder={t("a")} />',
    '<TextInput label="Amount" />',
    { code: '<Input placeholder="0" />', options: [{ inputs: ['Input'] }] },
    // @rn-vui's inputs pass these props to their TextInput, and render `label` beside it.
    '<Input label={t("amount")} />',
    '<Input accessibilityLabel={t("amount")} />',
    '<ListItem.Input placeholder={t("name")} />',
    '<SearchBar placeholder={t("search")} />',
  ],
  invalid: [
    '<TextInput value={v} />',
    '<TextInput placeholder="" />',
    { code: '<Input />', options: [{ inputs: ['Input'] }] },
    '<Input value={v} />',
    '<ListItem.Input value={v} />',
    '<SearchBar value={v} />',
  ].map((test) => ({
    ...(typeof test === 'string' ? { code: test } : test),
    errors: [input],
  })),
});

tester.run('accessible-name: images', rule, {
  valid: [
    '<Image source={logo} accessibilityLabel={t("a")} />',
    '<Image source={logo} accessible={false} />',
    '<Svg importantForAccessibility="no" />',
    // React Native's Image reads its alt as its name (0.71 and later), inside a control too.
    '<Image source={logo} alt="Company logo" />',
    '<Image source={logo} alt={t("logo")} />',
    '<Pressable onPress={go}><Image source={x} alt="Close" /></Pressable>',
    { code: '<AppImage alt="Logo" />', options: [{ images: ['AppImage'], altComponents: ['AppImage'] }] },
    // Inside a control, or an element that is named or hidden: that element carries it.
    '<Pressable onPress={go} accessibilityLabel="Close"><Icon name="close" /></Pressable>',
    '<Button title="Send" icon={<Icon name="send" />} />',
    '<View accessible accessibilityLabel="Paid"><Svg /></View>',
    '<View accessibilityElementsHidden><Image source={x} /></View>',
    '<Pressable onPress={go}>{list.map(() => <Icon />)}</Pressable>',
    // Inside a Text with text, or an accessible element with text: one element, which reads the text.
    '<Text>Rated <Icon name="star" /> 4.5</Text>',
    '<Text>{rating} <Icon name="star" /></Text>',
    '<Text><Bold>Logo</Bold><Image source={x} /></Text>',
    '<Text>Rated <Text><Icon name="star" /></Text></Text>',
    '<Text><>Rated</><Icon name="star" /></Text>',
    '<View accessible><Icon name="check" /><Text>Paid</Text></View>',
    '<View accessible={true}><Svg /><Text>{t("paid")}</Text></View>',
    // An SVG module's component, marked or named.
    "import Logo from './logo.svg'; const a = <Logo accessible={false} />",
    // Not an image.
    "import Logo from './logo.png'; const a = <Logo />",
    '<AppIcon name="x" />',
    { code: "import Logo from './logo.svg'; const a = <Logo />", options: [{ imageModules: '' }] },
  ],
  invalid: [
    ...[
      '<Image source={logo} />',
      '<Svg width={4} />',
      '<View><Icon name="info" /></View>',
      '<Row icon={<Icon name="info" />} />',
      // alt names only the components that read it: an empty one, or one on an Svg or an Icon, names nothing.
      '<Image source={logo} alt="" />',
      '<Svg alt="Logo" />',
      '<Icon name="info" alt="Info" />',
      // A Text or an accessible element with no text of its own reads nothing.
      '<Text><Icon name="star" /></Text>',
      '<Text><Image source={x} /></Text>',
      '<View accessible><Icon name="check" /></View>',
      '<View accessible={false}><Icon name="check" /><Text>Paid</Text></View>',
      // A View that is not one accessible element: its children are read one by one.
      '<View><Icon name="check" /><Text>Paid</Text></View>',
    ].map((code) => ({ code, errors: [image] })),
    { code: "import Logo, { Mark } from './logo.svg'; const a = <><Logo /><Mark /></>", errors: [image, image] },
    { code: '<AppIcon name="x" />', options: [{ images: ['AppIcon'] }], errors: [image] },
  ],
});

tester.run('accessible-name: files', rule, {
  valid: [
    { code: '<Pressable onPress={go} />', filename: 'screen.spec.tsx' },
    { code: '<Pressable onPress={go} />', filename: 'screen.test.tsx' },
    { code: '<Pressable onPress={go} />', filename: 'screen.stories.tsx' },
    { code: '<Pressable onPress={go} />', filename: 'x.tsx', options: [{ ignore: 'x\\.tsx$' }] },
  ],
  invalid: [
    { code: '<Pressable onPress={go} />', filename: 'screen.tsx', errors: [control] },
    { code: '<Pressable onPress={go} />', filename: 'screen.spec.tsx', options: [{ ignore: '' }], errors: [control] },
  ],
});

tester.run('accessible-name: a member element and an element prop', rule, {
  valid: [
    { code: '<ListItem onPress={go}><ListItem.Title>Send</ListItem.Title></ListItem>', options: [{ textComponents: ['ListItem.Title'] }] },
    '<Pressable onPress={go} accessibilityLabel=<Text>x</Text> />',
  ],
  invalid: [{ code: '<ListItem onPress={go}><ListItem.Title /></ListItem>', errors: [control] }],
});

describe('elementName', () => {
  it('joins a member name with dots', () => {
    const name = {
      type: 'JSXMemberExpression',
      object: { type: 'JSXMemberExpression', object: { type: 'JSXIdentifier', name: 'A' }, property: { type: 'JSXIdentifier', name: 'B' } },
      property: { type: 'JSXIdentifier', name: 'C' },
    };
    assert.equal(elementName(name), 'A.B.C');
  });
});

describe('the plugin', () => {
  it('is named a11y and carries one rule, accessible-name', () => {
    assert.equal(plugin.meta.name, 'a11y');
    assert.deepEqual(Object.keys(plugin.rules), ['accessible-name']);
  });

  it("defaults to React Native's components and props, and names no app's own", () => {
    assert.deepEqual(DEFAULT_OPTIONS.namedComponents, []);
    assert.deepEqual(DEFAULT_OPTIONS.labelFunctions, []);
    assert.deepEqual(DEFAULT_OPTIONS.inputs, ['TextInput', 'Input', 'ListItem.Input', 'SearchBar']);
    assert.deepEqual(DEFAULT_OPTIONS.textComponents, ['Text']);
    assert.deepEqual(DEFAULT_OPTIONS.altComponents, ['Image']);
  });

  it('runs under the oxlint apps install: the versions.json pin is the dev-dependencies pin', () => {
    const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
    const pinned = read('./versions.json').mise.find((entry) => entry.tool === 'npm:oxlint')?.version;
    assert.equal(pinned, read('./sync/dev-dependencies/package.json').devDependencies.oxlint, 'versions.json mise npm:oxlint and sync/dev-dependencies/package.json oxlint move together: set both to the same version');
    const version = spawnSync(OXLINT, ['--version'], { encoding: 'utf8' });
    assert.equal(version.stdout.trim(), `Version: ${pinned}`, 'the oxlint on PATH is not the pinned one: run mise install');
  });
});

// The preset as an app gets it, through the real oxlint CLI, in a directory
// with no node_modules: the plugin loads from this package's path, not from
// the app's dependencies.
describe("the preset's rule, run by oxlint in an app", () => {
  const app = mkdtempSync(path.join(tmpdir(), 'oxlint-a11y-'));
  after(() => rmSync(app, { recursive: true, force: true }));
  writeFileSync(
    path.join(app, 'screen.tsx'),
    [
      "import { AppButton, AppIcon, Pressable, Text } from './components';",
      'export const A = ({ go }) => <Pressable onPress={go} />;',
      'export const B = ({ go }) => <Pressable onPress={go}><Text>Send</Text></Pressable>;',
      'export const C = ({ go }) => <AppButton onPress={go} />;',
      'export const D = () => <AppIcon name="x" />;',
      '',
    ].join('\n'),
  );
  const lint = (options) => {
    writeFileSync(path.join(app, '.oxlintrc.json'), JSON.stringify(createOxlintConfig({ stack: 'bare', ...options })));
    return spawnSync(OXLINT, ['--format', 'unix', 'screen.tsx'], { cwd: app, encoding: 'utf8' });
  };
  const findings = (result) => result.stdout.split('\n').filter((line) => line.includes('a11y(accessible-name)'));

  it('reports a control without a name, and passes one with visible text', () => {
    const result = lint({});
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.deepEqual(
      findings(result).map((line) => line.split(':')[1]),
      ['2', '4'],
    );
  });

  it("takes the app's lists on top of the defaults", () => {
    const result = lint({ a11y: { namedComponents: ['AppButton'], images: ['AppIcon'] } });
    assert.deepEqual(
      findings(result).map((line) => line.split(':')[1]),
      ['2', '5'],
    );
  });

  it('runs nothing of the plugin with a11y: false', () => {
    const result = lint({ a11y: false });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(findings(result), []);
  });

  // The rule's own schema: options set through `rules` go to the rule as they
  // are, and a string where a list belongs once matched substrings.
  it('stops on options set through rules that the rule does not take', () => {
    for (const options of [{ images: 'AppIcon' }, { buttons: ['AppButton'] }, { images: [1] }, { ignore: ['x'] }]) {
      const result = lint({ rules: { 'a11y/accessible-name': ['error', options] } });
      assert.notEqual(result.status, 0, JSON.stringify(options));
      assert.deepEqual(findings(result), [], JSON.stringify(options));
      assert.match(result.stdout + result.stderr, /Options validation failed for rule 'a11y\/accessible-name'/, JSON.stringify(options));
    }
    const result = lint({ rules: { 'a11y/accessible-name': ['error', { images: ['AppIcon'], ignore: '' }] } });
    assert.deepEqual(
      findings(result).map((line) => line.split(':')[1]),
      ['2', '4', '5'],
      result.stdout + result.stderr,
    );
  });

  it('skips the files an override turns it off for', () => {
    const result = lint({ overrides: [{ files: ['screen.tsx'], rules: { 'a11y/accessible-name': 'off' } }] });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });
});
