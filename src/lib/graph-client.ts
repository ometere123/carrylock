import { z } from "zod";
import { reconcile } from "./engine";
import { buildExtractionRequest, REVISED_PROMPT_VERSION, SCHEMA_VERSION } from "./extraction";
import { guardGraphAdvisory, MAX_EXTRACTION_LENGTH, needsTriage, prepareGraphEvidence, uncoveredRestrictionIssues, type AdvisoryGuard } from "./graph-steps";
import { hashInput } from "./receipt";
import type { Event, Review, ReviewInput } from "./types";

const identity = z.string().trim().min(1).max(240);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const usageSchema = z.strictObject({
  inputTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  totalTokens: z.number().int().nonnegative().nullable(),
});
const nodeTypes = {
  validate: "script", extract: "agent", decode: "script", reconcile: "script",
  ambiguity: "script", triage: "decision", guard: "script",
} as const;
const nodeRole = z.enum(Object.keys(nodeTypes) as [keyof typeof nodeTypes, ...(keyof typeof nodeTypes)[]]);
const nodeSchema = z.strictObject({
  role: nodeRole.nullable(), id: identity, type: z.enum(["script", "agent", "decision"]).nullable(),
  status: z.enum(["completed", "failed", "skipped", "unknown"]),
  inputHash: digest.nullable(), outputHash: digest.nullable(),
  latencyMs: z.number().nonnegative().nullable(), model: identity.nullable(),
  usage: usageSchema.nullable(),
  costUsd: z.number().min(0).max(1_000_000).nullable(), cacheHit: z.boolean().nullable(),
});

const executionSchema = z.strictObject({
  stage: z.enum(["evidence", "advisory"]),
  name: identity.nullable(), graphId: identity.nullable(), version: identity.nullable(),
  executionId: identity, requestId: identity.nullable(), nodes: z.array(z.unknown()).max(32),
  response: z.strictObject({
    id: identity.nullable(), model: identity.nullable(), configuredRevision: identity,
    httpStatus: z.number().int().min(100).max(599), elapsedMs: z.number().nonnegative(),
    usage: usageSchema.nullable(), completed: z.boolean(),
  }).optional(),
});

export type GraphNode = z.infer<typeof nodeSchema>;
export type GraphExecution = Omit<z.infer<typeof executionSchema>, "nodes"> & { nodes: GraphNode[] };
type GraphPin = { id: string; version: string };
export type GraphPins = { evidence: GraphPin; advisory?: GraphPin & { input?: "native-v1" | "continuity-v1" } };
type NodeRole = z.infer<typeof nodeRole>;

type ExtractionRequest = ReturnType<typeof buildExtractionRequest>;
export type GraphRunRequest = {
  input: ReviewInput;
  pins: GraphPins;
  extractionRequest: ExtractionRequest;
  promptHash: string;
};

// This is a CarryLock adapter contract. The transport maps documented provider fields into it.
export type GraphReply = {
  status: "completed" | "partial";
  executions: GraphExecution[];
  extraction: { content: string; complete: boolean } | null;
  triage: unknown;
  transport?: "openserv_responses";
  issues?: string[];
};

export interface GraphClient {
  readonly kind: "openserv" | "test_double";
  run(request: GraphRunRequest, signal: AbortSignal): Promise<GraphReply>;
}

type Provenance = { promptVersion: string; schemaVersion: string; promptHash: string; schemaHash: string };
type GraphEvidence = {
  candidateCount: number | null;
  rejectedCandidateIndices: number[];
  rejectedGroundingIndices: number[];
  coverage: { shiftId: string; status: "COMPLETE" | "PARTIAL" }[];
};

export type GraphAudit = Provenance & {
  status: "completed" | "partial" | "unavailable";
  attempted: boolean;
  cacheHit: boolean;
  accounting: "settled" | "bounded" | "unconfirmed" | null;
  budgetUpperBoundUsd?: number;
  responsesComplete?: boolean;
  executions: GraphExecution[];
  evidence: GraphEvidence | null;
  guard: AdvisoryGuard;
  traceComplete: boolean;
  traceIntegrity: "verified" | "incomplete" | "mismatch";
  issues: string[];
};
export type GraphSource = { mode: "graph" | "graph_unavailable" | "graph_test_double"; graph: GraphAudit };
export type GraphReview = { review: Review; events: Event[]; source: GraphSource };

export function graphRequest(input: ReviewInput, pins: GraphPins): GraphRunRequest {
  const extractionRequest = buildExtractionRequest(input);
  return { input, pins, extractionRequest, promptHash: hashInput(extractionRequest.messages[0].content) };
}

function provenance(extractionRequest: ExtractionRequest): Provenance {
  return {
    promptVersion: REVISED_PROMPT_VERSION, schemaVersion: SCHEMA_VERSION,
    promptHash: hashInput(extractionRequest.messages[0].content),
    schemaHash: hashInput(extractionRequest.response_format),
  };
}

export function graphUnavailable(input: ReviewInput, issue: string, kind?: GraphClient["kind"]): GraphReview {
  const review = reconcile(input, [], { issues: [issue] });
  return {
    review, events: [], source: {
      mode: kind === "test_double" ? "graph_test_double" : "graph_unavailable",
      graph: {
        ...provenance(buildExtractionRequest(input)), status: "unavailable", attempted: false, cacheHit: false,
        accounting: null, executions: [], evidence: null, traceIntegrity: "incomplete", traceComplete: false, issues: [issue],
        guard: { engineVerdict: review.verdict, finalVerdict: review.verdict, triage: null, triageStatus: "not_run", notWeakened: true },
      },
    },
  };
}

const expectedRoles = {
  evidence: ["validate", "extract", "decode"],
  advisory: ["reconcile", "ambiguity", "guard"],
} as const;
const directEdges = [
  ["validate", "extract"], ["extract", "decode"], ["decode", "reconcile"], ["reconcile", "ambiguity"],
] as const;

function inspectTrace(
  executions: GraphExecution[], pins: GraphPins, triageNeeded: boolean, input: ReviewInput,
) {
  const issues: string[] = [];
  const nodes = new Map<NodeRole, GraphNode>();
  const stages = new Set<GraphExecution["stage"]>();
  const executionIds = new Set<string>();
  for (const run of executions) {
    const pin = pins[run.stage];
    if (stages.has(run.stage) || executionIds.has(run.executionId) ||
        !pin || run.graphId !== pin.id || run.version !== pin.version) {
      issues.push("Graph execution identity or version did not match its pinned stage.");
    }
    stages.add(run.stage);
    executionIds.add(run.executionId);
    const allowed = new Set<NodeRole>(expectedRoles[run.stage]);
    if (run.stage === "advisory") allowed.add("triage");
    const ids = new Set<string>();
    for (const node of run.nodes) {
      if (!node.role || !allowed.has(node.role) || nodes.has(node.role) || ids.has(node.id) || nodeTypes[node.role] !== node.type) {
        issues.push("The graph trace included an unexpected or duplicate node.");
      }
      ids.add(node.id);
      if (node.role) nodes.set(node.role, node);
      if (node.status !== "completed" && !(node.role === "triage" && !triageNeeded && node.status === "skipped")) {
        issues.push("A graph node did not complete.");
      }
    }
  }
  const required: NodeRole[] = [...expectedRoles.evidence, ...expectedRoles.advisory];
  if (triageNeeded) required.push("triage");
  if (stages.size !== 2 || required.some(role => !nodes.has(role))) {
    issues.push("The graph trace was missing a required execution or node.");
  }
  if (!triageNeeded && nodes.has("triage") && nodes.get("triage")?.status !== "skipped") {
    issues.push("The graph ran an unrequested Decision node.");
  }
  const rootHash = nodes.get("validate")?.inputHash;
  let completeHashes = Boolean(rootHash);
  let mismatch = Boolean(rootHash && rootHash !== hashInput(input));
  const branchEdges = triageNeeded ? [["ambiguity", "triage"], ["triage", "guard"]] as const : [["ambiguity", "guard"]] as const;
  const edges = [...directEdges, ...branchEdges];
  for (const [from, to] of edges) {
    const output = nodes.get(from)?.outputHash;
    const input = nodes.get(to)?.inputHash;
    if (!output || !input) completeHashes = false;
    else if (output !== input) mismatch = true;
  }
  const complete = issues.length === 0;
  if (mismatch) issues.push("The graph trace hashes did not match the review input or its wired steps.");
  return {
    issues: [...new Set(issues)],
    complete,
    integrity: mismatch ? "mismatch" as const : completeHashes && !issues.length ? "verified" as const : "incomplete" as const,
  };
}

function inspectResponsesTrace(executions: GraphExecution[], pins: GraphPins, triageNeeded: boolean) {
  const expected = pins.advisory && (triageNeeded || pins.advisory.input === "continuity-v1")
    ? ["evidence", "advisory"] : ["evidence"];
  const matching = expected.length === executions.length &&
    new Set(executions.map(run => run.executionId)).size === executions.length &&
    executions.every((run, index) => {
      const pin = pins[run.stage];
      return run.stage === expected[index] && pin && run.graphId === pin.id &&
        run.response?.configuredRevision === pin.version && run.nodes.length === 0;
    });
  return {
    issues: matching ? [] : ["The saved graph response did not match the configured execution path."],
    complete: false,
    integrity: "incomplete" as const,
  };
}

export async function runGraphReview(
  client: GraphClient, request: GraphRunRequest, requestSignal?: AbortSignal, timeoutMs = 35_000,
): Promise<GraphReview> {
  const unavailable = (issue: string, attempted = false) => {
    const result = graphUnavailable(request.input, issue, client.kind);
    result.source.graph.attempted = attempted;
    return result;
  };
  if (client.kind === "test_double" && (process.env.NODE_ENV === "production" || process.env.VERCEL === "1")) {
    return graphUnavailable(request.input, "Graph test doubles are restricted to offline development and tests.");
  }

  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  if (signal.aborted) return unavailable("The graph review was cancelled before execution started.");
  let reply: GraphReply;
  let abort: (() => void) | undefined;
  try {
    const cancelled = new Promise<never>((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    reply = await Promise.race([client.run(request, signal), cancelled]);
  } catch {
    return unavailable(timeout.aborted ? "Graph execution timed out." :
      signal.aborted ? "Graph execution was cancelled." : "Graph execution was unavailable.", true);
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }

  const responses = client.kind === "openserv" && reply?.transport === "openserv_responses";
  const executionIssues: string[] = responses ? [...(reply.issues ?? [])] : [];
  const executions: GraphExecution[] = [];
  const runs = Array.isArray(reply?.executions) ? reply.executions : [];
  if (runs.length > 2) executionIssues.push("The graph returned more executions than requested.");
  for (const run of runs.slice(0, 2)) {
    const parsed = executionSchema.safeParse(run);
    if (!parsed.success) {
      executionIssues.push("The graph returned invalid execution metadata.");
      continue;
    }
    const nodes: GraphNode[] = [];
    for (const node of parsed.data.nodes) {
      const metadata = nodeSchema.safeParse(node);
      if (metadata.success) nodes.push(metadata.data);
      else executionIssues.push("The graph returned invalid node metadata.");
    }
    executions.push({ ...parsed.data, nodes });
  }
  if (reply?.status !== "completed") executionIssues.push("The graph reported incomplete execution.");
  if (!executions.length) executionIssues.push("No attributable graph execution was returned.");

  const extraction = reply?.extraction;
  const executionMetadataComplete = executionIssues.length === 0;
  const hasContent = typeof extraction?.content === "string" && extraction.content.length <= MAX_EXTRACTION_LENGTH;
  if (!hasContent || extraction?.complete !== true) executionIssues.push("Graph extraction was missing, oversized, or truncated.");
  const evidence = hasContent && extraction?.complete === true ? prepareGraphEvidence(request.input, extraction.content) : null;
  const events = evidence?.events ?? [];
  const extractionIssues = [
    ...(evidence?.issues ?? []),
    ...(responses && evidence ? uncoveredRestrictionIssues(request.input, events) : []),
  ];
  const baseline = reconcile(request.input, events, { issues: extractionIssues });
  const trace = responses ? inspectResponsesTrace(executions, request.pins, Boolean(evidence) && needsTriage(baseline))
    : inspectTrace(executions, request.pins, needsTriage(baseline), request.input);
  const { review, guard, issues } = guardGraphAdvisory(
    request.input, events, extractionIssues, [...executionIssues, ...trace.issues], reply?.triage,
    !responses || Boolean(request.pins.advisory && request.pins.advisory.input !== "continuity-v1"),
  );
  const rejectedEvidence = review.findings.some(({ code }) => code === "EVIDENCE_REJECTED");
  const status = !executions.length ? "unavailable" : issues.length || extractionIssues.length || rejectedEvidence ? "partial" : "completed";

  return {
    review, events, source: {
      mode: client.kind === "test_double" ? "graph_test_double" : executions.length ? "graph" : "graph_unavailable",
      graph: {
        ...provenance(request.extractionRequest), status, attempted: true, cacheHit: false, accounting: null,
        executions, guard, issues: [...extractionIssues, ...issues], traceIntegrity: trace.integrity,
        traceComplete: executionMetadataComplete && trace.complete,
        ...(responses ? {
          responsesComplete: evidence !== null && trace.issues.length === 0 &&
            executions.length > 0 && executions.every(run => run.response?.completed === true),
        } : {}),
        evidence: evidence && {
          candidateCount: evidence.candidateCount, rejectedCandidateIndices: evidence.rejectedCandidateIndices,
          rejectedGroundingIndices: evidence.rejectedGroundingIndices,
          coverage: evidence.coverage.map(({ shiftId, status }) => ({ shiftId, status })),
        },
      },
    },
  };
}
