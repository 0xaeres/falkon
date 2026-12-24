/** How often the git tools look repositories up, and how list_commits runs its two git commands. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scopeFor } from "./access";
import { gitToolDefinitions } from "./gitTools";
import { toolDefinitions, type ToolContext, type ToolRepo } from "./tools";

const repo = (name: string, dir: string) => ({ name, path: dir }) as ToolRepo;

test("a many-repository call lists once and looks up only names the list lacks; a hidden name reads like a missing one", async () => {
  const tmp = os.tmpdir();
  const code = Array.from({ length: 20 }, (_, i) => repo(`x/code${i}`, tmp));
  const hidden = repo("x/secret", tmp), knowledge = repo("x/kb", tmp);
  let lists = 0;
  const looked: string[] = [];
  const ctx: ToolContext = {
    deps: {
      listRepos: async () => { lists++; return [...code, hidden]; },
      getRepo: async (name) => { looked.push(name); return [...code, hidden, knowledge].find((r) => r.name === name); },
    },
    scope: scopeFor([...code, knowledge].map((r) => r.name).concat("x/gone")),
  };
  const all = await gitToolDefinitions.search_commits.execute({ count: 50 }, ctx);
  assert.equal(JSON.parse(all.output).filters.repos.length, 20);
  assert.deepEqual([lists, looked], [1, []]);

  lists = 0;
  const named = await gitToolDefinitions.search_commits.execute({ count: 50, repos: ["x/code1", "x/kb", "x/secret", "x/gone"] }, ctx);
  assert.deepEqual([lists, looked], [1, ["x/kb", "x/gone"]]);
  const gaps: string[] = JSON.parse(named.output).coverageGaps;
  assert.ok(gaps.includes('repository "x/secret" not found') && gaps.includes('repository "x/gone" not found'), named.output);
  assert.ok(!gaps.some((g) => g.includes('"x/kb" not found')));
});

// ---- list_commits: a stand-in `git` on PATH, whose log only finishes once rev-list has started ----

async function listCommits(env: { LOG_FAIL?: string; COUNT_FAIL?: string; COUNT_HANG?: string }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "falkon-shim-"));
  fs.writeFileSync(path.join(dir, "git"), `#!/bin/sh
case "$*" in
  *rev-list*) touch "${dir}/counted"; [ -n "$COUNT_HANG" ] && exec sleep 3; [ -n "$COUNT_FAIL" ] && { echo "fatal: count broke" >&2; exit 128; }; echo 7;;
  *) i=0; while [ ! -f "${dir}/counted" ] && [ $i -lt 100 ]; do sleep 0.05; i=$((i+1)); done
     [ -f "${dir}/counted" ] || { echo "fatal: count never started" >&2; exit 128; }
     [ -n "$LOG_FAIL" ] && { sleep 0.2; echo "fatal: log broke" >&2; exit 128; }; exit 0;;
esac
`, { mode: 0o755 });
  const saved = { ...process.env };
  Object.assign(process.env, env, { PATH: `${dir}:${process.env.PATH}` });
  try {
    const ctx: ToolContext = { deps: { getRepo: async () => repo("x/a", dir), listRepos: async () => [] }, scope: scopeFor(["x/a"]) };
    return await toolDefinitions.list_commits.execute({ repo: "x/a", page: 1, perPage: 50 }, ctx);
  } finally {
    for (const k of ["LOG_FAIL", "COUNT_FAIL", "COUNT_HANG", "PATH"]) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("list_commits runs the log and the count together", async () => {
  assert.deepEqual(JSON.parse((await listCommits({})).output), { commits: [], totalCount: 7 });
});

test("list_commits: a failing log or count keeps its error text, and the log's wins when both fail", async () => {
  const says = (what: string) => ({ message: `Failed to search commits in repository x/a: fatal: ${what} broke\n` });
  await assert.rejects(listCommits({ LOG_FAIL: "1" }), says("log"));
  await assert.rejects(listCommits({ COUNT_FAIL: "1" }), says("count"));
  await assert.rejects(listCommits({ LOG_FAIL: "1", COUNT_FAIL: "1" }), says("log")); // the count fails first here
  const start = Date.now();
  await assert.rejects(listCommits({ LOG_FAIL: "1", COUNT_HANG: "1" }), says("log"));
  assert.ok(Date.now() - start < 2500, "a log error does not wait for a stalled count");
});
