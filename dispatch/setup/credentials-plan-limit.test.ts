// The credentials phase on a private repo whose owner is on GitHub Free, where every ruleset call
// gets GitHub's plan-limit answer (the fake's `planLimited`): without the opt-in a repo gets a
// to-do and the loop goes on; with `rulesets: false` every ruleset read and write is skipped
// with a note.
import { describe, expect, it } from "vitest";
import { credentials } from "./credentials.ts";
import { FAKE_REPO, fakeIo, parseGhApi } from "./fake-io.ts";
import type { FakeCall, FakeReport, FakeWorld } from "./fake-io.ts";
import type { RunResult } from "./io.ts";
import type { ServedRepo } from "./repos.ts";

const OTHER_REPO = "example-owner/example-app";

function run(world: FakeWorld, repos: readonly ServedRepo[]) {
  const fake = fakeIo({ planLimited: true, ...world });
  const result = credentials.run({ io: fake.io, dryRun: false, clone: "/clone", home: "/home/example", repos });
  return { ...fake, result };
}

/** A ruleset call on `repo`: its rulesets, one ruleset, or a branch's rules. */
const isRulesetCall = (c: FakeCall, repo: string) => {
  const endpoint = parseGhApi(c)?.endpoint ?? "";
  return endpoint.startsWith(`repos/${repo}/rulesets`) || endpoint.startsWith(`repos/${repo}/rules/branches/`);
};

/** The plan-limit to-do for `repo`: it names GitHub Pro, making the repo public and the opt-in. */
const planLimitTodo = (reports: readonly FakeReport[], repo: string) =>
  reports.some(
    (r) =>
      r.status === "todo" &&
      r.text.includes(repo) &&
      r.text.includes("GitHub Pro") &&
      /public/i.test(r.text) &&
      r.text.includes('"rulesets": false') &&
      r.text.includes("--no-rulesets"),
  );

const ranLabels = (calls: readonly FakeCall[], repo: string) =>
  calls.some((c) => c.cmd.endsWith("/setup-labels.sh") && c.args.includes(repo));

const NOT_FOUND: RunResult = { status: 1, stdout: '{"message":"Not Found","status":"404"}', stderr: "gh: Not Found (HTTP 404)" };

describe("credentials phase on a plan-limited repo", () => {
  it("credentials under an admin login reports the plan-limit to-do for a repo without the opt-in and goes on to the next repo", () => {
    let outcome: ReturnType<typeof run> | undefined;
    expect(() => {
      outcome = run({}, [
        { repo: FAKE_REPO, rulesets: true },
        { repo: OTHER_REPO, rulesets: true },
      ]);
    }).not.toThrow();

    const { result, reports, calls, prompts } = outcome!;
    expect(planLimitTodo(reports, FAKE_REPO)).toBe(true);
    expect(planLimitTodo(reports, OTHER_REPO)).toBe(true);
    expect(ranLabels(calls, FAKE_REPO)).toBe(true);
    expect(ranLabels(calls, OTHER_REPO)).toBe(true);
    expect(result).toBe("stop");
    expect(prompts.filter((p) => p.kind === "secret" || p.kind === "confirm")).toEqual([]);
  });

  it("credentials under a fine-grained login reports the plan-limit to-do instead of throwing", () => {
    let outcome: ReturnType<typeof run> | undefined;
    expect(() => {
      outcome = run({ login: "fine-grained", confirm: false }, [{ repo: FAKE_REPO, rulesets: true }]);
    }).not.toThrow();

    const { result, reports } = outcome!;
    expect(planLimitTodo(reports, FAKE_REPO)).toBe(true);
    expect(result).toBe("stop");
  });

  it("credentials skips protect-main and restrict-updates for an opted-in repo with notes and still runs auto-merge and the labels", () => {
    const { result, reports, calls } = run({ allowAutoMerge: true }, [{ repo: FAKE_REPO, rulesets: false }]);

    expect(calls.filter((c) => isRulesetCall(c, FAKE_REPO))).toEqual([]);
    const notes = reports.filter((r) => r.status === "note" && r.text.includes(FAKE_REPO)).map((r) => r.text);
    expect(notes.some((t) => /protect-main/.test(t))).toBe(true);
    expect(notes.some((t) => /restrict-updates/.test(t))).toBe(true);
    expect(reports.filter((r) => r.status === "pass" && /protect-main|restrict-updates/.test(r.text))).toEqual([]);
    expect(planLimitTodo(reports, FAKE_REPO)).toBe(false);
    expect(
      calls.some((c) => {
        const a = parseGhApi(c);
        return a?.method === "PATCH" && a.endpoint === `repos/${FAKE_REPO}` && c.args.includes("allow_auto_merge=false");
      }),
    ).toBe(true);
    expect(ranLabels(calls, FAKE_REPO)).toBe(true);
    expect(result).toBe("ok");
  });

  it("after-swap checks skip the restrict-updates read-back for an opted-in repo and still report a token that cannot see it", () => {
    const visible = run({}, [{ repo: FAKE_REPO, rulesets: false }]);

    expect(visible.calls.filter((c) => isRulesetCall(c, FAKE_REPO))).toEqual([]);
    expect(
      visible.reports.some(
        (r) => r.status === "note" && r.text.startsWith("after-swap") && r.text.includes(FAKE_REPO) && /restrict-updates/.test(r.text),
      ),
    ).toBe(true);
    expect(visible.reports.filter((r) => r.text.startsWith("after-swap") && r.status === "pass" && /restrict-updates/.test(r.text))).toEqual([]);
    expect(visible.result).toBe("ok");

    // After the swap, the new token cannot see the repo.
    let swapped = false;
    const hidden = run(
      {
        respond: (c) => {
          if (c.cmd === "gh" && c.args[0] === "auth" && c.args[1] === "login") swapped = true;
          const a = parseGhApi(c);
          return swapped && a?.method === "GET" && a.endpoint === `repos/${FAKE_REPO}` ? NOT_FOUND : undefined;
        },
      },
      [{ repo: FAKE_REPO, rulesets: false }],
    );

    expect(hidden.calls.filter((c) => isRulesetCall(c, FAKE_REPO))).toEqual([]);
    expect(
      hidden.reports.some(
        (r) => r.status === "todo" && r.text.startsWith("after-swap") && r.text.includes(FAKE_REPO) && r.text.includes("HTTP 404"),
      ),
    ).toBe(true);
    expect(hidden.result).toBe("stop");
  });
});
