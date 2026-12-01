/**
 * `setup.mjs` runs from `prepare`, so on every `pnpm install`: on the owner's machines, in
 * GitHub Actions, on EAS builds. With `--auto` it must never fail the install, never ask a
 * question, and stay silent once a clone is set up. By hand it must say what is missing and exit 1.
 *
 * Each case runs the real script in a throwaway repository, with a fake home folder and a PATH
 * holding only git, so the machine running the test (its transcrypt, its Claude settings, its CI
 * variables) cannot change the answer. The cases needing a real transcrypt run only where one is
 * installed; CI has none.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SETUP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "setup.mjs");
const KEY = "a-test-key-not-the-real-one";

const created: string[] = [];
afterAll(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true });
});

const tempDir = (prefix: string) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), `memory-setup-${prefix}-`));
  created.push(dir);
  return dir;
};

const whichGit = () =>
  execFileSync(process.platform === "win32" ? "where" : "which", ["git"], { encoding: "utf8" })
    .split(/\r?\n/)[0]!
    .trim();
const GIT_DIR = path.dirname(whichGit());

/** The real transcrypt, looked up the way setup does: PATH, then ~/bin and ~/.local/bin. */
const REAL_TRANSCRYPT = [
  ...(process.env.PATH ?? "").split(path.delimiter),
  path.join(os.homedir(), "bin"),
  path.join(os.homedir(), ".local", "bin"),
]
  .filter(Boolean)
  .map((dir) => path.join(dir, "transcrypt"))
  .find((file) => existsSync(file) && statSync(file).isFile());

/**
 * The test's own git calls keep the real PATH: a `git add` runs transcrypt's filter through `sh`,
 * which the reduced PATH lacks when git resolves to Git for Windows' mingw64 binary (the one a
 * hook's PATH finds first). Only the setup runs get the reduced PATH.
 */
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: cleanEnv({ PATH: process.env.PATH ?? "" }),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

/**
 * The parent environment without what would leak into the run: CI flags, Claude's config folder,
 * and GIT_* variables (verify runs inside the pre-commit hook, which sets GIT_INDEX_FILE).
 */
function cleanEnv(extra: Record<string, string>) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(CI|EAS_BUILD|CLAUDE_CONFIG_DIR|PATH|HOME|USERPROFILE)$/i.test(name) || /^GIT_/i.test(name)) delete env[name];
  }
  return { ...env, PATH: GIT_DIR, ...extra };
}

/** This repository's own Claude Code settings, so every case also checks that they pass. */
const REAL_SETTINGS = readFileSync(path.resolve(path.dirname(SETUP), "..", "..", ".claude", "settings.json"), "utf8");

/** Writes `.claude/settings.json` into a repo: an object as JSON, a string as it is. */
const writeSettings = (repo: string, settings: object | string) => {
  mkdirSync(path.join(repo, ".claude"), { recursive: true });
  const text = typeof settings === "string" ? settings : JSON.stringify(settings);
  writeFileSync(path.join(repo, ".claude", "settings.json"), text);
};

/**
 * A git repository with one empty commit and this repository's `.claude/settings.json`;
 * `.env.local` holds the key unless `key` is null.
 */
const makeRepo = ({ key = KEY as string | null } = {}) => {
  const repo = tempDir("repo");
  git(repo, "init", "-q");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--no-verify", "--allow-empty", "-m", "init");
  if (key !== null) writeFileSync(path.join(repo, ".env.local"), `OTHER=1\nMEMORY_KEY=${key}\n`);
  writeSettings(repo, REAL_SETTINGS);
  return repo;
};

/** Stamps as setup writes them, from a run on 2026-10-20. */
const STAMPS = { version: 1, initializedAt: "2026-10-20T09:00:00.000Z", sessions: {} };
const stampsOf = (repo: string) => JSON.parse(readFileSync(path.join(repo, ".git", "dream-stamps.json"), "utf8"));

/** Marks a repo as already set up, the way a finished transcrypt init and stamps step leave it. */
const fakeConfigured = (repo: string, key = KEY) => {
  git(repo, "config", "core.hooksPath", ".githooks");
  git(repo, "config", "filter.crypt.clean", "transcrypt clean");
  git(repo, "config", "transcrypt.password", key);
  mkdirSync(path.join(repo, ".git", "crypt"), { recursive: true });
  writeFileSync(path.join(repo, ".git", "crypt", "transcrypt"), "#!/bin/sh\n");
  writeFileSync(path.join(repo, ".git", "dream-stamps.json"), JSON.stringify(STAMPS));
};

const runSetup = (
  cwd: string,
  { args = ["--auto"], env = {}, home = tempDir("home"), script = SETUP } = {} as {
    args?: string[];
    env?: Record<string, string>;
    home?: string;
    script?: string;
  },
) => {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd,
    encoding: "utf8",
    env: cleanEnv({ HOME: home, USERPROFILE: home, ...env }),
  });
  const output = `${result.stdout}${result.stderr}`
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "" && !/deprecated key derivation|pbkdf2 would be better/.test(line));
  return { code: result.status, output };
};

const homeWithRetention = (days: number) => {
  const home = tempDir("home");
  mkdirSync(path.join(home, ".claude"));
  writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ cleanupPeriodDays: days }));
  return home;
};

describe("setup --auto: never fails the install", () => {
  it("does nothing in CI", () => {
    const repo = makeRepo({ key: null });
    expect(runSetup(repo, { env: { CI: "true" } })).toEqual({ code: 0, output: [] });
    expect(() => git(repo, "config", "core.hooksPath")).toThrow(); // untouched
  });

  it("does nothing on an EAS build", () => {
    const repo = makeRepo({ key: null });
    expect(runSetup(repo, { env: { EAS_BUILD: "true" } })).toEqual({ code: 0, output: [] });
  });

  it("does nothing outside a git work tree", () => {
    expect(runSetup(tempDir("plain"))).toEqual({ code: 0, output: [] });
  });

  it("names the missing key in one line, and still enables the hooks", () => {
    const repo = makeRepo({ key: null });
    const { code, output } = runSetup(repo);
    expect(code).toBe(0);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatch(/^memory: add MEMORY_KEY to \.env\.local/);
    expect(git(repo, "config", "core.hooksPath")).toBe(".githooks");
  });

  it("names a missing transcrypt in one line", () => {
    const { code, output } = runSetup(makeRepo());
    expect(code).toBe(0);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatch(/^memory: install transcrypt \(https:/);
  });

  it("turns a thrown error into one line", () => {
    const repo = makeRepo({ key: null });
    mkdirSync(path.join(repo, ".env.local")); // reading it throws EISDIR
    const { code, output } = runSetup(repo);
    expect(code).toBe(0);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatch(/^memory setup failed: .*Run pnpm memory:setup to see why\.$/);
  });

  it("survives a _lib module that throws at import", () => {
    const copy = tempDir("copy");
    const script = path.join(copy, "setup.mjs");
    cpSync(SETUP, script);
    mkdirSync(path.join(copy, "_lib"));
    writeFileSync(path.join(copy, "_lib", "git.mjs"), 'throw new Error("broken at import");\n');
    const { code, output } = runSetup(makeRepo(), { script });
    expect(code).toBe(0);
    expect(output).toEqual(["memory setup failed: broken at import. Run pnpm memory:setup to see why."]);
  });

  it("is silent on a clone already set up", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    expect(runSetup(repo)).toEqual({ code: 0, output: [] });
  });

  /** Commits `files` as they are, ciphertext included: a fake setup runs no transcrypt filter. */
  const commitMemory = (repo: string, files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), text);
      git(repo, "add", file);
    }
    git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--no-verify", "-m", "memory");
  };
  const FACT_A = ".claude/memory/memories/probe/fact-a-a1b2.md";
  const FACT_B = ".claude/memory/memories/probe/fact-b-c3d4.md";

  it("leaves ciphertext on disk alone while .claude/memory has uncommitted changes", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    commitMemory(repo, { [FACT_A]: "U2FsdGVkX1+a\n", [FACT_B]: "U2FsdGVkX1+b\n" });
    writeFileSync(path.join(repo, FACT_B), "edited by hand\n");

    expect(runSetup(repo)).toEqual({ code: 0, output: ["memory: commit or stash your changes in .claude/memory first"] });
    expect(readFileSync(path.join(repo, FACT_A), "utf8")).toBe("U2FsdGVkX1+a\n");
    expect(readFileSync(path.join(repo, FACT_B), "utf8")).toBe("edited by hand\n");
  });

  it("writes the ciphertext back when the decrypting checkout fails", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    writeFileSync(path.join(repo, ".gitattributes"), ".claude/memory/memories/**  filter=crypt\n");
    // Shell builtins only: setup's PATH holds git and Git Bash's folder, no `cat`.
    git(repo, "config", "filter.crypt.clean", `IFS= read -r line; printf '%s\\n' "$line"`);
    git(repo, "config", "filter.crypt.smudge", "false");
    git(repo, "config", "filter.crypt.required", "true");
    commitMemory(repo, { ".gitattributes": ".claude/memory/memories/**  filter=crypt\n", [FACT_A]: "U2FsdGVkX1+a\n" });

    const { code, output } = runSetup(repo);
    expect(code).toBe(0);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatch(/^memory: could not decrypt the memory files \(git checkout failed: /);
    expect(readFileSync(path.join(repo, FACT_A), "utf8")).toBe("U2FsdGVkX1+a\n");
  });

  it("reads the key from the main checkout when a worktree has none", () => {
    const repo = makeRepo();
    fakeConfigured(repo, "another-key");
    const worktree = path.join(repo, "wt");
    git(repo, "worktree", "add", "-q", "--detach", worktree);
    writeSettings(worktree, REAL_SETTINGS);
    const { output } = runSetup(worktree);
    expect(output).toEqual(["memory: MEMORY_KEY in .env.local is not the key this clone was set up with"]);
  });

  it("says when .env.local holds another key than the configured one", () => {
    const repo = makeRepo();
    fakeConfigured(repo, "another-key");
    expect(runSetup(repo).output).toEqual([
      "memory: MEMORY_KEY in .env.local is not the key this clone was set up with",
    ]);
  });

  it("refuses a transcript retention of 0", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    const { code, output } = runSetup(repo, { home: homeWithRetention(0) });
    expect(code).toBe(0);
    expect(output).toEqual([
      "memory: cleanupPeriodDays is 0 in your Claude Code settings: set it to 30 or more",
    ]);
  });

  it("warns about a retention under 30 days", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    expect(runSetup(repo, { home: homeWithRetention(10) }).output).toEqual([
      "memory: cleanupPeriodDays is 10: sessions older than that are deleted before a dream reads them",
    ]);
  });

  it("names everything the Claude Code settings lack, in one line", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    const settings = JSON.parse(REAL_SETTINGS);
    settings.autoMemoryEnabled = true;
    settings.permissions.deny = ["Edit(/.claude/memory/memories/**)"];
    settings.hooks.SessionStart = settings.hooks.SessionStart.filter(
      (entry: { matcher?: string }) => entry.matcher === undefined,
    );
    writeSettings(repo, settings);
    expect(runSetup(repo)).toEqual({
      code: 0,
      output: [
        "memory: .claude/settings.json lacks autoMemoryEnabled: false, " +
          "the deny rule Edit(/.claude/memory/usage/**), " +
          "the deny rule Edit(/.claude/memory/.built/**), " +
          "a SessionStart entry (matcher startup|resume|clear|compact) running session-start-memory.mjs",
      ],
    });
  });

  it("names a missing or unreadable settings file", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    rmSync(path.join(repo, ".claude", "settings.json"));
    expect(runSetup(repo).output).toEqual(["memory: .claude/settings.json is missing"]);
    writeSettings(repo, "{ not json");
    expect(runSetup(repo).output).toEqual(["memory: .claude/settings.json is not valid JSON"]);
  });

  it("creates the dream stamps once, and never overwrites them", () => {
    const repo = makeRepo({ key: null });
    runSetup(repo);
    const first = stampsOf(repo);
    expect(first).toMatchObject({ version: 1, sessions: {} });
    expect(Date.now() - Date.parse(first.initializedAt)).toBeLessThan(60_000);

    const older = { ...STAMPS, sessions: { s1: { transcript: "/x/s1.jsonl", branches: { dev: { reviewedUntil: null } } } } };
    writeFileSync(path.join(repo, ".git", "dream-stamps.json"), JSON.stringify(older));
    runSetup(repo);
    expect(stampsOf(repo)).toEqual(older);
  });

  it("names invalid stamps and the reset command, without touching them", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    writeFileSync(path.join(repo, ".git", "dream-stamps.json"), '{"version":1}');
    const { code, output } = runSetup(repo);
    expect(code).toBe(0);
    expect(output).toHaveLength(1);
    expect(output[0]).toMatch(/^memory: .*dream-stamps\.json is invalid: .*pnpm memory:setup --reset-stamps/);
    expect(stampsOf(repo)).toEqual({ version: 1 });
  });

  it("refuses an unknown option in one line", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    expect(runSetup(repo, { args: ["--auto", "--reset-stamps"] })).toEqual({
      code: 0,
      output: ["memory: unknown option --reset-stamps"],
    });
  });
});

describe("setup by hand: loud", () => {
  it("exits 1 when the key is missing", () => {
    const { code, output } = runSetup(makeRepo({ key: null }), { args: [] });
    expect(code).toBe(1);
    expect(output).toContain("✗ add MEMORY_KEY to .env.local (see .env.example), then rerun pnpm install");
  });

  it("exits 1 on a retention of 0", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    const { code } = runSetup(repo, { args: [], home: homeWithRetention(0) });
    expect(code).toBe(1);
  });

  it("resets the stamps on --reset-stamps, with a warning", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    const { output } = runSetup(repo, { args: ["--reset-stamps"] });
    expect(output).toContain("! dream stamps reset: every session until now counts as read");
    expect(Date.parse(stampsOf(repo).initializedAt)).toBeGreaterThan(Date.parse(STAMPS.initializedAt));
  });

  it("exits 1 when the settings lack the memory lines", () => {
    const repo = makeRepo();
    fakeConfigured(repo);
    writeSettings(repo, {});
    const { code, output } = runSetup(repo, { args: [] });
    expect(code).toBe(1);
    expect(output.some((line) => line.startsWith("✗ .claude/settings.json lacks autoMemoryEnabled: false"))).toBe(true);
  });
});

describe.skipIf(REAL_TRANSCRYPT === undefined)("setup with a real transcrypt", () => {
  const withTranscrypt = () => ({ PATH: [GIT_DIR, path.dirname(REAL_TRANSCRYPT!)].join(path.delimiter) });
  const MEMORY_FILE = ".claude/memory/memories/probe/probe-fact-a1b2.md";

  /** A repo whose .gitattributes encrypts the memory files, as this repository's does. */
  const makeMemoryRepo = () => {
    const repo = makeRepo();
    const attributes = readFileSync(path.resolve(path.dirname(SETUP), "..", "..", ".gitattributes"), "utf8");
    writeFileSync(path.join(repo, ".gitattributes"), attributes);
    git(repo, "add", ".gitattributes");
    git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--no-verify", "-m", "attributes");
    return repo;
  };

  it(
    "configures transcrypt on a dirty tree, encrypts a memory file, and keeps .githooks clean",
    () => {
      const repo = makeMemoryRepo();
      writeFileSync(path.join(repo, "unrelated.txt"), "work in progress\n"); // a dirty tree
      git(repo, "add", "unrelated.txt");
      // An untracked memory file: transcrypt's re-checkout never touches it, so it must not block.
      mkdirSync(path.dirname(path.join(repo, MEMORY_FILE)), { recursive: true });
      writeFileSync(path.join(repo, ".claude", "memory", "memories", "early.md"), "drafted before setup\n");

      const first = runSetup(repo, { env: withTranscrypt() });
      expect(first).toEqual({
        code: 0,
        output: ["memory: git hooks enabled; transcrypt configured, memory decrypted; dream stamps created"],
      });
      expect(existsSync(path.join(repo, ".githooks"))).toBe(false);

      mkdirSync(path.dirname(path.join(repo, MEMORY_FILE)), { recursive: true });
      writeFileSync(path.join(repo, MEMORY_FILE), "a fact\n");
      git(repo, "add", MEMORY_FILE);
      expect(git(repo, "show", `:${MEMORY_FILE}`)).toMatch(/^U2FsdGVkX1/);

      expect(runSetup(repo, { env: withTranscrypt() })).toEqual({ code: 0, output: [] });
    },
    60_000,
  );

  it(
    "decrypts a worktree whose memory files were checked out as ciphertext",
    () => {
      const repo = makeMemoryRepo();
      expect(runSetup(repo, { env: withTranscrypt() }).code).toBe(0);
      mkdirSync(path.dirname(path.join(repo, MEMORY_FILE)), { recursive: true });
      writeFileSync(path.join(repo, MEMORY_FILE), "a fact\n");
      git(repo, "add", MEMORY_FILE);
      git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--no-verify", "-m", "memory");

      // A worktree created without the smudge filter: its memory files hold the committed ciphertext.
      const worktree = path.join(repo, "wt");
      git(repo, "-c", "filter.crypt.smudge=cat", "-c", "filter.crypt.required=false", "worktree", "add", "-q", "--detach", worktree);
      writeSettings(worktree, REAL_SETTINGS);
      expect(readFileSync(path.join(worktree, MEMORY_FILE), "utf8")).toMatch(/^U2FsdGVkX1/);

      expect(runSetup(worktree, { env: withTranscrypt() })).toEqual({
        code: 0,
        output: ["memory: memory files decrypted in this worktree"],
      });
      expect(readFileSync(path.join(worktree, MEMORY_FILE), "utf8")).toBe("a fact\n");
      expect(git(worktree, "status", "--porcelain", "--untracked-files=no")).toBe("");
    },
    60_000,
  );

  it(
    "refuses when a tracked memory file has uncommitted changes",
    () => {
      const repo = makeMemoryRepo();
      mkdirSync(path.dirname(path.join(repo, MEMORY_FILE)), { recursive: true });
      // Committed as ciphertext, the way a clone without the key receives it.
      writeFileSync(path.join(repo, MEMORY_FILE), "U2FsdGVkX1+committed\n");
      git(repo, "add", MEMORY_FILE);
      git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--no-verify", "-m", "memory");

      writeFileSync(path.join(repo, MEMORY_FILE), "unsaved\n");
      const { code, output } = runSetup(repo, { env: withTranscrypt() });
      expect(code).toBe(0);
      expect(output).toEqual(["memory: commit or stash your changes in .claude/memory first"]);
      expect(() => git(repo, "config", "filter.crypt.clean")).toThrow();
    },
    60_000,
  );
});
