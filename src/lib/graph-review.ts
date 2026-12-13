import { reconcile } from "./engine";
import { graphRequest, graphUnavailable, runGraphReview, type GraphClient, type GraphPins, type GraphReview } from "./graph-client";
import { OpenServGraphClient, savedGraphId } from "./openserv-graphs";
import { hashInput } from "./receipt";
import { budgetClient, canEnforceLiveBudget, reserveGraphCall, reservedDemoAuthorized, settleGraphCall } from "./serv-budget";
import type { ReviewInput } from "./types";

type GraphConfiguration = {
  client: GraphClient & { kind: "openserv" };
  pins: GraphPins;
  apiKey: string;
  // Set from a verified bound including all billable features and the longest allowed path.
  reservationMicros: (request: ReturnType<typeof graphRequest>) => number;
  maxModelCalls?: number;
  timeoutMs?: number;
};

function verifiedGraphConfiguration(localEvaluation: boolean): GraphConfiguration | null {
  if (process.env.SERV_BUDGET_ACCOUNT?.trim() !== "expansion") return null;
  const apiKey = process.env.SERV_API_KEY?.trim();
  const evidenceId = process.env.SERV_GRAPH_EVIDENCE_ID?.trim() ?? "";
  const evidenceRevision = process.env.SERV_GRAPH_EVIDENCE_REVISION?.trim() ?? "";
  const advisoryId = process.env.SERV_GRAPH_ADVISORY_ID?.trim() ?? "";
  const advisoryRevision = process.env.SERV_GRAPH_ADVISORY_REVISION?.trim() ?? "";
  const advisoryInput = process.env.SERV_GRAPH_ADVISORY_INPUT?.trim() || "signals";
  const maxModelCalls = Number(process.env.SERV_GRAPH_MAX_MODEL_CALLS);
  const reservationMicros = Number(process.env.SERV_GRAPH_MAX_REVIEW_MICRO_USD);
  const minimumCallBound = advisoryId ? 6 : 3; // One model node plus up to two platform calls per graph.
  const validRevision = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/;
  if (!apiKey || !savedGraphId.test(evidenceId) || !validRevision.test(evidenceRevision) ||
      evidenceId === advisoryId || ((advisoryId || advisoryRevision) &&
        (!savedGraphId.test(advisoryId) || !validRevision.test(advisoryRevision))) ||
      (advisoryInput !== "signals" && (!advisoryId || (advisoryInput !== "native-v1" && advisoryInput !== "continuity-v1"))) ||
      !Number.isSafeInteger(maxModelCalls) || maxModelCalls < minimumCallBound ||
      !Number.isSafeInteger(reservationMicros) || reservationMicros <= 0 ||
      reservationMicros / 1_000_000 > Number(process.env.SERV_EXPANSION_MAX_SPEND_USD)) return null;
  const pins: GraphPins = { evidence: { id: evidenceId, version: evidenceRevision } };
  if (advisoryId) pins.advisory = {
    id: advisoryId, version: advisoryRevision, ...(advisoryInput !== "signals" ? { input: advisoryInput } : {}),
  };
  const client = localEvaluation
    ? new OpenServGraphClient(apiKey, globalThis.fetch, 105_000)
    : new OpenServGraphClient(apiKey);
  return {
    apiKey, pins, client, maxModelCalls, reservationMicros: () => reservationMicros,
    timeoutMs: localEvaluation ? 120_000 : undefined,
  };
}

function liveConfiguration(localEvaluation = false) {
  if (!liveGraphRuntimeAllowed()) return null;
  return verifiedGraphConfiguration(localEvaluation);
}

function liveGraphRuntimeAllowed() {
  const productionAllowed = process.env.VERCEL_ENV !== "production" ||
    (process.env.VERCEL === "1" && process.env.SERV_GRAPH_PUBLIC_DEMO_ENABLED === "1");
  return !process.env.CI && productionAllowed &&
    process.env.SERV_GRAPH_LIVE_ENABLED === "1" && canEnforceLiveBudget();
}

export function canRunLiveGraph(): boolean {
  return liveConfiguration() !== null;
}

export function canRunCustomLiveGraph(): boolean {
  return process.env.VERCEL_ENV !== "production" && canRunLiveGraph();
}

export async function reviewGraphForWeb(input: ReviewInput, request: Request, syntheticPreset: boolean): Promise<GraphReview> {
  if (!syntheticPreset && process.env.VERCEL_ENV === "production") {
    return graphUnavailable(input, "The public Graph Sharding demo accepts the bundled synthetic scenarios.");
  }
  const config = liveConfiguration();
  if (!config) return graphUnavailable(input, "Live Graph Sharding is unavailable on this deployment.");
  return reviewMeteredGraph(input, request, config);
}

export async function reviewGraphForEvaluation(input: ReviewInput, batch: string): Promise<GraphReview> {
  const config = liveConfiguration(true);
  if (!config || process.env.VERCEL === "1") throw new Error("Local metered Graph Sharding is not configured.");
  return reviewMeteredGraph(input, new Request("http://localhost/api/review"), config, batch);
}

export async function reviewMeteredGraph(
  input: ReviewInput,
  request: Request,
  config: GraphConfiguration,
  evaluationRunId?: string,
): Promise<GraphReview> {
  if (!liveGraphRuntimeAllowed() || config.client.kind !== "openserv" || !config.apiKey.trim()) {
    return graphUnavailable(input, "Live Graph Sharding is disabled or its budget cannot be enforced.");
  }
  if (request.signal.aborted) return graphUnavailable(input, "The graph review was cancelled before execution started.");
  const execution = graphRequest(input, config.pins);
  const hash = hashInput([
    "carrylock.graph.review.v3", execution.pins, execution.promptHash, execution.extractionRequest.response_format,
    input, evaluationRunId ?? null,
  ]);
  const budget = await reserveGraphCall(
    hash, budgetClient(request), reservedDemoAuthorized(request), config.reservationMicros(execution), config.apiKey,
    config.maxModelCalls,
  );
  if (budget.kind === "blocked") return graphUnavailable(input, budget.reason);
  if (budget.kind === "cached") {
    const { result } = budget;
    return {
      ...result,
      source: { ...result.source, graph: { ...result.source.graph, attempted: false, cacheHit: true } },
    };
  }

  const result = await runGraphReview(config.client, execution, request.signal, config.timeoutMs);
  const graph = result.source.graph;
  const nodes = graph.traceComplete ? graph.executions.flatMap(run => run.nodes).filter(node => node.status !== "skipped") : null;
  const callUnits = !graph.attempted ? 0 : nodes?.filter(node => node.type !== "script").length ?? null;
  const costMicros = !graph.attempted ? 0 : nodes && nodes.every(node => node.costUsd !== null)
    ? Math.ceil(nodes.reduce((sum, node) => sum + (node.costUsd ?? 0), 0) * 1_000_000)
    : null;
  const bounded = graph.responsesComplete === true && graph.executions.every(run => run.response?.completed) &&
    // Completed Responses responses do not report model-call counts or charged dollars.
    // Book the entire approved bound and keep the actual provider figures unknown.
    costMicros === null && callUnits === null && config.maxModelCalls !== undefined;
  graph.accounting = bounded ? "bounded" : callUnits === null || costMicros === null ? "unconfirmed" : "settled";
  if (config.maxModelCalls !== undefined) graph.budgetUpperBoundUsd = budget.reservation.reservedMicros / 1_000_000;
  try {
    await settleGraphCall(hash, budget.reservation, result, config.apiKey, { callUnits, costMicros, bounded });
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
