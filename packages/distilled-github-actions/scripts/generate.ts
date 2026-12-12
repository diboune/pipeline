import { join } from "node:path";

type Ref = string | { type: string; required?: boolean; description?: string };

interface Definition {
  description?: string;
  context?: string[];
  mapping?: {
    properties?: Record<string, Ref>;
    "loose-key-type"?: string;
    "loose-value-type"?: string;
  };
  sequence?: { "item-type": string };
  "one-of"?: string[];
  string?: { constant?: string; "require-non-empty"?: boolean };
  "allowed-values"?: string[];
  boolean?: object;
  number?: object;
  null?: object;
}

const root = join(import.meta.dir, "..");
const spec = join(root, "../../spec");

const builtins: Record<string, { type: string; schema: string }> = {
  string: { type: "string | number | boolean | null", schema: "" },
  number: { type: "number", schema: "Schema.Number" },
  boolean: { type: "boolean", schema: "Schema.Boolean" },
  null: { type: "null", schema: "Schema.Null" },
  any: { type: "unknown", schema: "Schema.Unknown" },
  sequence: { type: "ReadonlyArray<unknown>", schema: "Schema.Array(Schema.Unknown)" },
  mapping: {
    type: "{ readonly [key: string]: unknown }",
    schema: "Schema.Record(Schema.String, Schema.Unknown)",
  },
};

// GitHub reads null, booleans and numbers as strings where a string is expected,
// and rejects ${{ }} where the definition allows no context.
const stringSchema = (context: string | undefined, nonEmpty = false) => {
  const text = context ? "Schema.String" : "Text";
  return nonEmpty
    ? `Schema.Union([${text}.check(Schema.isNonEmpty()), Schema.Number, Schema.Boolean])`
    : `Schema.Union([${text}, Schema.Number, Schema.Boolean, Schema.Null])`;
};

const pascal = (name: string) =>
  name
    .split(/[-_]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

const contextName = (entry: string) => entry.replace(/\(.*\)$/, "");

const doc = (text: string | undefined, indent = "") =>
  text
    ? `${indent}/** ${text.replaceAll("*/", "*\\/").split("\n").join(`\n${indent} * `)} */\n`
    : "";

const refType = (ref: Ref) => (typeof ref === "string" ? ref : ref.type);

const children = (definition: Definition): string[] => [
  ...(definition["one-of"] ?? []),
  ...(definition.sequence ? [definition.sequence["item-type"]] : []),
  ...Object.values(definition.mapping?.properties ?? {}).map(refType),
  ...(definition.mapping?.["loose-value-type"] ? [definition.mapping["loose-value-type"]] : []),
];

const generate = async (input: string, output: string, header: string) => {
  const { definitions } = (await Bun.file(join(spec, input)).json()) as {
    definitions: Record<string, Definition>;
  };
  const names = Object.keys(definitions);

  // A definition without its own context inherits the context of whatever uses it,
  // so it becomes generic over that context when some user has one.
  const generic = new Set<string>();
  for (let changed = true; changed;) {
    changed = false;
    for (const name of names) {
      const definition = definitions[name]!;
      if (!definition.context && !generic.has(name)) continue;
      for (const child of children(definition)) {
        if (child in definitions && !definitions[child]!.context && !generic.has(child)) {
          generic.add(child);
          changed = true;
        }
      }
    }
  }

  const contexts = new Map<string, string>();
  const contextOf = (name: string) => {
    const list = definitions[name]!.context;
    if (!list) return generic.has(name) ? "C" : undefined;
    contexts.set(
      name,
      [...new Set(list.map(contextName))].map((c) => JSON.stringify(c)).join(" | "),
    );
    return `Contexts[${JSON.stringify(name)}]`;
  };

  const typeRef = (ref: string, context: string | undefined): string => {
    const builtin = builtins[ref];
    if (builtin) return context ? `E<${builtin.type}, ${context}>` : builtin.type;
    return generic.has(ref) && context ? `${pascal(ref)}<${context}>` : pascal(ref);
  };

  const schemaRef = (ref: string, context: string | undefined): string => {
    const builtin = builtins[ref];
    if (ref === "string") {
      return context
        ? `Schema.Union([${stringSchema(context)}, ExprFromString])`
        : stringSchema(context);
    }
    if (builtin)
      return context ? `Schema.Union([${builtin.schema}, ExprFromString])` : builtin.schema;
    const id = generic.has(ref) && context ? `${pascal(ref)}InContext` : pascal(ref);
    return `Schema.suspend(() => ${id})`;
  };

  const body = (definition: Definition, context: string | undefined) => {
    if (definition["one-of"]) {
      return {
        type: definition["one-of"].map((ref) => typeRef(ref, context)).join(" | "),
        schema: `Schema.Union([${definition["one-of"].map((ref) => schemaRef(ref, context)).join(", ")}])`,
      };
    }
    if (definition["allowed-values"]) {
      const values = definition["allowed-values"].map((value) => JSON.stringify(value));
      return { type: values.join(" | "), schema: `Schema.Literals([${values.join(", ")}])` };
    }
    if (definition.string) {
      const { constant } = definition.string;
      if (constant !== undefined) {
        return {
          type: JSON.stringify(constant),
          schema: `Schema.Literal(${JSON.stringify(constant)})`,
        };
      }
      if (definition.string["require-non-empty"]) {
        return { type: "string | number | boolean", schema: stringSchema(context, true) };
      }
      return { type: builtins.string!.type, schema: stringSchema(context) };
    }
    if (definition.sequence) {
      const item = definition.sequence["item-type"];
      return {
        type: `ReadonlyArray<${typeRef(item, context)}>`,
        schema: `Schema.Array(${schemaRef(item, context)})`,
      };
    }
    if (definition.mapping) {
      const properties = Object.entries(definition.mapping.properties ?? {});
      const loose = definition.mapping["loose-value-type"];
      const fields = properties.map(([key, ref]) => {
        const required = typeof ref !== "string" && ref.required;
        const description = typeof ref === "string" ? undefined : ref.description;
        return {
          type: `${doc(description, "  ")}  readonly ${JSON.stringify(key)}${required ? "" : "?"}: ${typeRef(refType(ref), context)};`,
          schema: `  ${JSON.stringify(key)}: ${required ? schemaRef(refType(ref), context) : `Schema.optionalKey(${schemaRef(refType(ref), context)})`},`,
          value: typeRef(refType(ref), context),
        };
      });
      const struct = {
        type: `{\n${fields.map((field) => field.type).join("\n")}\n}`,
        schema: `Schema.Struct({\n${fields.map((field) => field.schema).join("\n")}\n})`,
      };
      if (!loose) return struct;
      const value = typeRef(loose, context);
      const rest = `{ readonly [key: string]: ${[value, ...fields.map((field) => field.value)].join(" | ")} }`;
      const record = `Schema.Record(Schema.String, ${schemaRef(loose, context)})`;
      if (fields.length === 0) return { type: rest, schema: record };
      return {
        type: `${struct.type} & ${rest}`,
        schema: `Schema.StructWithRest(${struct.schema}, [${record}])`,
      };
    }
    if (definition.boolean) return { type: "boolean", schema: "Schema.Boolean" };
    if (definition.number) return { type: "number", schema: "Schema.Number" };
    if (definition.null) return { type: "null", schema: "Schema.Null" };
    throw new Error(`Unknown definition shape: ${JSON.stringify(definition)}`);
  };

  const declarations = names.map((name) => {
    const definition = definitions[name]!;
    const context = contextOf(name);
    const { type } = body(definition, context);
    const id = pascal(name);
    const comment = doc(definition.description);
    const schema = (context: string | undefined) => {
      const { schema } = body(definition, context);
      return context ? `Schema.Union([${schema}, ExprFromString])` : schema;
    };
    if (!generic.has(name)) {
      return [
        `${comment}export type ${id} = ${context ? `E<${type}, ${context}>` : type};`,
        `${comment}export const ${id}: Schema.Codec<${id}, unknown> = ${schema(context)};`,
      ].join("\n");
    }
    return [
      `${comment}export type ${id}<C extends Context = never> = E<${type}, C>;`,
      `${comment}export const ${id}: Schema.Codec<${id}, unknown> = ${schema(undefined)};`,
      `const ${id}InContext: Schema.Codec<${id}<any>, unknown> = ${schema("C")};`,
    ].join("\n");
  });

  for (const name of names) contextOf(name);
  const contextMap = [
    "/** The expression contexts each definition allows, keyed by definition name. */",
    "export interface Contexts {",
    ...[...contexts].map(([name, union]) => `  ${JSON.stringify(name)}: ${union};`),
    "}",
  ];

  const imports = (code: string) => {
    const used = ["Context", "E", "ExprFromString", "Text"].filter((name) =>
      new RegExp(`\\b${name}\\b`).test(code),
    );
    const names = used.map((name) => (name === "Context" || name === "E" ? `type ${name}` : name));
    return `import { ${names.join(", ")} } from "./expression.ts";`;
  };

  const source = [
    `// AUTO-GENERATED by scripts/generate.ts from spec/${input}. Do not edit.`,
    header,
    `import * as Schema from "effect/Schema";`,
    imports(declarations.join("\n") + contextMap.join("\n")),
    "",
    ...contextMap,
    "",
    ...declarations,
    "",
  ].join("\n");

  await Bun.write(join(root, "src", output), source);
  console.log(
    `${output}: ${names.length} definitions, ${generic.size} generic, ${contexts.size} contexts`,
  );
};

await generate(
  "github-official-workflow-v1.0.json",
  "workflow.gen.ts",
  "// Source: @actions/workflow-parser 0.3.62 (MIT), workflow-v1.0.json.",
);
await generate(
  "github-official-action-v1.0.json",
  "action.gen.ts",
  "// Source: @actions/workflow-parser 0.3.62 (MIT), action-v1.0.json.",
);
