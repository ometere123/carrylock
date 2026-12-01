import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { getFixture } from "../src/lib/fixtures";
import { reviewMeteredGraph } from "../src/lib/graph-review";
import type { GraphClient } from "../src/lib/graph-client";
import { FakeGraphClient, fakePins } from "./support/fake-graph-client";

const fixture = getFixture("closure-verified")!;
const graphReservation = 25_000;
const base = {
  version: 1, calls: 72, spendMicros: 409_280, clients: {}, cache: {},
  pending: { previous: { id: "previous", expires: 1, reservedMicros: 5_000 } },
  records: [{ sequence: 72, reservationId: "previous", status: "reserved", estimatedConservativeUsd: 0.005 }],
};
const request = () => new Request("http://localhost/api/review");

async function sandbox(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "carrylock-graph-budget-"));
  const file = join(dir, "ledger.json");
  await writeFile(file, JSON.stringify(base));
  const env: Record<string, string | undefined> = {
    CI: undefined, VERCEL: undefined, VERCEL_ENV: undefined, SERV_FINAL_DEMO_LOCAL: undefined,
    SERV_BUDGET_LEDGER_PATH: file, SERV_DEV_MAX_CALLS: "80", SERV_BUDGET_USED_CALLS: "18", SERV_BUDGET_USED_USD: "0.262480",
    SERV_BUDGET_REDIS_URL: undefined, SERV_BUDGET_REDIS_TOKEN: undefined, SERV_SHARED_MAX_CALLS: undefined,
    SERV_GRAPH_LIVE_ENABLED: "1", SERV_MAX_SPEND_USD: "0.5", SERV_LIVE_MAX_PER_HOUR: "1",
  };
  const before = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const set = (values: typeof env) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  set(env);
  t.after(async () => {
    set(before);
    await rm(file, { force: true });
    await rmdir(dir);
  });
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Offline: unexpected network request"); });
  return { read: async () => JSON.parse(await readFile(file, "utf8")), set, network };
}

function simulatedTransport(
  t: TestContext,
  checkReservation: () => Promise<void>,
  costUsd: number | null,
) {
  const fake = new FakeGraphClient({ events: fixture.events, alter: reply => {
    for (const run of reply.executions) {
      for (const node of run.nodes) node.costUsd = node.type === "agent" ? costUsd : 0;
    }
    return reply;
  } });
  // Simulate the provider side of the metered boundary in process. This never services a web route.
  const client = {
    kind: "openserv" as const,
    run: t.mock.fn<GraphClient["run"]>(async (request, signal) => {
      await checkReservation();
      return fake.run(request, signal);
    }),
  };
  return { client, pins: fakePins, apiKey: "offline-placeholder", reservationMicros: () => graphReservation };
}

test("shared ledger reserves the worst path, settles reported graph costs, fences duplicates and reuses encrypted executions", async t => {
  const { read, network } = await sandbox(t);
  const config = simulatedTransport(t, async () => {
    const ledger = await read();
    assert.equal(ledger.calls, 74);
    assert.equal(ledger.spendMicros, base.spendMicros + graphReservation);
    assert.equal(Object.keys(ledger.pending).length, 2);
  }, 0.004);
  const runs = await Promise.all([
    reviewMeteredGraph(fixture.input, request(), config),
    reviewMeteredGraph(fixture.input, request(), config),
  ]);
  assert.equal(config.client.run.mock.callCount(), 1);
  const primary = runs.find(row => row.source.graph.attempted)!;
  assert.equal(primary.source.graph.accounting, "settled");
  assert.equal(primary.review.verdict, "NO_CONFLICT_FOUND");
  const ledger = await read();
  assert.equal(ledger.calls, 73);
  assert.equal(ledger.spendMicros, 413_280);
  assert.deepEqual(ledger.pending, base.pending);
  assert.deepEqual(ledger.records[0], base.records[0]);
  assert.equal(ledger.records[1].reportedUsd, 0.004);
  assert.equal(ledger.records[1].callUnits, 1);
  const cached = await reviewMeteredGraph(fixture.input, request(), config);
  assert.equal(cached.source.graph.cacheHit, true);
  assert.equal(cached.source.graph.attempted, false);
  assert.deepEqual(cached.source.graph.executions, primary.source.graph.executions);
  const cache = Object.values(ledger.cache) as { sealed: string }[];
  assert.equal(cache.length, 1);
  assert.ok(cache[0].sealed.length > 0);
  assert.ok(!JSON.stringify(cache).includes("test-execution-"));
  assert.deepEqual(await read(), ledger);

  const fresh = await reviewMeteredGraph(fixture.input, request(), config, "second-evaluation");
  assert.equal(fresh.source.mode, "graph_unavailable");
  assert.match(fresh.source.graph.issues[0], /one hour/);
  assert.equal(config.client.run.mock.callCount(), 1);
  assert.equal(network.mock.callCount(), 0);
});

test("unknown graph prices retain their reservation and fence duplicates without a cache entry", async t => {
  const { read, set } = await sandbox(t);
  set({ SERV_LIVE_MAX_PER_HOUR: "3" });
  const config = simulatedTransport(t, async () => undefined, null);
  const first = await reviewMeteredGraph(fixture.input, request(), config);
  assert.equal(first.source.graph.accounting, "unconfirmed");
  assert.equal(first.source.graph.status, "partial");
  assert.equal(first.review.verdict, "REVIEW_REQUIRED");
  const ledger = await read();
  assert.equal(ledger.calls, 73);
  assert.equal(ledger.spendMicros, base.spendMicros + graphReservation);
  assert.equal(Object.keys(ledger.pending).length, 2);
  assert.equal(Object.keys(ledger.cache).length, 0);
  const repeat = await reviewMeteredGraph(fixture.input, request(), config);
  assert.equal(repeat.source.mode, "graph_unavailable");
  assert.equal(config.client.run.mock.callCount(), 1);
});

test("graph budget blocks exhausted quotas, insufficient dollars, CI and Redis failure before the provider", async t => {
  const { read, set, network } = await sandbox(t);
  const config = simulatedTransport(t, async () => undefined, 0);
  for (const [env, message] of [
    [{ SERV_DEV_MAX_CALLS: "78" }, /request budget/],
    [{ SERV_DEV_MAX_CALLS: "80", SERV_MAX_SPEND_USD: "0.42" }, /spending budget/],
    [{ SERV_MAX_SPEND_USD: "0.5", CI: "true" }, /disabled/],
    [{ CI: undefined, VERCEL: "1", SERV_BUDGET_REDIS_URL: "https://budget.test", SERV_BUDGET_REDIS_TOKEN: "offline",
      SERV_SHARED_MAX_CALLS: "80" }, /shared SERV budget could not be confirmed/],
  ] as const) {
    set(env);
    const result = await reviewMeteredGraph(fixture.input, request(), config);
    assert.equal(result.source.mode, "graph_unavailable");
    assert.equal(result.review.verdict, "REVIEW_REQUIRED");
    assert.match(result.source.graph.issues[0], message);
  }
  assert.equal(config.client.run.mock.callCount(), 0);
  assert.equal(network.mock.callCount(), 1);
  assert.deepEqual(await read(), base);
});
