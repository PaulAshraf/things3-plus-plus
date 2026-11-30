// What the background agent last reported about itself, so `doctor` can show the agent's own
// access to Things (macOS grants Full Disk Access per app, so the terminal's access says nothing
// about the agent's). Nothing secret in here.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configDir } from "../config.js";

export interface AgentStatus {
  pid: number;
  /** The node binary launchd runs: the one that needs Full Disk Access. */
  node: string;
  mode: "database" | "basic";
  at: string;
}

export const agentStatusPath = () => join(configDir(), "agent-status.json");

export function writeAgentStatus(mode: AgentStatus["mode"]): void {
  const dir = configDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  const status: AgentStatus = { pid: process.pid, node: process.execPath, mode, at: new Date().toISOString() };
  writeFileSync(agentStatusPath(), `${JSON.stringify(status, null, 2)}\n`, { mode: 0o600 });
  chmodSync(agentStatusPath(), 0o600);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The running agent's status, or null when no agent is running (or it hasn't reported yet). */
export function readAgentStatus(): AgentStatus | null {
  try {
    const s = JSON.parse(readFileSync(agentStatusPath(), "utf8")) as Partial<AgentStatus>;
    if (typeof s.pid !== "number" || typeof s.node !== "string" || (s.mode !== "database" && s.mode !== "basic")) return null;
    return alive(s.pid) ? (s as AgentStatus) : null;
  } catch {
    return null;
  }
}
