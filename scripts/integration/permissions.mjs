#!/usr/bin/env node
// The GITHUB_TOKEN permissions GitHub would give each job of an integration
// scenario's caller workflow (scripts/integration/run.sh), keyed by the name
// act gives the job, so the fake GitHub can refuse a write the job's
// `permissions:` would not allow. act hands every job one all-powerful token.
//
//   permissions.mjs --caller FILE --repository OWNER/NAME=DIR [--repository ...] [--default read|write]
//
// It prints {"jobs": {"<act job name>": {"<scope>": "none|read|write", ...}}}
// on stdout, every scope GitHub defines listed in every job, `none` included.
// Exit 1 names, in a `::error::` line, the job and scope a called workflow asks
// for above what its caller grants (GitHub refuses to start such a run), or a
// file or `uses:` it cannot read; exit 2 is a usage error.
//
// A `uses: ./.github/workflows/X.yml` resolves against the repository the file
// holding it lives in: the directory above its `.github/workflows/`. A
// `uses: OWNER/NAME/.github/workflows/X.yml@REF` resolves against the DIR its
// --repository names, whatever REF says: the harness checks out the commit.
//
// act's job names, as its JSON log's `job` field gives them (act pads that
// field with spaces to the longest name in the stage; trim it before joining):
//   a job of the caller        <caller's name:, else its file name>/<job>
//   a job of a called workflow <calling job>/<called workflow's name:, else its file name>/<job>
// where <job> and <calling job> are the job's `name:` (its expressions
// evaluated) or else its key, with `-N` (from 1) after it when its matrix has
// more than one leg. Only the nearest calling job prefixes a called job, so a
// job two calls deep loses the outer one: publish-beta's prepare job calling
// build-prepare.yml logs as `Prepare/Build prepare/Prepare`.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

export const USAGE =
  'usage: permissions.mjs --caller FILE --repository OWNER/NAME=DIR [--repository ...] [--default read|write]';

const LEVELS = { none: 0, read: 1, write: 2 };

// The scopes a `permissions:` block may set, with the levels above none each
// one takes, as listed under "Defining access for the GITHUB_TOKEN scopes":
// https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions
// `models` (GitHub Models, read or none) is GitHub's too, though that list
// leaves it out. `metadata` is no key there: every token reads it.
export const SCOPES = {
  actions: ['read', 'write'],
  'artifact-metadata': ['read', 'write'],
  attestations: ['read', 'write'],
  checks: ['read', 'write'],
  'code-quality': ['read', 'write'],
  contents: ['read', 'write'],
  'copilot-requests': ['write'],
  deployments: ['read', 'write'],
  discussions: ['read', 'write'],
  'id-token': ['write'],
  issues: ['read', 'write'],
  models: ['read'],
  packages: ['read', 'write'],
  pages: ['read', 'write'],
  'pull-requests': ['read', 'write'],
  'security-events': ['read', 'write'],
  statuses: ['read', 'write'],
  'vulnerability-alerts': ['read'],
};

/** A grant: every scope at LEVEL_OF(scope, its levels), and metadata read. */
function grantWith(levelOf) {
  const grant = {};
  for (const [scope, levels] of Object.entries(SCOPES)) grant[scope] = levelOf(scope, levels);
  grant.metadata = 'read';
  return grant;
}

const highest = (levels) => levels[levels.length - 1];

// A repository's default token, "Workflow permissions" in its Actions settings:
// https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository#setting-the-permissions-of-the-github_token-for-your-repository
// `read`, the default for a new repository, reads contents and packages;
// `write` is "read and write access for all permissions": here each scope at
// the most it takes, except id-token and copilot-requests, which a workflow
// only ever gets by asking.
export const REPOSITORY_DEFAULTS = {
  read: grantWith((scope) => (scope === 'contents' || scope === 'packages' ? 'read' : 'none')),
  write: grantWith((scope, levels) => (scope === 'id-token' || scope === 'copilot-requests' ? 'none' : highest(levels))),
};

/**
 * The grant a `permissions:` BLOCK sets (workflow-syntax#permissions):
 * `read-all` and `write-all` every scope at read (none where it has no read)
 * or at the most it takes, and a map the scopes it names, every other at none
 * (`{}` all of them). WHERE names the block in an error.
 */
export function grantOf(block, where) {
  if (block === 'read-all') return grantWith((_, levels) => (levels.includes('read') ? 'read' : 'none'));
  if (block === 'write-all') return grantWith((_, levels) => highest(levels));
  if (block === null || typeof block !== 'object' || Array.isArray(block)) {
    throw new Error(`${where}: permissions is ${JSON.stringify(block)}, not read-all, write-all or a map of scopes`);
  }
  const grant = grantWith(() => 'none');
  for (const [scope, level] of Object.entries(block)) {
    if (!(scope in SCOPES)) throw new Error(`${where}: permissions names ${scope}, which is no GITHUB_TOKEN scope`);
    if (level !== 'none' && !SCOPES[scope].includes(level)) {
      throw new Error(`${where}: permissions sets ${scope} to ${JSON.stringify(level)}, not one of none, ${SCOPES[scope].join(', ')}`);
    }
    grant[scope] = level;
  }
  return grant;
}

/** A workflow file's text as an object, through yq like every other reader here. */
export function parseWorkflow(file) {
  let workflow;
  try {
    workflow = JSON.parse(execFileSync('yq', ['-o=json', '.', '-'], { input: file.text, encoding: 'utf8', stdio: 'pipe' }));
  } catch (error) {
    throw new Error(`${file.path} is not YAML yq can read: ${String(error.stderr || error.message).trim()}`);
  }
  if (workflow === null || typeof workflow !== 'object' || Array.isArray(workflow)) {
    throw new Error(`${file.path} is not a workflow: its top level is not a map`);
  }
  return workflow;
}

// The expressions a job name or a `with:` value may hold, as far as act's
// names need them: literals, inputs.*, matrix.* and strategy.*, fromJSON and
// format, !, ==, !=, &&, || and parentheses, with GitHub's rules (docs: reference/workflows-and-actions/expressions):
// strings compare ignoring case, other mixed types as numbers, && and || give
// an operand. Anything else is refused, never guessed.

/** A value no expression may read: a `with:` value the resolver could not evaluate. */
const UNKNOWN = Symbol('unknown');

/** An expression that reads what only the run itself knows: an earlier job's output, or an input made from one. */
class RunTimeValue extends Error {}

/** What stands in a matrix leg for a list only the run knows. */
const RUN_TIME_LEG = '<known only in the run>';

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|'((?:[^']|'')*)'|(==|!=|&&|\|\||[!().,])|([A-Za-z_][\w-]*))/y;

function tokenize(expression) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < expression.length) {
    if (/^\s*$/.test(expression.slice(TOKEN.lastIndex))) break;
    const start = TOKEN.lastIndex;
    const match = TOKEN.exec(expression);
    if (!match) throw new Error(`cannot read ${JSON.stringify(expression)} past ${JSON.stringify(expression.slice(start))}`);
    if (match[1] !== undefined) tokens.push({ value: Number(match[1]) });
    else if (match[2] !== undefined) tokens.push({ value: match[2].replaceAll("''", "'") });
    else if (match[3] !== undefined) tokens.push({ operator: match[3] });
    else tokens.push({ word: match[4] });
  }
  return tokens;
}

const LITERALS = { true: true, false: false, null: null };

const FUNCTIONS = {
  fromJSON: (text) => JSON.parse(asText(text)),
  format: (text, ...values) => asText(text).replace(/\{(\d+)\}/g, (_, index) => asText(values[Number(index)] ?? null)),
};

function truthy(value) {
  return !(value === false || value === null || value === 0 || value === '' || Number.isNaN(value));
}

function asNumber(value) {
  if (value === null) return 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  return Number(value);
}

function equal(left, right) {
  if (typeof left === 'string' && typeof right === 'string') return left.toLowerCase() === right.toLowerCase();
  if (typeof left === typeof right) return left === right;
  return asNumber(left) === asNumber(right);
}

/** EXPRESSION's value over CONTEXT ({ inputs, matrix, strategy }, any absent). */
export function evaluate(expression, context) {
  const tokens = tokenize(expression);
  let at = 0;
  const peek = (operator) => tokens[at]?.operator === operator;
  const expect = (operator) => {
    if (!peek(operator)) throw new Error(`${JSON.stringify(expression)} lacks ${operator}`);
    at += 1;
  };
  const binary = (operators, next, combine) => () => {
    let value = next();
    while (operators.some(peek)) {
      const operator = tokens[at].operator;
      at += 1;
      value = combine(operator, value, next());
    }
    return value;
  };
  const primary = () => {
    const token = tokens[at];
    at += 1;
    if (token === undefined) throw new Error(`${JSON.stringify(expression)} ends too soon`);
    if ('value' in token) return token.value;
    if (token.operator === '!') return !truthy(primary());
    if (token.operator === '(') {
      const value = or();
      expect(')');
      return value;
    }
    if (token.word in LITERALS) return LITERALS[token.word];
    if (token.word in FUNCTIONS && peek('(')) {
      const given = [];
      do {
        at += 1;
        given.push(or());
      } while (peek(','));
      expect(')');
      return FUNCTIONS[token.word](...given);
    }
    if (token.word === 'needs') throw new RunTimeValue(`${JSON.stringify(expression)} reads needs, which only the run knows`);
    if (!['inputs', 'matrix', 'strategy'].includes(token.word) || !context[token.word]) {
      throw new Error(`${JSON.stringify(expression)} reads ${token.word ?? token.operator}, which the resolver cannot evaluate`);
    }
    let value = context[token.word];
    let name = token.word;
    while (peek('.')) {
      at += 1;
      const property = tokens[at];
      at += 1;
      if (property?.word === undefined) throw new Error(`${JSON.stringify(expression)} has a . with no name after it`);
      name = `${name}.${property.word}`;
      value = value !== null && typeof value === 'object' && Object.hasOwn(value, property.word) ? value[property.word] : null;
    }
    if (value === UNKNOWN) throw new RunTimeValue(`${JSON.stringify(expression)} reads ${name}, whose value the resolver could not evaluate`);
    return value;
  };
  const comparison = binary(['==', '!='], primary, (operator, left, right) => equal(left, right) === (operator === '=='));
  const and = binary(['&&'], comparison, (_, left, right) => (truthy(left) ? right : left));
  const or = binary(['||'], and, (_, left, right) => (truthy(left) ? left : right));
  const value = or();
  if (at < tokens.length) throw new Error(`${JSON.stringify(expression)} has more after its end`);
  return value;
}

function asText(value) {
  return value === null ? '' : String(value);
}

/**
 * VALUE with each `${{ }}` in it evaluated over CONTEXT: the value itself when
 * it is one expression and nothing else, as GitHub passes a `with:` value.
 */
export function interpolate(value, context) {
  if (typeof value !== 'string') return value;
  const whole = /^\$\{\{([\s\S]*?)\}\}$/.exec(value);
  if (whole && !whole[1].includes('}}')) return evaluate(whole[1], context);
  return value.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, expression) => asText(evaluate(expression, context)));
}

/** Whether the matrix axis GIVEN reads something only the run knows. */
function onlyInTheRun(given, inputs) {
  try {
    interpolate(given, { inputs });
    return false;
  } catch (error) {
    return error instanceof RunTimeValue;
  }
}

/**
 * The legs of a job's STRATEGY: one null leg without a matrix, else each
 * combination of its lists with `exclude` dropped and `include` merged into
 * every leg it matches or added as its own (workflow-syntax#jobsjob_idstrategymatrixinclude).
 * A list from an expression is what it gives over INPUTS; one that cannot be
 * evaluated, or a whole matrix from one, cannot be expanded here and is an error.
 * An axis only the run knows is one leg with a placeholder: how many legs there are
 * changes no job's permissions, and a job name made from it matches no real job.
 */
export function matrixLegs(strategy, where, inputs) {
  const matrix = strategy?.matrix;
  if (matrix === undefined) return [null];
  const list = (given, what) => {
    let value = given;
    try {
      value = interpolate(given, { inputs });
    } catch {
      // not a list then, which the error below says
    }
    if (!Array.isArray(value)) throw new Error(`${where}: its matrix ${what} is not a list, which the resolver cannot expand`);
    return value;
  };
  if (matrix === null || typeof matrix !== 'object' || Array.isArray(matrix)) list(null, 'itself');
  const { include = [], exclude = [], ...axes } = matrix;
  let legs = [];
  for (const [key, given] of Object.entries(axes)) {
    const values = onlyInTheRun(given, inputs) ? [RUN_TIME_LEG] : given;
    const start = legs.length === 0 ? [{}] : legs;
    legs = start.flatMap((leg) => list(values, key).map((value) => ({ ...leg, [key]: value })));
  }
  legs = legs.filter((leg) => !list(exclude, 'exclude').some((rule) => Object.entries(rule).every(([key, value]) => leg[key] === value)));
  const added = [];
  for (const extra of list(include, 'include')) {
    const matching = legs.filter((leg) => Object.keys(axes).every((key) => !(key in extra) || extra[key] === leg[key]));
    if (matching.length === 0) added.push({ ...extra });
    for (const leg of matching) Object.assign(leg, extra);
  }
  return [...legs, ...added];
}

/** The names act gives job ID (JOB) under INPUTS: one per leg, `-N` after each when there are more than one. */
function actNames(id, job, inputs, where) {
  const legs = matrixLegs(job.strategy, where, inputs);
  return legs.map((matrix, index) => {
    let name;
    try {
      name = asText(interpolate(String(job.name ?? id), { inputs, matrix, strategy: { 'job-index': index, 'job-total': legs.length } }));
    } catch (error) {
      throw new Error(`${where}: its name ${error.message}`);
    }
    return legs.length > 1 ? `${name}-${index + 1}` : name;
  });
}

/** The inputs a call by JOB passes to WORKFLOW: each `with:` value over CALLER_INPUTS, over the input's default. */
function calledInputs(workflow, job, callerInputs) {
  const declared = workflow.on?.workflow_call?.inputs ?? {};
  const inputs = {};
  const settle = (value, context) => {
    try {
      return interpolate(value, context);
    } catch {
      return UNKNOWN;
    }
  };
  for (const [name, input] of Object.entries(declared)) inputs[name] = settle(input?.default ?? null, {});
  for (const [name, value] of Object.entries(job.with ?? {})) inputs[name] = settle(value, { inputs: callerInputs });
  return inputs;
}

function compare(grant, ceiling) {
  return Object.keys(SCOPES).find((scope) => LEVELS[grant[scope]] > LEVELS[ceiling[scope]]);
}

/**
 * The GITHUB_TOKEN permissions of each job CALLER ({ path, text }) runs,
 * reusable calls followed through READ_WORKFLOW(uses, fromPath) -> { path, text },
 * under REPOSITORY_DEFAULT ('read' or 'write'): a Map from act's job name to
 * { scope: 'none' | 'read' | 'write' } for every scope in SCOPES and metadata.
 *
 * GitHub's rules (workflow-syntax#permissions and #jobsjob_idpermissions): a
 * job-level block replaces the workflow's, never merges with it, and a scope a
 * block leaves out is none; with no block anywhere the repository default
 * applies. A called workflow (reusable-workflows#access-and-permissions) starts
 * from what its calling job gets, and its blocks can keep or lower that, at
 * every level of nesting: "GITHUB_TOKEN permissions can only be the same or
 * more restrictive in nested workflows". Asking for more is an error naming
 * the job and the scope, as GitHub refuses to start such a run.
 */
export function jobPermissions({ caller, readWorkflow, repositoryDefault }) {
  const start = REPOSITORY_DEFAULTS[repositoryDefault];
  if (!start) throw new Error(`the repository default is ${JSON.stringify(repositoryDefault)}, not read or write`);
  const jobs = new Map();
  const visit = (file, workflow, { inherited, ceiling, prefix, inputs, chain }) => {
    const workflowName = workflow.name ?? path.basename(file.path);
    const top = workflow.permissions === undefined ? inherited : grantOf(workflow.permissions, file.path);
    for (const [id, job] of Object.entries(workflow.jobs ?? {})) {
      const where = `${file.path}: job ${id}`;
      const grant = job.permissions === undefined ? top : grantOf(job.permissions, where);
      const over = ceiling && compare(grant, ceiling);
      if (over) {
        throw new Error(
          `${where} asks for ${over}: ${grant[over]}, above the ${over}: ${ceiling[over]} its calling job ${prefix} grants; GitHub refuses to start the run`,
        );
      }
      const names = actNames(id, job, inputs, where);
      if (job.uses !== undefined) {
        let called;
        try {
          called = readWorkflow(job.uses, file.path);
        } catch (error) {
          throw new Error(`${where} calls ${job.uses}, which cannot be read: ${error.message}`);
        }
        if (chain.includes(called.path)) throw new Error(`${where} calls ${job.uses}, which is already in its chain of calls`);
        const calledWorkflow = parseWorkflow(called);
        const passed = calledInputs(calledWorkflow, job, inputs);
        for (const name of names) {
          visit(called, calledWorkflow, { inherited: grant, ceiling: grant, prefix: name, inputs: passed, chain: [...chain, called.path] });
        }
        continue;
      }
      for (const name of names) {
        const key = `${prefix === undefined ? '' : `${prefix}/`}${workflowName}/${name}`;
        const earlier = jobs.get(key);
        if (earlier && JSON.stringify(earlier) !== JSON.stringify(grant)) {
          throw new Error(`${where}: act names two jobs ${key} with different permissions, which the fake could not tell apart`);
        }
        jobs.set(key, grant);
      }
    }
  };
  visit(caller, parseWorkflow(caller), { inherited: start, ceiling: undefined, prefix: undefined, inputs: {}, chain: [caller.path] });
  return jobs;
}

/** The repository a workflow FILE lives in: the directory above its .github/workflows/. */
export function repositoryOf(file) {
  const directory = path.dirname(path.resolve(file));
  if (path.basename(directory) !== 'workflows' || path.basename(path.dirname(directory)) !== '.github') {
    throw new Error(`${file} is not under a .github/workflows directory, so a ./ call from it has no repository`);
  }
  return path.dirname(path.dirname(directory));
}

/**
 * A READ_WORKFLOW over REPOSITORIES (owner/name -> directory): `./` against
 * the calling file's own repository, OWNER/NAME/PATH@REF against its directory.
 */
export function workflowReader(repositories) {
  return (uses, fromPath) => {
    let file;
    if (uses.startsWith('./')) {
      file = path.join(repositoryOf(fromPath), uses.slice(2));
    } else {
      const call = /^([^/@]+\/[^/@]+)\/(\.github\/workflows\/[^@]+)@.+$/.exec(uses);
      if (!call) throw new Error('it is neither ./.github/workflows/FILE nor OWNER/NAME/.github/workflows/FILE@REF');
      const directory = repositories.get(call[1]);
      if (directory === undefined) throw new Error(`no --repository names ${call[1]}`);
      file = path.join(directory, call[2]);
    }
    return { path: file, text: readFileSync(file, 'utf8') };
  };
}

/** The command line: the jobs' permissions as JSON on STDOUT, 0; 1 an error GitHub would raise; 2 usage. */
export function main(argv, { stdout, stderr }) {
  let options;
  try {
    ({ values: options } = parseArgs({
      args: argv,
      options: {
        caller: { type: 'string' },
        repository: { type: 'string', multiple: true, default: [] },
        default: { type: 'string', default: 'read' },
      },
    }));
  } catch (error) {
    stderr.write(`permissions: ${error.message}\n${USAGE}\n`);
    return 2;
  }
  const repositories = new Map();
  for (const entry of options.repository) {
    const pair = /^([^/=]+\/[^/=]+)=(.+)$/.exec(entry);
    if (!pair) {
      stderr.write(`permissions: --repository ${entry} is not OWNER/NAME=DIR\n${USAGE}\n`);
      return 2;
    }
    repositories.set(pair[1], pair[2]);
  }
  if (options.caller === undefined || !(options.default in REPOSITORY_DEFAULTS)) {
    stderr.write(`permissions: --caller is required and --default is read or write\n${USAGE}\n`);
    return 2;
  }
  let jobs;
  try {
    const caller = { path: options.caller, text: readFileSync(options.caller, 'utf8') };
    jobs = jobPermissions({ caller, readWorkflow: workflowReader(repositories), repositoryDefault: options.default });
  } catch (error) {
    stderr.write(`::error::${error.message}\n`);
    return 1;
  }
  stdout.write(`${JSON.stringify({ jobs: Object.fromEntries(jobs) }, null, 2)}\n`);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2), process);
