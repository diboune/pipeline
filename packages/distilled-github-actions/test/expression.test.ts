import { describe, expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import * as YAML from "yaml";
import { encodeWorkflow, Expression as $, type Workflow } from "../src/index.ts";

describe("expression builder", () => {
  test("renders context access", () => {
    expect(String($.github("sha"))).toBe("${{ github.sha }}");
    expect(String($.github("event", "pull_request", "head", "sha"))).toBe(
      "${{ github.event.pull_request.head.sha }}",
    );
    expect(String($.needs("check", "outputs", "stacks"))).toBe("${{ needs.check.outputs.stacks }}");
    expect(String($.steps("my-step", "outcome"))).toBe("${{ steps.my-step.outcome }}");
    expect(String($.strategy("job-index"))).toBe("${{ strategy.job-index }}");
    expect(String($.matrix("os"))).toBe("${{ matrix.os }}");
    expect(String($.secrets("a b"))).toBe("${{ secrets['a b'] }}");
  });

  test("renders operators with literals and parentheses", () => {
    const pr = $.eq($.github("event_name"), "pull_request");
    expect(String(pr)).toBe("${{ github.event_name == 'pull_request' }}");
    expect(String($.and(pr, $.not($.github("ref_protected"))))).toBe(
      "${{ (github.event_name == 'pull_request') && !github.ref_protected }}",
    );
    expect(String($.eq($.vars("NAME"), "it's"))).toBe("${{ vars.NAME == 'it''s' }}");
  });

  test("renders functions", () => {
    expect(String($.hashFiles("**/bun.lock"))).toBe("${{ hashFiles('**/bun.lock') }}");
    expect(String($.fromJSON($.needs("check", "outputs", "stacks")))).toBe(
      "${{ fromJSON(needs.check.outputs.stacks) }}",
    );
    expect(String($.get($.fromJSON($.vars("CONFIG")), "region"))).toBe(
      "${{ fromJSON(vars.CONFIG).region }}",
    );
    expect(String($.format("{0}-{1}", $.github("ref"), 1))).toBe(
      "${{ format('{0}-{1}', github.ref, 1) }}",
    );
  });

  test("renders templates as text, and as format() inside other expressions", () => {
    const group = $.expr`ci-${$.github("ref")}-{x}`;
    expect(String(group)).toBe("ci-${{ github.ref }}-{x}");
    expect(String($.eq(group, "ci-main"))).toBe(
      "${{ format('ci-{0}-{{x}}', github.ref) == 'ci-main' }}",
    );
  });

  test("checks contexts and values at compile time", () => {
    const step: Workflow.RunStep = {
      run: "bun test",
      if: $.and($.success(), $.eq($.steps("build", "outcome"), "success")),
      env: { TOKEN: $.secrets("TOKEN") },
    };
    const job: Workflow.JobFactory = {
      "runs-on": $.matrix("os"),
      // @ts-expect-error steps is not available in runs-on
      "timeout-minutes": $.steps("a", "outputs", "t"),
      steps: [step],
    };
    // @ts-expect-error secrets is not available in a step if
    const bad: Workflow.RunStep = { run: "x", if: $.secrets("S") };
    // @ts-expect-error "sucess" is not a step outcome
    $.eq($.steps("build", "outcome"), "sucess");
    // @ts-expect-error expressions are not allowed in permissions
    const permissions: Workflow.Permissions = { contents: $.vars("LEVEL") };
    expect([job, bad, permissions]).toBeDefined();
  });

  test("encodes a workflow built with expressions", async () => {
    const workflow: Workflow.WorkflowRootStrict = {
      on: { pull_request: null },
      concurrency: {
        group: $.expr`preview-${$.github("event", "number")}`,
        "cancel-in-progress": true,
      },
      jobs: {
        check: {
          "runs-on": "ubuntu-latest",
          outputs: { stacks: $.steps("changed", "outputs", "stacks") },
          steps: [{ id: "changed", run: "echo stacks=[] >> $GITHUB_OUTPUT" }],
        },
        stack: {
          needs: "check",
          if: $.ne($.needs("check", "outputs", "stacks"), "[]"),
          "runs-on": "ubuntu-latest",
          strategy: { matrix: { stack: $.fromJSON($.needs("check", "outputs", "stacks")) } },
          steps: [{ run: "deploy", env: { STACK: $.matrix("stack"), TOKEN: $.secrets("TOKEN") } }],
        },
      },
    };
    const text = await Effect.runPromise(encodeWorkflow(workflow));
    const data = YAML.parse(text);
    expect(data.concurrency.group).toBe("preview-${{ github.event.number }}");
    expect(data.jobs.stack.strategy.matrix.stack).toBe(
      "${{ fromJSON(needs.check.outputs.stacks) }}",
    );
    expect(data.jobs.stack.if).toBe("${{ needs.check.outputs.stacks != '[]' }}");
  });
});
