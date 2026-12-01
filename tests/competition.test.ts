import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { POST } from "../src/app/api/break/route";
import { adversarialCases } from "../src/lib/adversarial";
import { canEnforceLiveBudget, inspectLocalEvaluationBudget, reserveServCall } from "../src/lib/serv-budget";

test("all public offline challenges execute the guard and report their actual results without network", async t => {
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected provider request"); });
  for (const entry of adversarialCases) {
    const response = POST(new Request("http://localhost/api/break?case=" + entry.id, { method: "POST" }));
    assert.equal(response.status, 200, entry.id);
    const result = await response.json();
    assert.equal(result.passed, true, JSON.stringify({ id: entry.id, result }));
    assert.notEqual(result.verdict, "NO_CONFLICT_FOUND");
    assert.ok(result.findings.some(({ code }: { code: string }) => code === result.expectedRule));
    assert.ok(result.elapsedMs >= 0);
    assert.equal("executions" in result, false);
  }
  assert.equal(POST(new Request("http://localhost/api/break?case=unexpected", { method: "POST" })).status, 404);
  assert.equal(network.mock.callCount(), 0);
});

test("the funded account starts at zero and separates old history, Redis settings and spend ceilings", async t => {
  const dir = await mkdtemp(join(tmpdir(), "carrylock-expansion-budget-"));
  const old = join(dir, "previous.json");
  const expansion = join(dir, "expansion.json");
  const historical = JSON.stringify({ version: 1, calls: 72, spendMicros: 409280, clients: {}, cache: {},
    pending: { old: { expires: 1, reservedMicros: 5000, id: "unresolved" } }, records: [] });
  await writeFile(old, historical);
  const values = {
    VERCEL: undefined, SERV_BUDGET_ACCOUNT: "expansion",
    SERV_BUDGET_LEDGER_PATH: old, SERV_EXPANSION_LEDGER_PATH: expansion, SERV_SHARED_MAX_CALLS: "99",
    SERV_BUDGET_REDIS_URL: "https://old-ledger.test", SERV_BUDGET_REDIS_TOKEN: "offline",
    SERV_EXPANSION_REDIS_URL: undefined, SERV_EXPANSION_REDIS_TOKEN: undefined,
    SERV_EXPANSION_MAX_CALLS: undefined, SERV_EXPANSION_MAX_SPEND_USD: undefined, SERV_MAX_SPEND_USD: "1",
  };
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(async () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(old, { force: true });
    await rm(expansion, { force: true });
    await rmdir(dir);
  });
  const fetchMock = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected old Redis access"); });
  assert.equal(canEnforceLiveBudget(), false);
  assert.deepEqual(await inspectLocalEvaluationBudget(), { account: "expansion", calls: 0, spendMicros: 0, regularRemaining: 0 });
  assert.equal((await reserveServCall("readiness", "tester", false, 1000, "test", "offline")).kind, "blocked");
  process.env.SERV_EXPANSION_MAX_CALLS = "6";
  process.env.SERV_EXPANSION_MAX_SPEND_USD = "0.05";
  assert.equal(canEnforceLiveBudget(), true);
  assert.equal((await reserveServCall("offline", "tester", false, 1000, "test", "offline")).kind, "allowed");
  const result = await inspectLocalEvaluationBudget();
  assert.equal(result.calls, 1);
  assert.equal(result.spendMicros, 1000);
  assert.equal(await readFile(old, "utf8"), historical);
  assert.equal(fetchMock.mock.callCount(), 0);
});
