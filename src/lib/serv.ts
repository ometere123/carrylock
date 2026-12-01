import {
  buildPassages, decodePassages, passageResponseFormat, PASSAGE_PROMPT_VERSION, PASSAGE_SCHEMA_VERSION, PASSAGE_SYSTEM,
} from "./serv-passages";
import type { Event, ReviewInput } from "./types";
import { hashInput, type ServAudit, type ServStatus, type ServUsage } from "./receipt";
import { budgetClient, reservedDemoAuthorized, reserveServCall, settleServCall } from "./serv-budget";
import {
  buildExtractionRequest, decodeExtraction, recoverCandidateQuotes, MAX_COMPLETION_TOKENS, PROMPT_VERSION,
  REVISED_PROMPT_VERSION, SCHEMA_VERSION, SERV_MODEL,
} from "./extraction";

export { PROMPT_VERSION, REVISED_PROMPT_VERSION, SCHEMA_VERSION, SERV_MODEL, recoverDelimitedQuote } from "./extraction";

export const SERV_URL = "https://inference-api.openserv.ai/v1/chat/completions";
const TIMEOUT_MS = 35_000;

type JsonObject = Record<string, unknown>;
export interface ServResult {
  events: Event[];
  issues: string[];
  audit: ServAudit;
}

function object(value: unknown): JsonObject | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

function nonemptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= 240 ? value : null;
}

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function auditDefaults(status: ServStatus): ServAudit {
  return {
    status,
    requestedModel: SERV_MODEL,
    returnedModel: null,
    requestId: null,
    completionId: null,
    attempted: false,
    cacheHit: false,
    originalLatencyMs: null,
    latencyMs: null,
    httpStatus: null,
    finishReason: null,
    usage: null,
    promptVersion: PROMPT_VERSION,
    schemaVersion: SCHEMA_VERSION,
  };
}

function failure(audit: ServAudit, message: string): ServResult {
  return { events: [], issues: [message], audit };
}

export function canRunLiveReview(): boolean {
  const featureFlag = process.env.SERV_LIVE_ENABLED;
  const production = process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
  return Boolean(process.env.SERV_API_KEY?.trim()) && (featureFlag === "1" || (!production && featureFlag !== "0"));
}

export function extractForWeb(input: ReviewInput, request: Request): Promise<ServResult> {
  const apiKey = process.env.SERV_API_KEY?.trim();
  if (!apiKey) {
    return Promise.resolve(failure(auditDefaults("not_configured"), "Live extraction is unavailable because the server has no SERV credential."));
  }
  if (!canRunLiveReview()) {
    return Promise.resolve(failure(auditDefaults("disabled"), "Live extraction is disabled on this deployment."));
  }
  return extractWithServ(input, apiKey, {
    client: budgetClient(request),
    pipeline: "v2.2",
    finalDemo: reservedDemoAuthorized(request),
    signal: request.signal,
  });
}

function parseUsage(value: unknown, envelope: JsonObject): ServUsage | null {
  const usage = object(value);
  const cost = numeric(usage?.cost_usd) ?? numeric(envelope.cost_usd);
  if (usage === null && cost === null) return null;
  return {
    inputTokens: numeric(usage?.prompt_tokens),
    outputTokens: numeric(usage?.completion_tokens),
    totalTokens: numeric(usage?.total_tokens),
    reportedCostUsd: cost,
  };
}

export function decodeServResult(input: ReviewInput, content: string, audit: ServAudit): ServResult {
  const { events, issues, status } = decodeExtraction(input, content);
  return { events, issues, audit: { ...audit, status } };
}

export type ServPipeline = "v2" | "v2.2" | "v3";

export async function extractWithServ(
  input: ReviewInput,
  apiKey: string,
  options: {
    client?: string; finalDemo?: boolean; signal?: AbortSignal;
    pipeline?: Exclude<ServPipeline, "v3">;
    evaluation?: { pipeline: ServPipeline; runId: string };
  } = {},
): Promise<ServResult> {
  if (!apiKey.trim()) {
    return failure(auditDefaults("not_configured"), "Live extraction requires a SERV credential.");
  }
  if (options.signal?.aborted) {
    return failure(auditDefaults("unavailable"), "The review was cancelled before SERV extraction started.");
  }
  const pipeline = options.evaluation?.pipeline ?? options.pipeline ?? "v2";
  const passages = pipeline === "v3" ? buildPassages(input) : null;
  if (passages && passages.length > 512) {
    return failure({ ...auditDefaults("partial"), promptVersion: PASSAGE_PROMPT_VERSION, schemaVersion: PASSAGE_SCHEMA_VERSION },
      "The candidate passage limit was exceeded. Extraction is incomplete.");
  }
  const revised = pipeline === "v2.2";
  const promptVersion = passages ? PASSAGE_PROMPT_VERSION : revised ? REVISED_PROMPT_VERSION : PROMPT_VERSION;
  const schemaVersion = passages ? PASSAGE_SCHEMA_VERSION : SCHEMA_VERSION;
  const body = JSON.stringify(buildExtractionRequest(input, revised ? "v2.2" : "v2", passages ? {
    system: PASSAGE_SYSTEM, payload: { passages, equipment: input.equipment }, format: passageResponseFormat,
  } : undefined));
  const hash = options.evaluation
    ? hashInput(["evaluation", options.evaluation.runId, body])
    : hashInput([SERV_MODEL, promptVersion, schemaVersion, input]);
  // Byte-per-token plus 4096 tokens of request framing is a conservative catalog estimate, not a billing guarantee.
  const reservedMicros = Buffer.byteLength(body, "utf8") + 4096 + 6 * MAX_COMPLETION_TOKENS;
  const reserved = await reserveServCall(hash, options.client ?? budgetClient(), Boolean(options.finalDemo), reservedMicros, SERV_MODEL, apiKey);
  if (reserved.kind === "blocked") {
    return failure({ ...auditDefaults(reserved.unavailable ? "unavailable" : "rate_limited"), promptVersion, schemaVersion }, reserved.reason);
  }
  if (reserved.kind === "cached") {
    const { result } = reserved;
    return {
      ...result,
      audit: {
        ...result.audit,
        attempted: false,
        cacheHit: true,
        originalLatencyMs: result.audit.latencyMs,
        latencyMs: null,
      },
    };
  }

  const result = await callProvider(input, body, apiKey, options.signal, passages, promptVersion);
  try {
    const accounted: ServResult = { ...result, audit: { ...result.audit, accounting: "settled" } };
    await settleServCall(hash, reserved.reservation, accounted, apiKey);
    return accounted;
  } catch {
    return {
      ...result,
      issues: [...result.issues, "The provider call was reserved, but its budget settlement could not be confirmed."],
      audit: { ...result.audit, accounting: "unconfirmed", status: result.audit.status === "completed" ? "partial" : result.audit.status },
    };
  }
}

async function callProvider(
  input: ReviewInput, body: string, apiKey: string, requestSignal?: AbortSignal,
  passages: ReturnType<typeof buildPassages> | null = null,
  promptVersion = PROMPT_VERSION,
): Promise<ServResult> {
  const started = performance.now();
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = requestSignal ? AbortSignal.any([timeout, requestSignal]) : timeout;
  const audit: ServAudit = {
    ...auditDefaults("unavailable"), attempted: true,
    promptVersion,
    schemaVersion: passages ? PASSAGE_SCHEMA_VERSION : SCHEMA_VERSION,
  };

  try {
    const response = await fetch(SERV_URL, {
      method: "POST",
      headers: { Authorization: "Bearer " + apiKey.trim(), "Content-Type": "application/json" },
      body,
      signal,
      cache: "no-store",
      redirect: "error",
    });
    audit.httpStatus = response.status;
    audit.requestId = nonemptyString(response.headers.get("x-request-id"));
    if (!response.ok) {
      audit.latencyMs = Math.round(performance.now() - started);
      await response.body?.cancel().catch(() => undefined);
      return failure(
        { ...audit, status: "http_error" },
        "SERV did not complete extraction (HTTP " + response.status + ").",
      );
    }

    let envelope: JsonObject | null;
    try {
      envelope = object(await response.json());
    } catch (error) {
      if (signal.aborted) throw error;
      envelope = null;
    }
    audit.latencyMs = Math.round(performance.now() - started);
    if (envelope === null) {
      return failure({ ...audit, status: "invalid_response" }, "SERV returned an unreadable completion response.");
    }

    audit.returnedModel = nonemptyString(envelope.model);
    audit.completionId = nonemptyString(envelope.id);
    audit.usage = parseUsage(envelope.usage, envelope);
    const choice = Array.isArray(envelope.choices) ? object(envelope.choices[0]) : null;
    const message = object(choice?.message);
    audit.finishReason = nonemptyString(choice?.finish_reason);
    if (
      (audit.requestId === null && audit.completionId === null) ||
      audit.returnedModel === null ||
      audit.finishReason !== "stop" ||
      message === null ||
      Boolean(message.refusal) ||
      typeof message.content !== "string" ||
      message.content.length > 250_000
    ) {
      return failure({ ...audit, status: "invalid_response" }, "SERV did not return a complete, attributable structured extraction.");
    }
    if (!passages) {
      const result = decodeServResult(input, message.content, audit);
      if (promptVersion === REVISED_PROMPT_VERSION) {
        result.events = recoverCandidateQuotes(input, result.events);
      }
      return result;
    }
    const decoded = decodePassages(input, passages, message.content);
    if (!decoded) return failure({ ...audit, status: "invalid_response" }, "SERV output did not match the passage extraction schema.");
    return { ...decoded, audit: { ...audit, status: decoded.issues.length ? "partial" : "completed" } };
  } catch {
    audit.latencyMs = Math.round(performance.now() - started);
    return timeout.aborted
      ? failure({ ...audit, status: "timeout" }, "SERV timed out. Extraction is incomplete.")
      : failure({ ...audit, status: "unavailable" }, "SERV was unavailable. Extraction is incomplete.");
  }
}
