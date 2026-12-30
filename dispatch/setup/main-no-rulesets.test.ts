// runSetup for a private repo whose owner is on GitHub Free, where every ruleset call gets
// GitHub's plan-limit answer (the fake's `planLimited`): the preflight's to-do without the
// opt-in, the --no-rulesets flag, a full run with the opt-in and its remaining-risk note.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { probeItems } from "./check.ts";
import { ENV_FILE } from "./container.ts";
import { FAKE_HOME, FAKE_REPO, fakeIo, parseGhApi, writeCalls } from "./fake-io.ts";
import type { FakeCall, FakeDocker, FakeReport } from "./fake-io.ts";
import type { SetupIo } from "./io.ts";
import { runSetup } from "./main.ts";

const APP = "example-owner/example-app";
const CONFIG = "/config/repos.json";
const base = (io: SetupIo) => ({ io, clone: "/clone", home: FAKE_HOME, configPath: CONFIG });

/** Every line console.log and console.error printed. */
const printed = () =>
  [...vi.mocked(console.log).mock.calls, ...vi.mocked(console.error).mock.calls].flatMap((args) => args.join(" ").split("\n"));

/** A running, ready container with the repo cloned, its deploy key, a gh login and a passing probe. */
const readyContainer = (): FakeDocker => ({
  container: { state: "running" },
  clones: { "/home/node/example-tools": `git@github.com-example-tools:${FAKE_REPO}.git` },
  files: {
    "/home/node/.ssh/deploy-example-tools":
      "-----BEGIN OPENSSH PRIVATE KEY-----\nFAKE-KEY-BODY-FOR-TESTS\n-----END OPENSSH PRIVATE KEY-----\n",
  },
  ghLogin: "fine-grained",
  probe: () => [...probeItems().map((i) => `SETUP-PROBE PASS ${i}: ok`), "SETUP-PROBE END", ""].join("\n"),
});

/** No served repo has an open PR, an open issue or a workflow run. */
const nothingOpen = (c: FakeCall) =>
  c.cmd === "gh" && ["pr", "issue", "run"].includes(c.args[0] ?? "") && c.args[1] === "list"
    ? { status: 0, stdout: "[]\n", stderr: "" }
    : undefined;

const entry = (repo: string, extra: Record<string, unknown> = {}) => {
  const name = repo.slice(repo.indexOf("/") + 1);
  return { repo, dir: `/home/node/${name}`, sessionPrefix: name, owner: "example-owner", ...extra };
};

const isRulesetCall = (c: FakeCall) => /^repos\/[^/]+\/[^/]+\/(rulesets|rules\/branches\/)/.test(parseGhApi(c)?.endpoint ?? "");

/** The remaining-risk note for `repo`: the deploy key can push to main, a workflow asking for contents: write can merge. */
const riskNotes = (reports: readonly FakeReport[], repo: string) =>
  reports.filter(
    (r) =>
      r.status === "note" &&
      r.text.includes(repo) &&
      /deploy key/i.test(r.text) &&
      /\bmain\b/.test(r.text) &&
      r.text.includes("contents: write"),
  );

describe("runSetup without rulesets", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("a live run with a plan-limited repo lists the plan-limit to-do in the preflight and stops before any change", () => {
    const { io, calls, prompts } = fakeIo({ planLimited: true, dispatch: "running" });

    expect(runSetup(["credentials"], base(io))).toBe(1);

    const lines = printed();
    expect(console.error).not.toHaveBeenCalled();
    expect(lines[0]).toMatch(/^Preflight: \d+ to do before setup can pass:$/);
    const heading = lines.indexOf(`${FAKE_REPO}:`);
    expect(heading).toBeGreaterThan(0);
    expect(
      lines.some(
        (l) =>
          l.startsWith("  - ") &&
          l.includes("GitHub Pro") &&
          /public/i.test(l) &&
          l.includes('"rulesets": false') &&
          l.includes("--no-rulesets"),
      ),
    ).toBe(true);
    expect(lines).toContain("Stopped before any change: do the to-dos above, then rerun dispatch/setup-agents.sh.");
    expect(lines.some((l) => l.startsWith("--- credentials"))).toBe(false);
    expect(writeCalls(calls)).toEqual([]);
    expect(prompts).toEqual([]);
  });

  it("--add-repo with --no-rulesets writes rulesets false on the new entry", () => {
    const { io, files } = fakeIo({ login: "fine-grained" });

    runSetup(["credentials", "--add-repo", APP, "--no-rulesets"], base(io));

    const config = JSON.parse(files[CONFIG] ?? "[]") as Record<string, unknown>[];
    expect(config).toHaveLength(1);
    expect(config[0]).toMatchObject({ repo: APP, rulesets: false });
  });

  it("--no-rulesets without --add-repo is a usage error", () => {
    for (const argv of [["--no-rulesets"], ["credentials", "--no-rulesets"], ["--dry-run", "--no-rulesets"]]) {
      const { io, calls, reports } = fakeIo();

      expect(runSetup(argv, base(io)), argv.join(" ")).toBe(2);
      expect(calls).toEqual([]);
      expect(reports).toEqual([]);
    }
  });

  it("a full run passes for an opted-in repo on a plan-limited fake, with no ruleset call made", () => {
    const { io, calls } = fakeIo({
      planLimited: true,
      deployKeys: [FAKE_REPO],
      docker: readyContainer(),
      respond: nothingOpen,
      files: {
        [`${FAKE_HOME}/${ENV_FILE}`]: "CLAUDE_CODE_OAUTH_TOKEN=sk-ant-oat01-fake-token-for-tests\n",
        [CONFIG]: JSON.stringify([entry(FAKE_REPO, { sessionPrefix: "tools", rulesets: false })]),
      },
    });

    expect(runSetup([], base(io))).toBe(0);
    expect(console.error).not.toHaveBeenCalled();
    expect(calls.filter(isRulesetCall)).toEqual([]);
  });

  it("a run prints the remaining-risk note once per opted-in repo and none for other repos", () => {
    const SITE = "example-owner/example-site";
    const { io, reports } = fakeIo({
      login: "fine-grained",
      confirm: false,
      files: {
        [CONFIG]: JSON.stringify([entry(APP, { rulesets: false }), entry(SITE, { rulesets: false }), entry("example-owner/example-web")]),
      },
    });

    runSetup(["credentials"], base(io));

    expect(riskNotes(reports, APP)).toHaveLength(1);
    expect(riskNotes(reports, SITE)).toHaveLength(1);
    expect(riskNotes(reports, FAKE_REPO)).toEqual([]);
    expect(riskNotes(reports, "example-owner/example-web")).toEqual([]);
  });
});
