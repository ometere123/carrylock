import { reconcile } from "./engine";
import { graphRequest, graphUnavailable, runGraphReview, type GraphClient, type GraphPins, type GraphReview } from "./graph-client";
import { hashInput } from "./receipt";
import { budgetClient, canEnforceLiveBudget, reserveGraphCall, reservedDemoAuthorized, settleGraphCall } from "./serv-budget";
import type { ReviewInput } from "./types";

type GraphConfiguration = {
  client: GraphClient & { kind: "openserv" };
  pins: GraphPins;
  apiKey: string;
  // Set from a verified bound including all billable features and the longest allowed path.
  reservationMicros: (request: ReturnType<typeof graphRequest>) => number;
};

function verifiedGraphConfiguration(): GraphConfiguration | null {
  // Wire the confirmed provider adapter and pricing here when the beta contract is available.
  return null;
}

function liveConfiguration() {
  if (process.env.CI || process.env.VERCEL_ENV === "production" ||
      process.env.SERV_GRAPH_LIVE_ENABLED !== "1" || !canEnforceLiveBudget()) return null;
  return verifiedGraphConfiguration();
}

export function canRunLiveGraph(): boolean {
  return liveConfiguration() !== null;
}

export async function reviewGraphForWeb(input: ReviewInput, request: Request): Promise<GraphReview> {
  const config = liveConfiguration();
  if (!config) return graphUnavailable(input, "Live Graph Sharding is unavailable on this deployment.");
  return reviewMeteredGraph(input, request, config);
}

export async function reviewMeteredGraph(
  input: ReviewInput,
  request: Request,
  config: GraphConfiguration,
  evaluationRunId?: string,
): Promise<GraphReview> {
  if (process.env.CI || process.env.VERCEL_ENV === "production" || process.env.SERV_GRAPH_LIVE_ENABLED !== "1" ||
      config.client.kind !== "openserv" || !config.apiKey.trim() || !canEnforceLiveBudget()) {
    return graphUnavailable(input, "Live Graph Sharding is disabled or its budget cannot be enforced.");
  }
  if (request.signal.aborted) return graphUnavailable(input, "The graph review was cancelled before execution started.");
  const execution = graphRequest(input, config.pins);
  const hash = hashInput([
    "carrylock.graph.review.v1", execution.pins, execution.promptHash, execution.extractionRequest.response_format,
    input, evaluationRunId ?? null,
  ]);
  const budget = await reserveGraphCall(
    hash, budgetClient(request), reservedDemoAuthorized(request), config.reservationMicros(execution), config.apiKey,
  );
  if (budget.kind === "blocked") return graphUnavailable(input, budget.reason);
  if (budget.kind === "cached") {
    const { result } = budget;
    return {
      ...result,
      source: { ...result.source, graph: { ...result.source.graph, attempted: false, cacheHit: true } },
    };
  }

  const result = await runGraphReview(config.client, execution, request.signal);
  const graph = result.source.graph;
  const nodes = graph.traceComplete ? graph.executions.flatMap(run => run.nodes).filter(node => node.status !== "skipped") : null;
  const callUnits = !graph.attempted ? 0 : nodes?.filter(node => node.type !== "script").length ?? null;
  const costMicros = !graph.attempted ? 0 : nodes && nodes.every(node => node.costUsd !== null)
    ? Math.ceil(nodes.reduce((sum, node) => sum + (node.costUsd ?? 0), 0) * 1_000_000)
    : null;
  graph.accounting = callUnits === null || costMicros === null ? "unconfirmed" : "settled";
  try {
    await settleGraphCall(hash, budget.reservation, result, config.apiKey, { callUnits, costMicros });
  } catch {
    graph.accounting = "unconfirmed";
  }
  if (graph.accounting === "unconfirmed") {
    graph.issues.push("Graph billing could not be confirmed. Any unresolved reservation remains counted.");
    if (graph.status === "completed") graph.status = "partial";
    result.review = reconcile(input, result.events, { issues: graph.issues });
    graph.guard.finalVerdict = result.review.verdict;
  }
  return result;
}
