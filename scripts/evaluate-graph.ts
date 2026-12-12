import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { graphRequest, runGraphReview, type GraphReview } from "../src/lib/graph-client";
import { canRunLiveGraph, reviewGraphForEvaluation } from "../src/lib/graph-review";
import { FakeGraphClient, fakePins } from "../tests/support/fake-graph-client";
import { score, summarize } from "../src/lib/review-metrics";
import { reconcileLocalComposedCharge, reconcileLocalGraphCharge } from "../src/lib/serv-budget";
import { persistenceReviewInput, persistenceVariations } from "../src/lib/persistence-challenge";
import type { Fixture } from "../src/lib/fixtures";
import { DATASET_VERSION, evaluationCases } from "./serv-cases";

export type LiveGraphEvaluationRow = ReturnType<typeof score> & {
  source: GraphReview["source"]["mode"]; observedLatencyMs: number; cacheHit: boolean;
  providerChargeUsd: number | null; graph: GraphReview["source"]["graph"];
  providerConsole?: { url: string; durationMs: number; agentVisits: number; decisionVisits: number; scriptVisits: number };
};

const persistenceCases = ([
  { id: "persistence-omission", variation: persistenceVariations[0], finding: "OMITTED_FROM_HANDOVER" },
  { id: "persistence-missing-record", variation: persistenceVariations[3], finding: "UNVERIFIED_CLOSURE" },
] as const).map<Fixture>(({ id, variation, finding }) => {
  const { input, observations: events } = persistenceReviewInput(variation);
  return {
    id, version: DATASET_VERSION, title: variation.title, summary: "Synthetic PSV-416 challenge variant.",
    input, events, expected: {
      verdict: "HOLD",
      obligations: [{ equipmentId: "PSV-416", type: "RELIEF_BARRIER", permitId: null, state: "OPEN" }],
      findingCodes: [finding],
      omittedShiftIds: id === "persistence-omission" ? ["s2"] : [],
    },
  };
});

async function evaluateLive(args: string[]) {
  const { values } = parseArgs({ args, options: {
    live: { type: "boolean" }, all: { type: "boolean" }, case: { type: "string" }, batch: { type: "string" },
  } });
  const batch = values.batch;
  if (!batch || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,60}$/.test(batch) || (values.all && values.case)) {
    throw new Error("Use the approved live command with --batch ID and optionally --case SCENARIO or --all.");
  }
  if (!canRunLiveGraph() || process.env.VERCEL === "1") throw new Error("Local metered Graph Sharding is not configured.");
  const cases = values.all ? evaluationCases :
    [...evaluationCases, ...persistenceCases].filter(fixture => fixture.id === (values.case ?? "relief-reinstatement"));
  if (!cases.length) throw new Error("Select a scenario from the versioned evaluation suite.");
  const output = resolve(".carrylock", "graph-eval-" + batch + ".json");
  await mkdir(resolve(".carrylock"), { recursive: true });
  const report = {
    mode: "openserv_responses_evaluation", dataset: DATASET_VERSION, batch,
    sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    startedAt: new Date().toISOString(), planned: cases.map(fixture => fixture.id),
  };
  const rows: LiveGraphEvaluationRow[] = [];
  const serialized = () => JSON.stringify({ ...report, metrics: summarize(rows), cases: rows }, null, 2) + "\n";
  await writeFile(output, serialized(), { flag: "wx" });
  for (const fixture of cases) {
    const started = performance.now();
    const result = await reviewGraphForEvaluation(fixture.input, batch);
    const { graph } = result.source;
    const measured = score(fixture, result.events, graph.issues, graph.status === "completed");
    rows.push({
      ...measured, source: result.source.mode, observedLatencyMs: Math.round(performance.now() - started),
      cacheHit: graph.cacheHit, providerChargeUsd: null, graph,
    });
    await writeFile(output, serialized());
    if (result.source.mode !== "graph" || graph.accounting === "unconfirmed" || measured.unsafeFalseClear) {
      process.exitCode = 1;
      break;
    }
  }
  console.log(serialized());
  console.log("Saved " + output);
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--reconcile-composed-charge") {
    if (args.length !== 4 || !/^\d+$/.test(args[3])) {
      throw new Error("Supply both completed provider run IDs and their verified combined charge upper bound in USD micros.");
    }
    console.log(JSON.stringify(await reconcileLocalComposedCharge(null, args.slice(1, 3), Number(args[3]))));
    return;
  }
  if (args[0] === "--reconcile-charge") {
    if (args.length !== 3 || !/^\d+$/.test(args[2])) {
      throw new Error("Supply the completed run ID and its verified OpenServ Usage charge upper bound in USD micros.");
    }
    const result = await reconcileLocalGraphCharge(args[1], Number(args[2]), process.env.SERV_API_KEY ?? "");
    console.log(JSON.stringify(result));
    return;
  }
  if (args.includes("--live")) return evaluateLive(args);
  const repetitions = args.length === 0 ? 1 : args.length === 2 && args[0] === "--repeat" ? Number(args[1]) : NaN;
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 10) {
    throw new Error("Use npm run eval:graph -- --repeat 1 through 10. This command runs offline test doubles.");
  }
  const rows = [];
  let completeTraces = 0;
  for (const fixture of evaluationCases) {
    const client = new FakeGraphClient({ events: fixture.events });
    for (let repeat = 1; repeat <= repetitions; repeat++) {
      const { input } = fixture;
      const result = await runGraphReview(client, graphRequest(input, fakePins));
      if (result.source.mode !== "graph_test_double") throw new Error("The graph test double is unavailable.");
      const { graph } = result.source;
      if (graph.traceIntegrity === "verified") completeTraces++;
      rows.push({
        ...score(fixture, result.events, graph.issues, graph.status === "completed"),
        repeat, traceIntegrity: graph.traceIntegrity,
      });
    }
  }
  const metrics = summarize(rows);
  console.log(JSON.stringify({
    mode: "graph_test_double",
    dataset: DATASET_VERSION,
    repetitions,
    evidence: "Curated synthetic annotations replayed in process. No OpenServ inference, latency, or cost measurements.",
    metrics: { ...metrics, completeTraces },
    cases: rows,
  }, null, 2));
  if (metrics.unsafeFalseClears || metrics.fullStrictMatches !== rows.length || completeTraces !== rows.length) process.exitCode = 1;
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
