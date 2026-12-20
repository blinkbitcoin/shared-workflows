import type { Action } from '../domain/ir.mts';
import type { RequirementKind } from '../domain/requirements.mts';
import type { FixtureRequest, StepContext, StepDefinition } from '../domain/step-definition.mts';
/**
 * The parameters a Cucumber Expression captures, one string per `{…}`: every parameter
 * reaches the builder as a string, `{int}` included.
 */
export type ExpressionParams<Expression extends string> = Expression extends `${string}{${string}}${infer Rest}` ? [string, ...ExpressionParams<Rest>] : [];
/** A builder: the expression's parameters, then the step's context. Null declines the step. */
export type Builder<Expression extends string> = (...args: [...ExpressionParams<Expression>, StepContext]) => readonly Action[] | null;
export type StepOptions = {
    /** What the scenario needs to run once it uses this step (`physical-device:camera`, …). */
    readonly requires?: readonly RequirementKind[];
    /** Fixtures run before the step's own actions. */
    readonly fixtures?: readonly FixtureRequest[];
    /** Breaks a tie with another definition matching the same step: the higher one wins. */
    readonly priority?: number;
};
/** A step of any keyword: `step('I tap {string}', (label) => [tap(text(label))])`. */
export declare const step: <Expression extends string>(expression: Expression, build: Builder<Expression>, options?: StepOptions) => StepDefinition;
/**
 * Steps only one keyword matches (with the `And`/`But` after it). Capitalised as in
 * cucumber-js; a module exporting `then` would make itself awaitable.
 */
export declare const Given: <Expression extends string>(expression: Expression, build: Builder<Expression>, options?: StepOptions) => StepDefinition;
export declare const When: <Expression extends string>(expression: Expression, build: Builder<Expression>, options?: StepOptions) => StepDefinition;
export declare const Then: <Expression extends string>(expression: Expression, build: Builder<Expression>, options?: StepOptions) => StepDefinition;
export declare const fixture: (name: string, params?: FixtureRequest['params']) => FixtureRequest;
/**
 * Turns a plain-English precondition table (`phrase -> key`) into `Given` step definitions.
 * Keeps domain wording in `.feature` files while hiding internal scenario or fixture keys.
 */
export declare const scenarioPreconditions: <Key extends string>(scenarios: Readonly<Record<string, Key>>, build: (key: Key, context: StepContext) => readonly Action[] | null, options?: StepOptions) => readonly StepDefinition[];
