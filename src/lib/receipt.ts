import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical-json";
import type { GraphSource } from "./graph-client";
import type { Event, Review, ReviewInput } from "./types";

export type ServStatus =
  | "not_configured"
  | "disabled"
  | "rate_limited"
  | "completed"
  | "partial"
  | "timeout"
  | "unavailable"
  | "http_error"
  | "invalid_response";

export interface ServUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  reportedCostUsd: number | null;
}

export interface ServAudit {
  status: ServStatus;
  requestedModel: string;
  returnedModel: string | null;
  requestId: string | null;
  completionId: string | null;
  attempted: boolean;
  cacheHit?: boolean;
  accounting?: "settled" | "unconfirmed";
  originalLatencyMs?: number | null;
  latencyMs: number | null;
  httpStatus: number | null;
  finishReason: string | null;
  usage: ServUsage | null;
  promptVersion: string;
  schemaVersion: string;
}

export type ExtractionSource =
  | { mode: "synthetic_fixture"; fixtureId: string; fixtureVersion: string }
  | { mode: "serv"; serv: ServAudit }
  | GraphSource;

export function hashInput(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}

export function createReceipt(input: ReviewInput, review: Review, extraction: ExtractionSource, candidates: Event[]) {
  if (extraction.mode === "graph" && !extraction.graph.executions.some(run => run.executionId.trim())) {
    throw new Error("Graph provenance requires an execution ID.");
  }
  if (extraction.mode === "graph_test_double" && (process.env.NODE_ENV === "production" || process.env.VERCEL === "1")) {
    throw new Error("Graph test doubles are restricted to offline development and tests.");
  }
  return {
    schemaVersion: "carrylock.review-receipt.v1",
    timestamp: new Date().toISOString(),
    inputHashes: {
      algorithm: "SHA-256",
      encoding: "UTF-8 canonical JSON; object keys sorted; array order preserved",
      dataset: hashInput(input),
      shifts: input.shifts.map(({ id, label, notes }) => ({
        id,
        hash: hashInput({ id, label, notes }),
        notesHash: hashInput(notes),
      })),
      equipment: hashInput(input.equipment),
      register: hashInput(input.register),
      action: hashInput(input.action),
    },
    action: input.action,
    extraction,
    extractedEvents: review.events,
    extractedCandidateCount: "graph" in extraction ? extraction.graph.evidence?.candidateCount ?? candidates.length : candidates.length,
    obligations: review.obligations,
    timeline: review.timeline,
    findings: review.findings,
    rulesTriggered: review.rulesTriggered,
    actionReview: review.actionReview,
    verdict: review.verdict,
    unknownOrMissingEvidence: review.missingEvidence,
    advisory: "Prototype review only. Qualified site personnel retain responsibility for any operating decision.",
  };
}

export type ReviewReceipt = ReturnType<typeof createReceipt>;
export type ReviewResponse = { input: ReviewInput; review: Review; receipt: ReviewReceipt };
