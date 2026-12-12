import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

export type Context =
  | "github"
  | "inputs"
  | "vars"
  | "secrets"
  | "env"
  | "needs"
  | "jobs"
  | "strategy"
  | "matrix"
  | "steps"
  | "job"
  | "runner"
  | "hashFiles"
  | "always"
  | "success"
  | "failure"
  | "cancelled";

/** A `${{ }}` expression that reads the contexts `C` and evaluates to a `T`. */
export class Expr<out C extends Context = Context, out T = unknown> {
  declare readonly context?: C;
  declare readonly value?: T;
  constructor(
    readonly source: string,
    readonly atomic = false,
  ) {}
  toString() {
    return `\${{ ${this.source} }}`;
  }
}

/** Text with `${{ }}` parts inside, like `ci-${{ github.ref }}`. */
export class Template<out C extends Context = Context> extends Expr<C, string> {
  constructor(
    source: string,
    readonly text: string,
  ) {
    super(source, true);
  }
  override toString() {
    return this.text;
  }
}

export type E<T, C extends Context> = [C] extends [never] ? T : T | Expr<C>;

// Schemas used by the generated code.

export const Text = Schema.String.check(Schema.isPattern(/^(?![\s\S]*\$\{\{)/));

const whole = /^\$\{\{((?:(?!\}\})[\s\S])*)\}\}$/;

const TemplateToString = Schema.instanceOf(Template).pipe(
  Schema.encodeTo(Schema.String, {
    decode: SchemaGetter.forbidden(() => "Text is decoded as a string, not a Template"),
    encode: SchemaGetter.transform((template: Template) => template.text),
  }),
);

const WholeExprFromString = Schema.instanceOf(Expr).pipe(
  Schema.encodeTo(Schema.String.check(Schema.isPattern(whole)), {
    decode: SchemaGetter.transform((text: string) => new Expr(whole.exec(text)![1]!.trim())),
    encode: SchemaGetter.transform((expr: Expr) => expr.toString()),
  }),
);

export const ExprFromString: Schema.Codec<Expr<never>, string> = Schema.Union([
  TemplateToString,
  WholeExprFromString,
]) as never;

// Operands: an expression or a literal.

export type Literal = string | number | boolean | null;
export type Operand = Literal | Expr<Context, unknown>;
export type ContextOf<X> = X extends Expr<infer C, unknown> ? C : never;
export type ValueOf<X> = X extends Expr<Context, infer T> ? T : X;
/** An operand that can stand where an `A` is compared. */
export type Like<A> = ValueOf<A> | Expr<Context, ValueOf<A>>;

const literal = (value: Literal) =>
  typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : String(value);

const operand = (value: Operand) =>
  value instanceof Expr ? (value.atomic ? value.source : `(${value.source})`) : literal(value);

const call = <C extends Context, T>(name: string, args: ReadonlyArray<Operand>) =>
  new Expr<C, T>(
    `${name}(${args.map((arg) => (arg instanceof Expr ? arg.source : literal(arg))).join(", ")})`,
    true,
  );

const identifier = /^[A-Za-z_][A-Za-z0-9_-]*$/;

const path = <C extends Context, T>(root: string, keys: ReadonlyArray<string>) =>
  new Expr<C, T>(
    keys.reduce(
      (source, key) => (identifier.test(key) ? `${source}.${key}` : `${source}[${literal(key)}]`),
      root,
    ),
    true,
  );

// Context accessors.

/** The `github` context: https://docs.github.com/actions/reference/contexts-reference#github-context */
export interface GithubContext {
  action: string;
  action_path: string;
  action_ref: string;
  action_repository: string;
  action_status: string;
  actor: string;
  actor_id: string;
  api_url: string;
  base_ref: string;
  env: string;
  event: unknown;
  event_name: string;
  event_path: string;
  graphql_url: string;
  head_ref: string;
  job: string;
  path: string;
  ref: string;
  ref_name: string;
  ref_protected: boolean;
  ref_type: "branch" | "tag";
  repository: string;
  repository_id: string;
  repository_owner: string;
  repository_owner_id: string;
  repositoryUrl: string;
  retention_days: string;
  run_id: string;
  run_number: string;
  run_attempt: string;
  secret_source: "None" | "Actions" | "Codespaces" | "Dependabot";
  server_url: string;
  sha: string;
  token: string;
  triggering_actor: string;
  workflow: string;
  workflow_ref: string;
  workflow_sha: string;
  workspace: string;
}

export interface RunnerContext {
  name: string;
  os: "Linux" | "Windows" | "macOS";
  arch: "X86" | "X64" | "ARM" | "ARM64";
  temp: string;
  tool_cache: string;
  debug: "1";
  environment: "github-hosted" | "self-hosted";
}

export interface JobContext {
  status: "success" | "failure" | "cancelled";
  check_run_id: number;
  container: unknown;
  services: unknown;
}

export interface StrategyContext {
  "fail-fast": boolean;
  "job-index": number;
  "job-total": number;
  "max-parallel": number;
}

export type Result = "success" | "failure" | "cancelled" | "skipped";

export function github<K extends keyof GithubContext>(key: K): Expr<"github", GithubContext[K]>;
export function github(key: "event", ...keys: ReadonlyArray<string>): Expr<"github", unknown>;
export function github(...keys: ReadonlyArray<string>) {
  return path("github", keys);
}

export const runner = <K extends keyof RunnerContext>(key: K) =>
  path<"runner", RunnerContext[K]>("runner", [key]);

export function job<K extends keyof JobContext>(key: K): Expr<"job", JobContext[K]>;
export function job(
  key: "container" | "services",
  ...keys: ReadonlyArray<string>
): Expr<"job", unknown>;
export function job(...keys: ReadonlyArray<string>) {
  return path("job", keys);
}

export const strategy = <K extends keyof StrategyContext>(key: K) =>
  path<"strategy", StrategyContext[K]>("strategy", [key]);

export const secrets = (name: string) => path<"secrets", string>("secrets", [name]);
export const vars = (name: string) => path<"vars", string>("vars", [name]);
export const env = (name: string) => path<"env", string>("env", [name]);
export const inputs = (name: string) => path<"inputs", unknown>("inputs", [name]);
export const matrix = (...keys: [string, ...Array<string>]) =>
  path<"matrix", unknown>("matrix", keys);

export function needs(job: string, key: "result"): Expr<"needs", Result>;
export function needs(job: string, key: "outputs", name: string): Expr<"needs", string>;
export function needs(...keys: ReadonlyArray<string>) {
  return path("needs", keys);
}

export function jobs(job: string, key: "result"): Expr<"jobs", Result>;
export function jobs(job: string, key: "outputs", name: string): Expr<"jobs", string>;
export function jobs(...keys: ReadonlyArray<string>) {
  return path("jobs", keys);
}

export function steps(step: string, key: "outcome" | "conclusion"): Expr<"steps", Result>;
export function steps(step: string, key: "outputs", name: string): Expr<"steps", string>;
export function steps(...keys: ReadonlyArray<string>) {
  return path("steps", keys);
}

/** Reads a property of an expression's value, like `fromJSON(x).a.b`. */
export const get = <X extends Expr>(value: X, ...keys: [string, ...Array<string>]) =>
  path<ContextOf<X>, unknown>(operand(value), keys);

// Operators.

const binary =
  (operator: string) =>
  <A extends Operand, B extends Operand & Like<A>>(a: A, b: B) =>
    new Expr<ContextOf<A> | ContextOf<B>, boolean>(`${operand(a)} ${operator} ${operand(b)}`);

export const eq = binary("==");
export const ne = binary("!=");
export const lt = binary("<");
export const le = binary("<=");
export const gt = binary(">");
export const ge = binary(">=");

export const and = <const X extends ReadonlyArray<Operand>>(...values: X) =>
  new Expr<ContextOf<X[number]>, ValueOf<X[number]>>(values.map(operand).join(" && "));

export const or = <const X extends ReadonlyArray<Operand>>(...values: X) =>
  new Expr<ContextOf<X[number]>, ValueOf<X[number]>>(values.map(operand).join(" || "));

export const not = <X extends Operand>(value: X) =>
  new Expr<ContextOf<X>, boolean>(`!${operand(value)}`, true);

// Functions: https://docs.github.com/actions/reference/evaluate-expressions-in-workflows-and-actions#functions

export const contains = <A extends Operand, B extends Operand>(search: A, item: B) =>
  call<ContextOf<A> | ContextOf<B>, boolean>("contains", [search, item]);

export const startsWith = <A extends Operand, B extends Operand>(text: A, prefix: B) =>
  call<ContextOf<A> | ContextOf<B>, boolean>("startsWith", [text, prefix]);

export const endsWith = <A extends Operand, B extends Operand>(text: A, suffix: B) =>
  call<ContextOf<A> | ContextOf<B>, boolean>("endsWith", [text, suffix]);

export const format = <const X extends ReadonlyArray<Operand>>(template: string, ...values: X) =>
  call<ContextOf<X[number]>, string>("format", [template, ...values]);

export const join = <A extends Operand, B extends Operand = never>(array: A, separator?: B) =>
  call<ContextOf<A> | ContextOf<B>, string>(
    "join",
    separator === undefined ? [array] : [array, separator],
  );

export const toJSON = <X extends Operand>(value: X) =>
  call<ContextOf<X>, string>("toJSON", [value]);

export const fromJSON = <T = unknown, X extends Operand = Operand>(json: X) =>
  call<ContextOf<X>, T>("fromJSON", [json]);

export const hashFiles = (...patterns: [string, ...Array<string>]) =>
  call<"hashFiles", string>("hashFiles", patterns);

export const success = () => call<"success", boolean>("success", []);
export const always = () => call<"always", boolean>("always", []);
export const cancelled = () => call<"cancelled", boolean>("cancelled", []);
export const failure = () => call<"failure", boolean>("failure", []);

/** Builds text with `${{ }}` parts: expr`ci-${github("ref")}` gives `ci-${{ github.ref }}`. */
export const expr = <const X extends ReadonlyArray<Operand>>(
  strings: TemplateStringsArray,
  ...values: X
): Template<ContextOf<X[number]>> => {
  const text = strings.reduce(
    (out, part, i) => out + part + (i < values.length ? String(values[i]) : ""),
    "",
  );
  const pattern = strings
    .map((part) => part.replaceAll("{", "{{").replaceAll("}", "}}"))
    .join("{N}");
  let index = 0;
  const source = format(
    pattern.replaceAll("{N}", () => `{${index++}}`),
    ...values,
  ).source;
  return new Template(source, text);
};
