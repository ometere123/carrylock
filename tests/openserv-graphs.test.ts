import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { bundleAdvisoryScript } from "../scripts/prepare-graphs";
import { evaluationCases } from "../scripts/serv-cases";
import { GET, POST } from "../src/app/api/review/route";
import { getFixture } from "../src/lib/fixtures";
import { reconcile } from "../src/lib/engine";
import { graphRequest, runGraphReview } from "../src/lib/graph-client";
import { advisorySignals, reconciliationEvidence } from "../src/lib/graph-native";
import { OpenServGraphClient } from "../src/lib/openserv-graphs";
import { reconcileLocalGraphCharge } from "../src/lib/serv-budget";
import { modelOutput } from "./support/fake-graph-client";

const hold = getFixture("relief-reinstatement")!;
const verified = getFixture("closure-verified")!;
const evidence = { id: "gr_evidence", version: "local-review-1" };
const advisory = { id: "gr_advisory", version: "local-review-2" };

test("the optional native Script bundle reproduces local decisions without Node globals, imports or network", async () => {
  const source = await bundleAdvisoryScript();
  const bundled = runInNewContext(source + "\nCarryLockAdvisory", {}, { timeout: 1000 });
  for (const { input, events, id } of evaluationCases) {
    const issues = ["Synthetic coverage issue"];
    const localReview = reconcile(input, events, { issues });
    assert.deepEqual(
      JSON.parse(JSON.stringify(bundled.reconcileForDecision({ input, events, issues }))),
      advisorySignals(localReview), id,
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(bundled.reconcileForVerification({ input, events, issues }))),
      reconciliationEvidence(localReview), id,
    );
  }
});

function response(model: string, text: string, id: string, fields = {}) {
  return Response.json({
    id: "resp_" + id, object: "response", model,
    output: [{ role: "assistant", type: "message", content: [{ type: "output_text", text }] }],
    usage: { input_tokens: 120, output_tokens: 42, total_tokens: 162 },
    ...fields,
  }, { headers: { "x-openserv-request-id": "run_" + id } });
}

test("composed reconciliation records disagreement and cannot weaken a local hold", async () => {
  const fetchResponse: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    if (payload.model === evidence.id) return response(evidence.id, modelOutput(hold.input, hold.events), "evidence");
    assert.equal(JSON.parse(payload.instructions).input.shifts.length, hold.input.shifts.length);
    return response(advisory.id, JSON.stringify({ verdict: "NO_CONFLICT_FOUND", obligations: [] }), "continuity");
  };
  const pins = { evidence, advisory: { ...advisory, input: "continuity-v1" as const } };
  const review = await runGraphReview(new OpenServGraphClient("test-only", fetchResponse), graphRequest(hold.input, pins));
  assert.equal(review.review.verdict, "HOLD");
  assert.equal(review.source.graph.executions.length, 2);
  assert.equal(review.source.graph.responsesComplete, true);
  assert.match(review.source.graph.issues.join(" "), /disagrees with local obligation/);
});

test("composed reconciliation accepts a matching closure without delegating advisory authority", async () => {
  const local = reconcile(verified.input, verified.events);
  const fetchResponse: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    return payload.model === evidence.id
      ? response(evidence.id, modelOutput(verified.input, verified.events), "evidence")
      : response(advisory.id, JSON.stringify(reconciliationEvidence(local)), "continuity");
  };
  const pins = { evidence, advisory: { ...advisory, input: "continuity-v1" as const } };
  const review = await runGraphReview(new OpenServGraphClient("offline", fetchResponse), graphRequest(verified.input, pins));
  assert.equal(review.review.verdict, "NO_CONFLICT_FOUND");
  assert.equal(review.source.graph.status, "completed");
  assert.deepEqual(review.source.graph.issues, []);
});

test("continuity receives canonical grounded observations and retains rejected cross-permit claims", async () => {
  const fixture = getFixture("wrong-permit")!;
  const claimed = fixture.events.find(event => event.status === "CLOSURE_CLAIM")!;
  const active = fixture.events.find(event => event.status === "ACTIVE")!;
  const events = [{ ...active, equipmentId: "p-110", permitId: "ptw-110" }, { ...claimed, permitId: null }];
  const fetchResponse: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    if (payload.model === evidence.id) return response(evidence.id, modelOutput(fixture.input, events), "evidence");
    const sent = JSON.parse(payload.instructions);
    assert.deepEqual(sent.events, [active]);
    assert.match(sent.issues.join(" "), /independent source grounding/);
    return response(advisory.id, JSON.stringify(reconciliationEvidence(reconcile(fixture.input, events))), "continuity");
  };
  const pins = { evidence, advisory: { ...advisory, input: "continuity-v1" as const } };
  const result = await runGraphReview(new OpenServGraphClient("offline", fetchResponse), graphRequest(fixture.input, pins));
  assert.equal(result.review.verdict, "HOLD");
  assert.ok(result.review.findings.some(finding => finding.code === "EVIDENCE_REJECTED"));
  assert.deepEqual(result.source.graph.evidence?.rejectedGroundingIndices, [1]);
  assert.ok(!result.source.graph.issues.some(issue => issue.includes("disagrees")));
});

test("saved-graph Responses sends the exact v2.2 input to the graph and records only attributable provider metadata", async t => {
  const fetchResponse = t.mock.fn<typeof fetch>(async (url, init) => {
    assert.equal(url, "https://inference-api.openserv.ai/v1/responses");
    assert.equal(init?.redirect, "error");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      model: evidence.id, instructions: JSON.stringify({ shifts: verified.input.shifts, equipment: verified.input.equipment }),
    });
    return response(evidence.id, modelOutput(verified.input, verified.events), "actual");
  });
  const result = await runGraphReview(new OpenServGraphClient("offline", fetchResponse), graphRequest(verified.input, { evidence, advisory }));
  assert.equal(result.review.verdict, "NO_CONFLICT_FOUND");
  assert.equal(result.source.mode, "graph");
  assert.equal(result.source.graph.status, "completed");
  assert.equal(result.source.graph.traceComplete, false);
  assert.equal(fetchResponse.mock.callCount(), 1, "No ambiguity, so Graph B is skipped.");
  const [run] = result.source.graph.executions;
  assert.equal(run.executionId, "run_actual");
  assert.equal(run.response?.id, "resp_actual");
  assert.deepEqual(run.response?.usage, { inputTokens: 120, outputTokens: 42, totalTokens: 162 });
  assert.equal(run.version, null);
  assert.equal(run.response?.configuredRevision, "local-review-1");
  assert.deepEqual(run.nodes, []);
});

test("a disappearing restriction triggers the independent check before triage", async t => {
  const fetchResponse = t.mock.fn<typeof fetch>(async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.model === evidence.id) return response(evidence.id, modelOutput(hold.input, []), "evidence");
    assert.equal(body.model, advisory.id);
    const instructions = JSON.parse(body.instructions);
    assert.deepEqual(Object.keys(instructions), ["findingCodes", "unresolvedObligationCount", "lowConfidenceCount"]);
    assert.ok(instructions.findingCodes.includes("INPUT_INCOMPLETE"));
    return response(advisory.id, '{"label":"human_review","confidence":0.91}', "advisory");
  });
  const result = await runGraphReview(new OpenServGraphClient("offline", fetchResponse), graphRequest(hold.input, { evidence, advisory }));
  assert.notEqual(result.review.verdict, "NO_CONFLICT_FOUND");
  assert.match(result.source.graph.issues.join(" "), /without a grounded restriction candidate/);
  assert.equal(result.source.graph.guard.triage, "human_review");
  assert.deepEqual(result.source.graph.executions.map(item => item.executionId), ["run_evidence", "run_advisory"]);
});

test("grounded multi-sentence quotes cover the exact restriction cue without covering a separate occurrence", async () => {
  const client = new OpenServGraphClient("offline", async () =>
    response(evidence.id, modelOutput(hold.input, hold.events), "long-quotes"),
  );
  const original = await runGraphReview(client, graphRequest(hold.input, { evidence }));
  assert.equal(original.review.verdict, "HOLD");
  assert.equal(original.source.graph.status, "completed");
  assert.deepEqual(original.source.graph.issues, []);

  const laterNote = "PSV-204 unavailable at handover.";
  const input = { ...hold.input, shifts: hold.input.shifts.map((shift, index) =>
    index === 1 ? { ...shift, notes: shift.notes + "\n" + laterNote } : shift,
  ) };
  const later = await runGraphReview(client, graphRequest(input, { evidence }));
  assert.equal(later.review.verdict, "HOLD");
  assert.match(later.source.graph.issues.join(" "), /s2 contains a restriction phrase/);
});

test("wire-format replay preserves expected advisories throughout the synthetic evaluation suite", async () => {
  const mismatches = [];
  for (const fixture of evaluationCases) {
    const client = new OpenServGraphClient("offline", async () =>
      response(evidence.id, modelOutput(fixture.input, fixture.events), fixture.id),
    );
    const result = await runGraphReview(client, graphRequest(fixture.input, { evidence }));
    if (result.review.verdict !== fixture.expected.verdict) {
      mismatches.push([fixture.id, fixture.expected.verdict, result.review.verdict, result.source.graph.issues]);
    }
    if (fixture.expected.verdict !== "NO_CONFLICT_FOUND") {
      const omitted = new OpenServGraphClient("offline", async () =>
        response(evidence.id, modelOutput(fixture.input, []), fixture.id + "-omitted"),
      );
      const guarded = await runGraphReview(omitted, graphRequest(fixture.input, { evidence }));
      assert.notEqual(guarded.review.verdict, "NO_CONFLICT_FOUND", fixture.id + " with all events omitted");
    }
  }
  assert.deepEqual(mismatches, []);
});

test("HTTP failures preserve any returned run ID and a partial advisory preserves the evidence verdict", async () => {
  const fixture = getFixture("bypass-omitted")!;
  const client = new OpenServGraphClient("offline", async (_url, init) => {
    return JSON.parse(String(init?.body)).model === evidence.id
      ? response(evidence.id, modelOutput(fixture.input, fixture.events.map(event => ({ ...event, confidence: "LOW" }))), "evidence")
      : new Response("internal detail", { status: 502, headers: { "x-openserv-request-id": "run_failed" } });
  });
  const result = await runGraphReview(client, graphRequest(fixture.input, { evidence, advisory }));
  assert.equal(result.review.verdict, "HOLD");
  assert.equal(result.source.graph.status, "partial");
  assert.equal(result.source.graph.responsesComplete, false);
  const failed = result.source.graph.executions.at(-1);
  assert.equal(failed?.executionId, "run_failed");
  assert.equal(failed?.response?.httpStatus, 502);
  assert.ok(!JSON.stringify(result).includes("internal detail"));
});

test("missing identity, mismatch, refused, paused, oversize and malformed Responses all require review", async () => {
  const output = modelOutput(verified.input, verified.events);
  for (const [name, makeResponse] of [
    ["missing run ID", () => Response.json({ id: "resp_no_run" })],
    ["wrong graph", () => response("gr_wrong", output, "wrong")],
    ["incomplete", () => response(evidence.id, output, "partial", { status: "incomplete" })],
    ["refusal", () => response(evidence.id, output, "refused", {
      output: [{ type: "message", role: "assistant", content: [{ type: "refusal" }] }],
    })],
    ["paused", () => response(evidence.id, output, "tool", { output: [{ type: "function_call" }] })],
    ["oversized", () => new Response("x".repeat(513_000), { headers: { "x-openserv-request-id": "run_large" } })],
    ["malformed wire JSON", () => new Response("{", { headers: { "x-openserv-request-id": "run_malformed" } })],
  ] as const) {
    const result = await runGraphReview(new OpenServGraphClient("offline", async () => makeResponse()), graphRequest(verified.input, { evidence }));
    assert.equal(result.review.verdict, "REVIEW_REQUIRED", name);
    assert.deepEqual(result.events, [], name);
    assert.equal(result.source.graph.responsesComplete, false, name);
  }
});

test("the configured web route reserves the approved path and caches a genuine-format receipt without inventing cost", async t => {
  const directory = await mkdtemp(join(tmpdir(), "carrylock-openserv-"));
  const ledgerFile = join(directory, "expansion.json");
  const env = {
    CI: undefined, VERCEL: undefined, VERCEL_ENV: undefined, SERV_EXPANSION_REDIS_URL: undefined,
    SERV_EXPANSION_REDIS_TOKEN: undefined, SERV_BUDGET_ACCOUNT: "expansion", SERV_API_KEY: "offline",
    SERV_GRAPH_LIVE_ENABLED: "1", SERV_GRAPH_EVIDENCE_ID: evidence.id, SERV_GRAPH_EVIDENCE_REVISION: evidence.version,
    SERV_GRAPH_ADVISORY_ID: "", SERV_GRAPH_ADVISORY_REVISION: "", SERV_GRAPH_MAX_MODEL_CALLS: "2",
    SERV_GRAPH_MAX_REVIEW_MICRO_USD: "10000", SERV_EXPANSION_LEDGER_PATH: ledgerFile,
    SERV_EXPANSION_MAX_CALLS: "30", SERV_EXPANSION_MAX_SPEND_USD: "0.5",
    SERV_GRAPH_PUBLIC_DEMO_ENABLED: undefined, SERV_GRAPH_ADVISORY_INPUT: undefined,
  };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const setEnv = (values: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  setEnv(env);
  t.after(async () => {
    setEnv(previous);
    await rm(ledgerFile, { force: true });
    await rmdir(directory);
  });
  assert.equal((await GET().json()).graphReady, false, "Two calls omit the worst-case platform charges.");
  process.env.SERV_GRAPH_MAX_MODEL_CALLS = "3";
  assert.equal((await GET().json()).graphReady, true);
  const network = t.mock.method(globalThis, "fetch", async () => {
    const ledger = JSON.parse(await readFile(ledgerFile, "utf8"));
    assert.equal(ledger.calls, 3);
    assert.equal(ledger.spendMicros, 10_000);
    assert.equal(Object.keys(ledger.pending).length, 1);
    return response(evidence.id, modelOutput(verified.input, verified.events), "metered");
  });
  const invoke = async () => (await POST(new Request("http://localhost/api/review", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scenarioId: verified.id, mode: "graph" }),
  }))).json();
  const first = await invoke();
  assert.equal(first.receipt.extraction.mode, "graph");
  assert.equal(first.receipt.extraction.graph.accounting, "bounded");
  assert.equal(first.receipt.extraction.graph.budgetUpperBoundUsd, 0.01);
  const cached = await invoke();
  assert.equal(cached.receipt.extraction.graph.cacheHit, true);
  assert.equal(cached.receipt.extraction.graph.attempted, false);
  assert.equal(cached.receipt.extraction.graph.executions[0].executionId, "run_metered");
  assert.equal(network.mock.callCount(), 1);
  const ledger = JSON.parse(await readFile(ledgerFile, "utf8"));
  assert.equal(ledger.calls, 3);
  assert.equal(ledger.spendMicros, 10_000);
  assert.equal(ledger.records[0].reportedUsd, null);
  assert.equal(ledger.records[0].accounting, "bounded");
  assert.deepEqual(ledger.records[0].providerRunIds, ["run_metered"]);
  assert.deepEqual(ledger.pending, {});
  assert.ok(!JSON.stringify(ledger.cache).includes("run_metered"));
  await assert.rejects(reconcileLocalGraphCharge("run_unknown", 400, "offline"), /reservation/);
  await assert.rejects(reconcileLocalGraphCharge("run_metered", 10_001, "offline"), /cannot reconcile/);

  // Before run IDs were recorded on the ledger, the encrypted result was the only source.
  delete ledger.records[0].providerRunIds;
  await writeFile(ledgerFile, JSON.stringify(ledger));
  await assert.rejects(reconcileLocalGraphCharge("run_metered", 400, "wrong-key"), /reservation/);
  assert.deepEqual(await reconcileLocalGraphCharge("run_metered", 400, "offline"), { spendMicros: 400, upperMicros: 400 });
  assert.deepEqual(await reconcileLocalGraphCharge("run_metered", 400, "offline"), { spendMicros: 400, upperMicros: 400 });
  await assert.rejects(reconcileLocalGraphCharge("run_metered", 399, "offline"), /already has/);
  const reconciled = JSON.parse(await readFile(ledgerFile, "utf8"));
  assert.equal(reconciled.calls, 3);
  assert.equal(reconciled.records[0].estimatedConservativeUsd, 0.01);
  assert.equal(reconciled.records[0].reportedUsd, null);
  assert.equal(reconciled.records[0].providerChargeUpperMicros, 400);
  assert.equal((await invoke()).receipt.extraction.graph.cacheHit, true);
  assert.equal(network.mock.callCount(), 1);

  setEnv({ VERCEL_ENV: "production", VERCEL: "1", SERV_GRAPH_PUBLIC_DEMO_ENABLED: "1" });
  assert.equal((await GET().json()).graphReady, false, "Production requires the shared account ledger.");
  setEnv({ SERV_EXPANSION_REDIS_URL: "https://budget.test", SERV_EXPANSION_REDIS_TOKEN: "offline" });
  const production = await GET().json();
  assert.equal(production.graphReady, true);
  assert.equal(production.graphCustomReady, false);
  const custom = await POST(new Request("https://example.test/api/review", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input: verified.input, mode: "graph" }),
  }));
  const blocked = (await custom.json()).receipt.extraction;
  assert.equal(blocked.mode, "graph_unavailable");
  assert.match(blocked.graph.issues[0], /bundled synthetic scenarios/);
  assert.equal(network.mock.callCount(), 1);
});
