import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { FIXTURES, getFixture } from "../src/lib/fixtures";
import { buildExtractionRequest } from "../src/lib/extraction";
import { reconcile } from "../src/lib/engine";
import { graphRequest, runGraphReview, type GraphReply } from "../src/lib/graph-client";
import { guardGraphAdvisory, prepareGraphEvidence, triageLabels } from "../src/lib/graph-steps";
import { createReceipt, hashInput } from "../src/lib/receipt";
import { GET, POST } from "../src/app/api/review/route";
import { evaluationCases } from "../scripts/serv-cases";
import { score } from "../scripts/evaluate-serv";
import { FakeGraphClient, fakePins, modelOutput } from "./support/fake-graph-client";
import snapshot from "./snapshots/pre-graph-reviews.json";

const clearCase = getFixture("closure-verified")!;
const holdCase = getFixture("relief-reinstatement")!;
const reviewCase = getFixture("missing-information")!;

test("all pre-refactor review objects and the exact v2.2 prompt and schema match main", () => {
  const reviews = (cases: Readonly<typeof evaluationCases>) => Object.fromEntries(cases.map(({ id, input, events }) => [id, reconcile(input, events)]));
  assert.deepEqual(reviews(FIXTURES), snapshot.fixtures);
  assert.deepEqual(reviews(evaluationCases), snapshot.evaluation);
  const request = buildExtractionRequest(clearCase.input);
  assert.equal(hashInput(request.messages[0].content), snapshot.promptHash);
  assert.equal(hashInput(request.response_format), snapshot.schemaHash);
  assert.deepEqual(JSON.parse(request.messages[1].content), { shifts: clearCase.input.shifts, equipment: clearCase.input.equipment });
  assert.equal(createHash("sha256").update(request.messages[0].content).digest("hex"), snapshot.rawPromptSha256);
  assert.equal(createHash("sha256").update(JSON.stringify(request.response_format)).digest("hex"), snapshot.wireSchemaSha256);
});

test("the offline graph preserves deterministic reviews and verifies the executed path and hashes", async () => {
  for (const fixture of [...FIXTURES, ...evaluationCases]) {
    const { input, events } = fixture;
    const fake = new FakeGraphClient({ events });
    const { review, source } = await runGraphReview(fake, graphRequest(input, fakePins));
    assert.deepEqual(review, reconcile(input, events), fixture.id);
    assert.equal(source.mode, "graph_test_double");
    assert.equal(source.graph.traceIntegrity, "verified", fixture.id);
    assert.equal(fake.requests[0].promptHash, snapshot.promptHash);
    assert.equal(source.graph.guard.notWeakened, true);
    assert.equal(source.graph.executions.length, 2);
    const receipt = createReceipt(input, review, source, events);
    assert.equal(receipt.inputHashes.dataset, source.graph.executions[0].nodes[0].inputHash);
  }
});

test("repeated offline graph evaluations use fresh test-double runs against the existing scorer", async () => {
  for (const { input, events, ...fixture } of evaluationCases) {
    const fake = new FakeGraphClient({ events });
    const executionIds = new Set<string>();
    for (let repeat = 0; repeat < 3; repeat++) {
      const result = await runGraphReview(fake, graphRequest(input, fakePins));
      for (const execution of result.source.graph.executions) executionIds.add(execution.executionId);
      const row = score({ input, events, ...fixture }, result.events, result.source.graph.issues, true);
      assert.equal(row.actualVerdict, fixture.expected.verdict, fixture.id);
    }
    assert.equal(executionIds.size, 6);
  }
});

test("Graph A keeps every candidate and the engine rejects forged, cross-shift and misattributed excerpts", async () => {
  const { input, events } = clearCase;
  const forged = { ...events[0], quote: "Never written in this note." };
  const wrongShift = { ...events[0], shiftId: input.shifts[1].id };
  const wrongEquipment = { ...events[0], equipmentId: "OTHER-ASSET" };
  const wrongPermit = { ...events[0], permitId: "OTHER-PERMIT" };
  const malformed = { ...events[0], verdict: "NO_CONFLICT_FOUND" };
  const rawCandidates = [...events, forged, wrongShift, wrongEquipment, wrongPermit, malformed];
  for (const length of [0, 1, 2, 17, 160]) {
    const candidates = Array.from({ length }, (_, index) => rawCandidates[index % rawCandidates.length]);
    const prepared = prepareGraphEvidence(input, modelOutput(input, candidates));
    assert.deepEqual(prepared.rawCandidates, candidates);
    assert.equal(prepared.events.length + prepared.rejectedCandidateIndices.length, length);
  }
  const result = await runGraphReview(new FakeGraphClient({ content: modelOutput(input, rawCandidates) }), graphRequest(input, fakePins));
  assert.equal(result.review.verdict, "REVIEW_REQUIRED");
  assert.ok(result.review.findings.some(finding => finding.code === "EVIDENCE_REJECTED"));
  assert.deepEqual(result.source.graph.evidence?.rejectedGroundingIndices, [2, 3, 4, 5]);
  assert.deepEqual(result.source.graph.evidence?.rejectedCandidateIndices, [6]);
  assert.equal(result.source.graph.evidence?.candidateCount, 7);
  assert.equal(result.source.graph.status, "partial");
});

test("the advisory guard keeps deterministic verdicts and fences unsafe or low-confidence triage", () => {
  for (const fixture of [holdCase, reviewCase, clearCase]) {
    for (const triage of [
      null, ...triageLabels.map(label => ({ label, confidence: 0.95 })),
      { label: "human_review", confidence: 0.1 },
      { label: "unknown", confidence: 0.95 },
      { label: "human_review", confidence: 0.95, verdict: "NO_CONFLICT_FOUND" },
      { label: "HOLD", confidence: 1 },
    ]) {
      const guarded = guardGraphAdvisory(fixture.input, fixture.events, [], [], triage);
      assert.equal(guarded.guard.notWeakened, true);
      if (fixture === holdCase) assert.equal(guarded.review.verdict, "HOLD");
      if (fixture === reviewCase) assert.equal(guarded.review.verdict, "REVIEW_REQUIRED");
      if (fixture === clearCase && triage === null) assert.equal(guarded.review.verdict, "NO_CONFLICT_FOUND");
      if (guarded.guard.triageStatus !== "accepted") assert.equal(guarded.guard.triage, null);
    }
  }
  const invalid = guardGraphAdvisory(reviewCase.input, reviewCase.events, [], [],
    { label: "unknown", confidence: 0.95 });
  assert.equal(invalid.guard.triageStatus, "invalid");
  assert.ok(invalid.issues.some(issue => issue.includes("invalid decision")));
});

test("graph failure matrix never clears the closure case or substitutes fixture annotations", async () => {
  const { input, events } = clearCase;
  const cases: [string, ConstructorParameters<typeof FakeGraphClient>[0]][] = [
    ["malformed JSON", { content: "{" }],
    ["schema violation", { content: JSON.stringify({ events, coverage: [], verdict: "NO_CONFLICT_FOUND" }) }],
    ["missing coverage", { content: JSON.stringify({ events, coverage: [] }) }],
    ["garbage triage", { content: JSON.stringify({ events, coverage: [] }), triage: "clear" }],
    ["low-confidence Decision", { content: JSON.stringify({ events, coverage: [] }), triage: { label: "human_review", confidence: 0.3 } }],
    ["oversize", { content: "x".repeat(250_001) }],
    ["truncation", { alter: reply => ({ ...reply, extraction: { content: reply.extraction!.content, complete: false } }) }],
    ["node error", { alter: reply => change(reply, r => { r.executions[0].nodes[1].status = "failed"; }) }],
    ["partial Graph B failure", { alter: reply => ({ ...reply, status: "partial", executions: reply.executions.slice(0, 1) }) }],
    ["version mismatch", { alter: reply => change(reply, r => { r.executions[0].version = "other"; }) }],
    ["hash mismatch", { alter: reply => change(reply, r => { r.executions[1].nodes[0].inputHash = "0".repeat(64); }) }],
    ["duplicate execution ID", { alter: reply => change(reply, r => { r.executions[1].executionId = r.executions[0].executionId; }) }],
    ["missing IDs", { alter: reply => change(reply, r => r.executions.forEach(run => { run.executionId = " "; })) }],
    ["transport failure", { wait: () => Promise.reject(new Error("unavailable")) }],
  ];
  for (const [name, options] of cases) {
    const result = await runGraphReview(new FakeGraphClient(options), graphRequest(input, fakePins));
    assert.equal(result.review.verdict, "REVIEW_REQUIRED", name);
    assert.equal(result.source.mode, "graph_test_double", name);
    assert.ok(["unavailable", "partial"].includes(result.source.graph.status), name);
    assert.ok(result.source.graph.issues.length > 0, name);
    if (options?.content === undefined) assert.equal(result.events.length, 0, name);
  }
});

function change(reply: GraphReply, fn: (reply: GraphReply) => void) {
  fn(reply);
  return reply;
}

test("a timed-out graph client is aborted and known register holds survive the failure", async t => {
  const fixture = getFixture("bypass-omitted")!;
  const timedOut = new DOMException("Timed out", "TimeoutError");
  t.mock.method(AbortSignal, "timeout", (duration: number) => {
    assert.equal(duration, 35_000);
    const controller = new AbortController();
    setTimeout(() => controller.abort(timedOut), 10);
    return controller.signal;
  });
  const fake = new FakeGraphClient({ wait: () => new Promise(() => {}) });
  const result = await runGraphReview(fake, graphRequest(fixture.input, fakePins));
  assert.equal(result.review.verdict, "HOLD");
  assert.deepEqual(result.events, []);
  assert.equal(result.source.graph.status, "unavailable");
  assert.match(result.source.graph.issues[0], /timed out/i);
});

test("web route defaults to fixture or direct, exposes readiness and safely declines all graph presets", async t => {
  const network = t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected external request"); });
  const before = process.env.SERV_LIVE_ENABLED;
  process.env.SERV_LIVE_ENABLED = "0";
  t.after(() => { if (before === undefined) delete process.env.SERV_LIVE_ENABLED; else process.env.SERV_LIVE_ENABLED = before; });
  const request = (body: unknown) => new Request("http://localhost/api/review", {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
  });
  assert.equal((await GET().json()).graphReady, false);
  const { receipt } = await (await POST(request({ scenarioId: clearCase.id }))).json();
  assert.equal(receipt.extraction.mode, "synthetic_fixture");
  assert.equal("graph" in receipt.extraction, false);
  const direct = await (await POST(request({ input: clearCase.input }))).json();
  assert.equal(direct.receipt.extraction.mode, "serv");
  assert.equal("graph" in direct.receipt.extraction, false);
  const directPreset = await (await POST(request({ scenarioId: clearCase.id, mode: "direct" }))).json();
  assert.equal(directPreset.receipt.extraction.mode, "serv");
  assert.equal(directPreset.receipt.extractedCandidateCount, 0);
  for (const body of [{ input: clearCase.input }, ...FIXTURES.filter(item => item.demoLabel).map(({ id }) => ({ scenarioId: id }))]) {
    const result = await (await POST(request({ ...body, mode: "graph" }))).json();
    assert.equal(result.receipt.extraction.mode, "graph_unavailable");
    assert.equal(result.receipt.extraction.graph.attempted, false);
    assert.deepEqual(result.receipt.extraction.graph.executions, []);
    assert.equal(result.receipt.extractedCandidateCount, 0);
    assert.notEqual(result.review.verdict, "NO_CONFLICT_FOUND");
  }
  assert.equal((await POST(request({ scenarioId: "absent", mode: "graph" }))).status, 404);
  assert.equal(network.mock.callCount(), 0);
});

test("production refuses test doubles and receipts cannot label absent IDs as genuine", async t => {
  const fake = new FakeGraphClient({ events: clearCase.events });
  const result = await runGraphReview(fake, graphRequest(clearCase.input, fakePins));
  const missingIds = { ...result.source.graph, executions: [] };
  assert.throws(() => createReceipt(clearCase.input, result.review, { mode: "graph", graph: missingIds }, result.events), /execution ID/);
  const before = process.env.NODE_ENV;
  Object.assign(process.env, { NODE_ENV: "production" });
  t.after(() => {
    if (before === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Object.assign(process.env, { NODE_ENV: before });
  });
  const blocked = await runGraphReview(fake, graphRequest(clearCase.input, fakePins));
  assert.equal(blocked.source.mode, "graph_unavailable");
  assert.equal(fake.requests.length, 1);
  assert.throws(() => createReceipt(clearCase.input, result.review, result.source, result.events), /restricted/);
});
