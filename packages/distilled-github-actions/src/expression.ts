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

export class Expr<out C extends Context = Context> {
  declare readonly context?: C;
  constructor(readonly source: string) {}
  toString() {
    return `\${{ ${this.source} }}`;
  }
}

export type E<T, C extends Context> = [C] extends [never] ? T : T | Expr<C>;

export const Text = Schema.String.check(Schema.isPattern(/^(?![\s\S]*\$\{\{)/));

const whole = /^\$\{\{((?:(?!\}\})[\s\S])*)\}\}$/;

export const Expression: Schema.Codec<Expr<never>, string> = Schema.instanceOf(Expr).pipe(
  Schema.encodeTo(Schema.String.check(Schema.isPattern(whole)), {
    decode: SchemaGetter.transform((text: string) => new Expr(whole.exec(text)![1]!.trim())),
    encode: SchemaGetter.transform((expr: Expr) => expr.toString()),
  }),
) as never;
