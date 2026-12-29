// An oxlint JavaScript plugin with one rule, a11y/accessible-name: every
// interactive control, every text input and every meaningful non-text element
// (an image, an SVG, an icon) has an accessible name.
//
// A name is what a screen reader reads out, and what an E2E flow (Maestro)
// selects an element by when it goes by visible text or accessibility label
// rather than test ID.
//
// The plugin knows nothing of any one app: which components are controls,
// inputs, images and text, and which props name them, are its options, with
// React Native's (and @rn-vui's) as the defaults. The oxlint preset loads it
// from this package's own path and turns the rule on; an app passes its own
// lists through the preset's `a11y` option (presets/oxlint.mts).

/** The options of a11y/accessible-name. Each list replaces the default when passed to the rule itself; the oxlint preset's `a11y` option adds to the defaults instead. */
export interface A11yOptions {
  /** Components that are always controls, pressable or toggled, whatever their props. */
  controls: string[];
  /** Props that make any other component (bar a text component) a control. */
  interactionProps: string[];
  /** Text inputs: named by a name prop or one of `inputNameProps`. */
  inputs: string[];
  /** Non-text elements: named by a name prop, or marked decorative. */
  images: string[];
  /** A regular expression: a component imported from a module that matches it (an SVG file) is an image too. Empty: none. */
  imageModules: string;
  /** Components that render their children as visible text. */
  textComponents: string[];
  /**
   * Components that give themselves a name, checked where they are written:
   * one inside a control is its text, and one with an interaction prop needs no
   * name from its caller.
   */
  namedComponents: string[];
  /** Props that are an accessible name on any element. */
  nameProps: string[];
  /** Components whose `alt` prop is their accessible name: React Native's `Image` (0.71 and later). */
  altComponents: string[];
  /** Props a control renders as its visible text (a button's title). */
  textProps: string[];
  /** Props that name an input besides `nameProps`: its placeholder, its visible label. */
  inputNameProps: string[];
  /** Functions whose result, spread into an element's props, carries a name. */
  labelFunctions: string[];
  /** A regular expression: files the rule skips, matched against the file name. Empty: none. */
  ignore: string;
}

// What the rule reads of the syntax tree oxlint hands it: the node types it
// tells apart, each with the fields it looks at.

/** What every node carries. */
interface Located {
  parent?: AstNode | null;
  start: number;
  end: number;
}

type ElementNameNode =
  | (Located & { type: 'JSXIdentifier'; name: string })
  | (Located & { type: 'JSXNamespacedName'; name: string })
  | (Located & { type: 'JSXMemberExpression'; object: ElementNameNode; property: { name: string } });

type Literal = Located & { type: 'Literal'; value: unknown };
type Identifier = Located & { type: 'Identifier'; name: string };
type TemplateLiteral = Located & {
  type: 'TemplateLiteral';
  expressions: AstNode[];
  quasis: { value: { cooked: string } }[];
};
type CallExpression = Located & { type: 'CallExpression'; callee: AstNode };
type TaggedTemplate = Located & { type: 'TaggedTemplateExpression' };
type MemberExpression = Located & {
  type: 'MemberExpression';
  computed: boolean;
  property: { name?: string; value?: unknown };
};
type ObjectExpression = Located & { type: 'ObjectExpression'; properties: (Property | SpreadElement)[] };
type Property = Located & { type: 'Property'; key: { name?: string; value?: string }; value: AstNode };
type SpreadElement = Located & { type: 'SpreadElement'; argument: AstNode };
type ConditionalExpression = Located & { type: 'ConditionalExpression'; consequent: AstNode; alternate: AstNode };
type LogicalExpression = Located & { type: 'LogicalExpression'; operator: string; right: AstNode };
type Block = Located & { type: 'BlockStatement' | 'Program'; body: AstNode[] };
type VariableDeclaration = Located & {
  type: 'VariableDeclaration';
  declarations: { id: AstNode; init: AstNode | null }[];
};
type JsxText = Located & { type: 'JSXText'; value: string };
type ExpressionContainer = Located & { type: 'JSXExpressionContainer'; expression: AstNode };
type EmptyExpression = Located & { type: 'JSXEmptyExpression' };
type JsxFragment = Located & { type: 'JSXFragment'; children: AstNode[] };
type JsxAttribute = Located & { type: 'JSXAttribute'; name: { name: string }; value: AstNode | null };
type SpreadAttribute = Located & { type: 'JSXSpreadAttribute'; argument: AstNode };
type JsxElement = Located & {
  type: 'JSXElement';
  openingElement: { name: ElementNameNode; attributes: (JsxAttribute | SpreadAttribute)[] };
  children: AstNode[];
};

type AstNode =
  | Literal
  | Identifier
  | TemplateLiteral
  | CallExpression
  | TaggedTemplate
  | MemberExpression
  | ObjectExpression
  | Property
  | SpreadElement
  | ConditionalExpression
  | LogicalExpression
  | Block
  | VariableDeclaration
  | JsxText
  | ExpressionContainer
  | EmptyExpression
  | JsxFragment
  | JsxAttribute
  | SpreadAttribute
  | JsxElement;

type ImportDeclaration = { source: { value: string }; specifiers: { local: { name: string } }[] };

/** What the rule reads of oxlint's rule context. */
interface RuleContext {
  options: (Partial<A11yOptions> | undefined)[];
  filename: string;
  report(problem: { node: unknown; messageId: keyof typeof MESSAGES }): void;
}

export const DEFAULT_OPTIONS: A11yOptions = {
  controls: [
    'Pressable',
    'TouchableOpacity',
    'TouchableHighlight',
    'TouchableWithoutFeedback',
    'TouchableNativeFeedback',
    'Switch',
    'Button',
    'CheckBox',
  ],
  interactionProps: ['onPress', 'onLongPress'],
  // React Native's, and @rn-vui's: each passes the name props to a TextInput and renders `label` beside it.
  inputs: ['TextInput', 'Input', 'ListItem.Input', 'SearchBar'],
  images: ['Image', 'Svg', 'Icon'],
  imageModules: String.raw`\.svg$`,
  textComponents: ['Text'],
  namedComponents: [],
  nameProps: ['accessibilityLabel', 'aria-label', 'accessibilityLabelledBy', 'aria-labelledby'],
  altComponents: ['Image'],
  textProps: ['title', 'text', 'label'],
  inputNameProps: ['placeholder', 'label'],
  labelFunctions: [],
  ignore: String.raw`\.(spec|test|stories)\.[cm]?[jt]sx?$`,
};

export const MESSAGES: Record<'control' | 'input' | 'image', string> = {
  control: 'This control has no accessible name: give it visible text or a translated accessibilityLabel.',
  input: 'This input has no accessible name: give it an accessibilityLabel or a placeholder.',
  image:
    'This element has no accessible name: give it an accessibilityLabel, or mark it decorative (accessible={false}).',
};

/** `Text`, `ListItem.Title`: the name an element is written with. */
export const elementName = (name: { type: string; name?: string; object?: unknown; property?: unknown }): string => {
  const node = name as ElementNameNode;
  return node.type === 'JSXMemberExpression' ? `${elementName(node.object)}.${node.property.name}` : node.name;
};

const nameOf = (element: JsxElement) => elementName(element.openingElement.name);

const attributes = (element: JsxElement) => element.openingElement.attributes;

const attribute = (element: JsxElement, names: string[]) =>
  attributes(element).find(
    (node): node is JsxAttribute => node.type === 'JSXAttribute' && names.includes(node.name.name),
  );

/** What a prop is set to: a literal's value, an expression's node, `true` for a bare prop. */
const propValue = (prop: JsxAttribute): unknown => {
  const value = prop.value;
  if (value === null) return true;
  if (value.type === 'Literal') return value.value;
  const expression = value.type === 'JSXExpressionContainer' ? value.expression : value;
  if (expression.type === 'Literal') return expression.value;
  if (expression.type === 'Identifier' && expression.name === 'undefined') return undefined;
  if (expression.type === 'TemplateLiteral' && expression.expressions.length === 0) {
    return expression.quasis.map((quasi) => quasi.value.cooked).join('');
  }
  return expression;
};

/**
 * A prop that may hold text: anything but an empty or blank string, null,
 * undefined or false. An expression (a translation, a value) counts: its text
 * is only known at run time.
 */
const hasValue = (element: JsxElement, names: string[]) => {
  const prop = attribute(element, names);
  if (!prop) return false;
  const value = propValue(prop);
  if (typeof value === 'string') return value.trim() !== '';
  return value !== undefined && value !== null && value !== false;
};

const isPropOneOf = (element: JsxElement, name: string, expected: unknown[]) => {
  const prop = attribute(element, [name]);
  return !!prop && expected.includes(propValue(prop));
};

/** Kept from screen readers: the element and all it holds. */
const hidesDescendants = (element: JsxElement) =>
  isPropOneOf(element, 'importantForAccessibility', ['no-hide-descendants']) ||
  isPropOneOf(element, 'accessibilityElementsHidden', [true]) ||
  isPropOneOf(element, 'aria-hidden', [true]);

/** Kept from screen readers: the element itself. */
const isDecorative = (element: JsxElement) =>
  isPropOneOf(element, 'accessible', [false]) ||
  isPropOneOf(element, 'importantForAccessibility', ['no']) ||
  hidesDescendants(element);

/**
 * A spread that names the element, or keeps it from screen readers: a label
 * function's result, props passed through (`{...props}`, `{...rest}`) whose
 * name is the caller's to give, or an object written in place that sets a name
 * prop or `accessible: false`, in every branch of a condition.
 */
const spreadCovers = (argument: AstNode, options: A11yOptions): boolean => {
  switch (argument.type) {
    case 'CallExpression':
      return argument.callee.type === 'Identifier' && options.labelFunctions.includes(argument.callee.name);
    case 'Identifier':
    case 'MemberExpression':
      return true;
    case 'ObjectExpression':
      return argument.properties.some((property) => {
        if (property.type === 'SpreadElement') return spreadCovers(property.argument, options);
        const name = property.key.name ?? property.key.value;
        if (name === 'accessible') return property.value.type === 'Literal' && property.value.value === false;
        return options.nameProps.includes(name as string);
      });
    case 'ConditionalExpression':
      return spreadCovers(argument.consequent, options) && spreadCovers(argument.alternate, options);
    case 'LogicalExpression':
      // `own && {...}` spreads nothing when `own` is false; `own ?? {...}` and
      // `own || {...}` spread the object whenever `own` gives nothing.
      return argument.operator !== '&&' && spreadCovers(argument.right, options);
    default:
      return false;
  }
};

const spreadsName = (element: JsxElement, options: A11yOptions) =>
  attributes(element).some((node) => node.type === 'JSXSpreadAttribute' && spreadCovers(node.argument, options));

/** A name prop, a spread that names it, or `alt` on a component that reads it (React Native's `Image`). */
const hasOwnName = (element: JsxElement, options: A11yOptions) =>
  hasValue(element, options.nameProps) ||
  spreadsName(element, options) ||
  (options.altComponents.includes(nameOf(element)) && hasValue(element, ['alt']));

/** A text component's content: any text, or any value. `{amount}` in a Text is text. */
const textContentIn = (children: AstNode[]) =>
  children.some((child) => {
    if (child.type === 'JSXText') return child.value.trim() !== '';
    if (child.type !== 'JSXExpressionContainer') return true;
    const expression = child.expression;
    if (expression.type === 'JSXEmptyExpression') return false;
    if (expression.type === 'Literal') return expression.value !== null && expression.value !== '';
    return true;
  });

/**
 * What a variable holds, when a block round it declares it with a value:
 * `{content}` after `const content = <Text>…</Text>` in the same component.
 */
const localValue = (identifier: Identifier): AstNode | undefined => {
  for (let node = identifier.parent; node; node = node.parent) {
    if (node.type !== 'BlockStatement' && node.type !== 'Program') continue;
    for (const statement of node.body) {
      if (statement.type !== 'VariableDeclaration') continue;
      for (const { id, init } of statement.declarations) {
        // Not one it is used in: `const x = <View>{x}</View>` would never end.
        const within = !!init && identifier.start >= init.start && identifier.end <= init.end;
        if (id.type === 'Identifier' && id.name === identifier.name && init && !within) return init;
      }
    }
  }
  return undefined;
};

/**
 * Visible text, or a name, somewhere in these children: a text component with
 * content, a named element, an element's text prop, or text written straight
 * in (a string, a translation call or tagged template, `children` passed
 * through). A variable
 * counts by what it holds when the component declares it; any other (`{icon}`
 * from props) does not: it is as likely an element as text.
 *
 * `seen` holds the values of the variables followed to get here, so variables
 * that hold each other (`var a = b; var b = a`) end with no text rather than
 * going round for ever.
 */
const childrenHaveText = (children: AstNode[], options: A11yOptions, seen: Set<AstNode> = new Set()): boolean =>
  children.some((child) => {
    if (child.type === 'JSXText') return child.value.trim() !== '';
    if (child.type === 'JSXExpressionContainer') return expressionHasText(child.expression, options, seen);
    if (child.type === 'JSXFragment') return childrenHaveText(child.children, options, seen);
    if (child.type === 'JSXElement') return elementHasText(child, options, seen);
    return false;
  });

const drawsNothing = (node: AstNode) =>
  (node.type === 'Literal' && (node.value === null || node.value === false)) ||
  (node.type === 'Identifier' && node.name === 'undefined');

const expressionHasText = (expression: AstNode, options: A11yOptions, seen: Set<AstNode>): boolean => {
  switch (expression.type) {
    case 'Literal':
      return typeof expression.value === 'string' && expression.value.trim() !== '';
    case 'TemplateLiteral':
    case 'CallExpression':
    case 'TaggedTemplateExpression':
      return true;
    case 'Identifier': {
      if (expression.name === 'children') return true;
      const value = localValue(expression);
      return !!value && !seen.has(value) && expressionHasText(value, options, new Set([...seen, value]));
    }
    case 'MemberExpression':
      // `props.children` or `props['children']`.
      return (expression.computed ? expression.property.value : expression.property.name) === 'children';
    case 'JSXElement':
      return elementHasText(expression, options, seen);
    case 'JSXFragment':
      return childrenHaveText(expression.children, options, seen);
    case 'LogicalExpression':
      return expressionHasText(expression.right, options, seen);
    case 'ConditionalExpression': {
      // Each branch that draws something has to name it: a spinner in place of
      // the label leaves the control without one. A branch that draws nothing
      // is `a && b`.
      const drawn = [expression.consequent, expression.alternate].filter((branch) => !drawsNothing(branch));
      return drawn.length > 0 && drawn.every((branch) => expressionHasText(branch, options, seen));
    }
    default:
      return false;
  }
};

/**
 * Text a text component reads out beside an image inside it: its own text and
 * values, or an element in it with text. An element without (the image
 * itself) adds none.
 */
const textBeside = (children: AstNode[], options: A11yOptions) =>
  children.some((child) => {
    if (child.type === 'JSXElement') return elementHasText(child, options);
    if (child.type === 'JSXFragment') return childrenHaveText(child.children, options);
    return textContentIn([child]);
  });

const elementHasText = (element: JsxElement, options: A11yOptions, seen?: Set<AstNode>): boolean => {
  if (hidesDescendants(element)) return false;
  if (options.textComponents.includes(nameOf(element))) return textContentIn(element.children);
  return (
    options.namedComponents.includes(nameOf(element)) ||
    hasOwnName(element, options) ||
    hasValue(element, options.textProps) ||
    childrenHaveText(element.children, options, seen)
  );
};

/**
 * The options' JSON schema, from the defaults: each list an array of names,
 * each pattern a string, nothing else. oxlint checks options set in `rules`
 * against it, so a string where a list belongs, or a misspelt option, stops
 * the run instead of matching substrings or being ignored.
 */
export const OPTIONS_SCHEMA: {
  type: 'object';
  properties: Record<keyof A11yOptions, object>;
  additionalProperties: false;
} = {
  type: 'object',
  properties: Object.fromEntries(
    Object.entries(DEFAULT_OPTIONS).map(([key, value]) => [
      key,
      typeof value === 'string' ? { type: 'string' } : { type: 'array', items: { type: 'string' } },
    ]),
  ) as Record<keyof A11yOptions, object>,
  additionalProperties: false,
};

const accessibleName = {
  meta: {
    type: 'problem',
    docs: { description: 'Require an accessible name on every control, text input and meaningful non-text element' },
    messages: MESSAGES,
    schema: [OPTIONS_SCHEMA],
  },
  create(context: RuleContext) {
    const options: A11yOptions = { ...DEFAULT_OPTIONS, ...context.options[0] };
    if (options.ignore && new RegExp(options.ignore).test(context.filename)) return {};
    const imageModules = options.imageModules ? new RegExp(options.imageModules) : undefined;
    const importedImages = new Set<string>();

    const isControl = (element: JsxElement) =>
      options.controls.includes(nameOf(element)) ||
      (!options.textComponents.includes(nameOf(element)) && attribute(element, options.interactionProps) !== undefined);
    const isNamed = (element: JsxElement) => options.namedComponents.includes(nameOf(element));

    /**
     * An image inside a control, or inside an element that is named or hidden,
     * takes no name of its own: the control or the element carries it. So does
     * one inside a text component with text, or inside an `accessible` element
     * with text: React Native makes either one accessibility element, which
     * reads its text, and never focuses the image on its own.
     */
    const coveredByAncestor = (element: JsxElement) => {
      for (let node = element.parent; node; node = node.parent) {
        if (node.type !== 'JSXElement') continue;
        if (isControl(node) || hasOwnName(node, options) || hidesDescendants(node)) return true;
        if (options.textComponents.includes(nameOf(node)) && textBeside(node.children, options)) return true;
        if (isPropOneOf(node, 'accessible', [true]) && childrenHaveText(node.children, options)) return true;
      }
      return false;
    };

    const report = (element: JsxElement, messageId: keyof typeof MESSAGES) =>
      context.report({ node: element.openingElement, messageId });

    return {
      ImportDeclaration(node: ImportDeclaration) {
        if (!imageModules?.test(node.source.value)) return;
        for (const specifier of node.specifiers) importedImages.add(specifier.local.name);
      },
      JSXElement(element: JsxElement) {
        if (isNamed(element) || isDecorative(element) || hasOwnName(element, options)) return;
        const name = nameOf(element);
        if (options.inputs.includes(name)) {
          if (!hasValue(element, options.inputNameProps)) report(element, 'input');
        } else if (isControl(element)) {
          if (!hasValue(element, options.textProps) && !childrenHaveText(element.children, options))
            report(element, 'control');
        } else if (options.images.includes(name) || importedImages.has(name)) {
          if (!coveredByAncestor(element)) report(element, 'image');
        }
      },
    };
  },
};

const plugin: { meta: { name: string }; rules: Record<string, unknown> } = {
  meta: { name: 'a11y' },
  rules: { 'accessible-name': accessibleName },
};

export default plugin;
