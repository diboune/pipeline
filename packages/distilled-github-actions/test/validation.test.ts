import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { decodeWorkflow } from "../src/index.ts";

const job = "jobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: x\n";

const valid = (text: string) =>
  Effect.runPromiseExit(decodeWorkflow(text)).then((exit) => exit._tag);

// Each case matches what GitHub's own parser (@actions/workflow-parser 0.3.62) says.
describe("matches GitHub's parser", () => {
  test.each([
    [
      "scalars where a string is expected",
      "on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - uses: a/b@v1\n        with:\n          depth: 0\n          lfs: true\n",
    ],
    [
      "an expression where the context allows it",
      "on: push\njobs:\n  a:\n    runs-on: x\n    timeout-minutes: ${{ matrix.t }}\n    steps: [{ run: y }]\n",
    ],
    ["an expression inside a longer string", "on: push\nconcurrency: ci-${{ github.ref }}\n" + job],
  ])("accepts %s", async (_, text) => {
    expect(await valid(text)).toBe("Success");
  });

  test.each([
    ["an unknown event", "on: [push, nope]\n" + job],
    ["an expression where no context is allowed", "on: push\npermissions: ${{ vars.P }}\n" + job],
    [
      "an expression in needs",
      "on: push\njobs:\n  b:\n    runs-on: x\n    steps: [{ run: y }]\n  a:\n    needs: ${{ vars.N }}\n    runs-on: x\n    steps: [{ run: y }]\n",
    ],
    [
      "a step with both run and uses",
      "on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: y\n        uses: z\n",
    ],
    ["an unknown key", "on:\n  workflow_dispatch:\n    branches: [main]\n" + job],
  ])("rejects %s", async (_, text) => {
    expect(await valid(text)).toBe("Failure");
  });
});
