import { hashForGraph } from "../../src/lib/canonical-json";
import { reconcile } from "../../src/lib/engine";
import type { GraphClient, GraphNode, GraphReply, GraphRunRequest } from "../../src/lib/graph-client";
import { guardGraphAdvisory, needsTriage, prepareGraphEvidence } from "../../src/lib/graph-steps";
import type { Event, ReviewInput } from "../../src/lib/types";
import { inputSchema } from "../../src/lib/validation";

export const fakePins = {
  evidence: { id: "test-evidence", version: "test-v1" },
  advisory: { id: "test-advisory", version: "test-v1" },
};

export function modelOutput(input: ReviewInput, events: unknown[]) {
  return JSON.stringify({
    events,
    coverage: input.shifts.map(({ id }) => ({ shiftId: id, status: "COMPLETE", issue: null })),
  });
}

export class FakeGraphClient implements GraphClient {
  readonly kind = "test_double" as const;
  requests: GraphRunRequest[] = [];

  constructor(private readonly options: {
    events?: Event[];
    content?: string;
    triage?: unknown;
    alter?: (reply: GraphReply) => GraphReply;
    wait?: (signal: AbortSignal) => Promise<void>;
  } = {}) {}

  async run(request: GraphRunRequest, signal: AbortSignal): Promise<GraphReply> {
    this.requests.push(request);
    await this.options.wait?.(signal);
    signal.throwIfAborted();
    if (!request.pins.advisory) throw new Error("The two-graph test double requires an advisory graph pin.");
    const pins = { evidence: request.pins.evidence, advisory: request.pins.advisory };
    const input = inputSchema.parse(request.input);
    const content = this.options.content ?? modelOutput(input, this.options.events ?? []);
    const evidence = prepareGraphEvidence(input, content);
    const baseline = reconcile(input, evidence.events, { issues: evidence.issues });
    const ambiguous = needsTriage(baseline);
    const triage = "triage" in this.options ? this.options.triage : ambiguous ? { label: "human_review", confidence: 0.95 } : null;
    const guarded = guardGraphAdvisory(input, evidence.events, evidence.issues, [], triage);

    async function node(role: GraphNode["role"], type: GraphNode["type"], from: unknown, to: unknown): Promise<GraphNode> {
      return {
        id: "test-" + role, role, type, status: "completed", inputHash: await hashForGraph(from), outputHash: await hashForGraph(to),
        latencyMs: null, model: null, usage: null, costUsd: null, cacheHit: null,
      };
    }

    const validated = { input };
    const extracted = { input, content };
    const decoded = { input, evidence };
    const reconciliation = { input, evidence, baseline };
    const branch = { ...reconciliation, ambiguous };
    const decision = { ...branch, triage };
    const evidenceNodes = await Promise.all([
      node("validate", "script", request.input, validated),
      node("extract", "agent", validated, extracted),
      node("decode", "script", extracted, decoded),
    ]);
    const advisoryNodes = await Promise.all([
      node("reconcile", "script", decoded, reconciliation),
      node("ambiguity", "script", reconciliation, branch),
      ...(ambiguous ? [node("triage", "decision", branch, decision)] : []),
      node("guard", "script", ambiguous ? decision : branch, guarded),
    ]);
    const reply: GraphReply = {
      status: "completed",
      extraction: { content, complete: true },
      triage,
      executions: (["evidence", "advisory"] as const).map((stage, index) => ({
        stage, name: null, graphId: pins[stage].id, version: pins[stage].version,
        executionId: "test-execution-" + stage + "-" + this.requests.length, requestId: null,
        nodes: index === 0 ? evidenceNodes : advisoryNodes,
      })),
    };
    return this.options.alter ? this.options.alter(reply) : reply;
  }
}
