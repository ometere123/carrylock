import { graphRequest, runGraphReview } from "../src/lib/graph-client";
import { FakeGraphClient, fakePins } from "../tests/support/fake-graph-client";
import { score, summarize } from "./evaluate-serv";
import { DATASET_VERSION, evaluationCases } from "./serv-cases";

async function main() {
  const args = process.argv.slice(2);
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
