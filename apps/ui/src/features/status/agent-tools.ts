import type { Status } from "@falkon/contracts";

/** The line under the Agent tools toggle: why the tier is off even when this Product's switch is on; null when nothing is in the way. */
export function agentToolsNote(setting: Status["agentTools"]): string | null {
  if (!setting) return null;
  if (!setting.operator) return "Off at the operator level: agentTools.enabled is not set in the config.";
  if (!setting.model) return "No model configured, so agent tools stay off.";
  return null;
}

/** Today's usage against the daily cap as a short line, e.g. "1,200 of 2,000,000 tokens (60 %), 3 calls today (UTC)"; null when the api sent none. */
export function usageLine(usage: Status["usage"]): string | null {
  if (!usage) return null;
  const used = usage.inputTokens + usage.outputTokens;
  const percent = Math.round((used / usage.dailyTokens) * 100);
  const calls = `${usage.calls} ${usage.calls === 1 ? "call" : "calls"}`;
  return `${used.toLocaleString("en-US")} of ${usage.dailyTokens.toLocaleString("en-US")} tokens (${percent}%), ${calls} today (UTC)`;
}
