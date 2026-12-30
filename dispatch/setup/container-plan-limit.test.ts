// The container phase's protect-main gate on a private repo whose owner is on GitHub Free, where
// every ruleset call gets GitHub's plan-limit answer (the fake's `planLimited`).
import { describe, expect, it } from "vitest";
import { container, ENV_FILE } from "./container.ts";
import { FAKE_HOME, FAKE_REPO, fakeIo, parseDockerExec, parseGhApi } from "./fake-io.ts";
import type { FakeCall, FakeReport, FakeWorld } from "./fake-io.ts";
import type { ServedRepo } from "./repos.ts";

const ENV_PATH = `${FAKE_HOME}/${ENV_FILE}`;

/** A Claude token in the env file and a gh login in the container, so no step prompts; every ruleset call plan-limited. */
const WORLD: FakeWorld = {
  planLimited: true,
  deployKeys: [FAKE_REPO],
  files: { [ENV_PATH]: "CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-fake-token-for-tests\n" },
  docker: { ghLogin: "fine-grained" },
};

function run(repos: readonly ServedRepo[]) {
  const fake = fakeIo(WORLD);
  const result = container.run({ io: fake.io, dryRun: false, clone: "/clone", home: FAKE_HOME, repos });
  return { ...fake, result };
}

const keygens = (calls: readonly FakeCall[]) =>
  calls.filter((c) => {
    const command = parseDockerExec(c)?.command ?? [];
    return command[0] === "ssh-keygen" && command.includes("-t");
  });

const branchReads = (calls: readonly FakeCall[]) =>
  calls.filter((c) => (parseGhApi(c)?.endpoint ?? "").startsWith(`repos/${FAKE_REPO}/rules/branches/`));

const planLimitTodo = (reports: readonly FakeReport[]) =>
  reports.some(
    (r) =>
      r.status === "todo" &&
      r.text.includes(FAKE_REPO) &&
      r.text.includes("GitHub Pro") &&
      /public/i.test(r.text) &&
      r.text.includes('"rulesets": false') &&
      r.text.includes("--no-rulesets"),
  );

describe("container phase on a plan-limited repo", () => {
  it("container reports the plan-limit to-do and makes no deploy key for a repo without the opt-in", () => {
    let outcome: ReturnType<typeof run> | undefined;
    expect(() => {
      outcome = run([{ repo: FAKE_REPO, rulesets: true }]);
    }).not.toThrow();

    const { result, reports, calls } = outcome!;
    expect(result).toBe("stop");
    expect(planLimitTodo(reports)).toBe(true);
    expect(keygens(calls)).toEqual([]);
  });

  it("container skips the protect-main gate for an opted-in repo with a note and goes on to the deploy key", () => {
    const { result, reports, calls } = run([{ repo: FAKE_REPO, rulesets: false }]);

    expect(branchReads(calls)).toEqual([]);
    expect(reports.some((r) => r.status === "note" && r.text.includes(FAKE_REPO) && /protect-main/.test(r.text))).toBe(true);
    expect(reports.filter((r) => r.status === "pass" && /protect-main/.test(r.text))).toEqual([]);
    const keyPath = (command: readonly string[]) => command[command.indexOf("-f") + 1];
    expect(keygens(calls).map((c) => keyPath(parseDockerExec(c)!.command))).toEqual(["/home/node/.ssh/deploy-example-tools"]);
    expect(result).toBe("ok");
  });
});
