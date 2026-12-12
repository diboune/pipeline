import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as YAML from "yaml";
import { ActionRoot } from "./action.gen.ts";
import { WorkflowRootStrict } from "./workflow.gen.ts";

export class YamlError extends Data.TaggedError("YamlError")<{ readonly cause: unknown }> {}

const parse = (text: string) =>
  Effect.try({
    try: () => YAML.parse(text) as unknown,
    catch: (cause) => new YamlError({ cause }),
  });

const stringify = (value: unknown) => YAML.stringify(value, { lineWidth: 0 });

const options = { onExcessProperty: "error" } as const;

export const decodeWorkflow = (text: string) =>
  parse(text).pipe(Effect.flatMap(Schema.decodeUnknownEffect(WorkflowRootStrict, options)));

export const encodeWorkflow = (workflow: WorkflowRootStrict) =>
  Schema.encodeUnknownEffect(WorkflowRootStrict, options)(workflow).pipe(Effect.map(stringify));

export const decodeAction = (text: string) =>
  parse(text).pipe(Effect.flatMap(Schema.decodeUnknownEffect(ActionRoot, options)));

export const encodeAction = (action: ActionRoot) =>
  Schema.encodeUnknownEffect(ActionRoot, options)(action).pipe(Effect.map(stringify));
