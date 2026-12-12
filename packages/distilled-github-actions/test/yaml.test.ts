import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as YAML from "yaml";
import { decodeWorkflow, encodeWorkflow, Expression, type Workflow } from "../src/index.ts";

const ci = `
name: CI
on:
  push:
    branches: [main]
  pull_request:
    types: [opened, synchronize]
permissions:
  contents: read
concurrency:
  group: ci-\${{ github.ref }}
  cancel-in-progress: true
jobs:
  test:
    runs-on: \${{ matrix.os }}
    strategy:
      matrix:
        os: [ubuntu-latest, macos-latest]
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Test
        if: \${{ success() }}
        run: bun test
        env:
          TOKEN: \${{ secrets.TOKEN }}
`;

describe("workflow YAML", () => {
  test("decodes a workflow and encodes it back to the same data", async () => {
    const workflow = await Effect.runPromise(decodeWorkflow(ci));
    const text = await Effect.runPromise(encodeWorkflow(workflow));
    expect(YAML.parse(text)).toEqual(YAML.parse(ci));
  });

  test("rejects a job without runs-on", async () => {
    const bad = "on: push\njobs:\n  test:\n    steps:\n      - run: echo hi\n";
    const exit = await Effect.runPromiseExit(decodeWorkflow(bad));
    expect(exit._tag).toBe("Failure");
  });

  test("rejects an unknown permission level", async () => {
    const bad =
      "on: push\npermissions:\n  contents: admin\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps: [{ run: x }]\n";
    const exit = await Effect.runPromiseExit(decodeWorkflow(bad));
    expect(exit._tag).toBe("Failure");
  });

  test("encodes expressions to ${{ }} strings", async () => {
    const workflow: Workflow.WorkflowRootStrict = {
      on: "push",
      jobs: {
        test: {
          "runs-on": new Expression.Expr<"matrix">("matrix.os"),
          steps: [{ run: "bun test", if: new Expression.Expr<"success">("success()") }],
        },
      },
    };
    const text = await Effect.runPromise(encodeWorkflow(workflow));
    expect(YAML.parse(text).jobs.test["runs-on"]).toBe("${{ matrix.os }}");
    expect(YAML.parse(text).jobs.test.steps[0].if).toBe("${{ success() }}");
  });
});
