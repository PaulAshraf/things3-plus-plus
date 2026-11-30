// macOS grants Full Disk Access per app: doctor reports the background agent's own access and
// doesn't blame the terminal for it (or the agent for the terminal).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const db = vi.hoisted(() => ({ access: false }));
vi.mock("things3pp-core/things/db", async (orig) => {
  const real = await orig<typeof import("things3pp-core/things/db")>();
  return {
    ...real,
    findThingsDatabase: () => {
      if (!db.access) throw new real.DatabaseError(real.FULL_DISK_ACCESS_HELP, "no_access");
      return "/fake/main.sqlite";
    },
    readSnapshot: async () => ({ tasks: [{}, {}], capabilities: { urlScheme: true } }),
  };
});

const { databaseChecks, terminalName } = await import("../src/cli/doctor.js");
const { readAgentStatus, writeAgentStatus, agentStatusPath } = await import("../src/cloud/agent-status.js");

let home: string;
let out: string[];
const saved = { HOME: process.env.HOME, CFG: process.env.THINGS3PP_CONFIG_DIR, TERM: process.env.TERM_PROGRAM };

function installAgent() {
  mkdirSync(join(home, "Library/LaunchAgents"), { recursive: true });
  writeFileSync(join(home, "Library/LaunchAgents/dev.things3pp.agent.plist"), "<plist/>");
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "things3pp-doctor-"));
  process.env.HOME = home;
  process.env.THINGS3PP_CONFIG_DIR = join(home, "cfg");
  process.env.TERM_PROGRAM = "ghostty";
  db.access = false;
  out = [];
  vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const [k, v] of [["HOME", saved.HOME], ["THINGS3PP_CONFIG_DIR", saved.CFG], ["TERM_PROGRAM", saved.TERM]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(home, { recursive: true, force: true });
});

describe("terminalName", () => {
  it("names common terminals", () => {
    expect(terminalName({ TERM_PROGRAM: "Apple_Terminal" })).toBe("Terminal");
    expect(terminalName({ TERM_PROGRAM: "iTerm.app" })).toBe("iTerm");
    expect(terminalName({ TERM_PROGRAM: "ghostty" })).toBe("Ghostty");
    expect(terminalName({})).toBe("this terminal");
  });
});

describe("agent status", () => {
  it("round-trips while the agent runs, privately", async () => {
    writeAgentStatus("basic");
    expect(readAgentStatus()).toMatchObject({ pid: process.pid, node: process.execPath, mode: "basic" });
    const { statSync } = await import("node:fs");
    expect(statSync(agentStatusPath()).mode & 0o777).toBe(0o600);
  });

  it("ignores a status left by an agent that isn't running", () => {
    writeAgentStatus("database");
    writeFileSync(agentStatusPath(), JSON.stringify({ pid: 2 ** 22 + 12345, node: "/x/node", mode: "database", at: "" }));
    expect(readAgentStatus()).toBeNull();
  });
});

describe("database checks", () => {
  it("doesn't blame the terminal when the agent can read the database", async () => {
    installAgent();
    writeAgentStatus("database");
    expect(await databaseChecks()).toBe(0);
    const text = out.join("\n");
    expect(text).toContain("Background agent reads the Things database");
    expect(text).toContain("Ghostty can't read the Things database. That's fine");
  });

  it("points at the agent's node when the agent is in basic mode", async () => {
    installAgent();
    writeAgentStatus("basic");
    expect(await databaseChecks()).toBe(2);
    const text = out.join("\n");
    expect(text).toContain("basic mode");
    expect(text).toContain(process.execPath);
    expect(text).toContain("turn on Ghostty");
  });

  it("names the terminal when there's no agent", async () => {
    expect(await databaseChecks()).toBe(1);
    expect(out.join("\n")).toContain("macOS is blocking Ghostty");
  });

  it("flags an installed agent that isn't reporting", async () => {
    installAgent();
    db.access = true;
    expect(await databaseChecks()).toBe(1);
    const text = out.join("\n");
    expect(text).toContain("isn't reporting");
    expect(text).toContain("readable from Ghostty (2 items)");
  });
});
