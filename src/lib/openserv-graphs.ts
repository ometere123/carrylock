import { z } from "zod";
import { reconcile } from "./engine";
import type { GraphClient, GraphExecution, GraphReply, GraphPins } from "./graph-client";
import { advisorySignals } from "./graph-native";
import { compareHostedContinuity } from "./hosted-continuity";
import { groundedShiftEvent } from "./grounding";
import { MAX_EXTRACTION_LENGTH, needsTriage, prepareGraphEvidence, uncoveredRestrictionIssues } from "./graph-steps";

const endpoint = "https://inference-api.openserv.ai/v1/responses";
const responseLimit = 512_000;
export const savedGraphId = /^gr_[A-Za-z0-9_-]{1,160}$/;
const providerId = z.string().regex(/^[A-Za-z0-9_.:/-]{1,240}$/);
const tokens = z.number().int().nonnegative().safe();
const responseSchema = z.object({
  id: providerId.optional(),
  model: providerId.optional(),
  object: z.literal("response").optional(),
  status: z.string().optional(),
  error: z.unknown().optional(),
  incomplete_details: z.unknown().optional(),
  output: z.array(z.object({
    type: z.string(),
    role: z.string().optional(),
    status: z.string().optional(),
    content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  })).max(64),
  usage: z.object({
    input_tokens: tokens.nullish(), output_tokens: tokens.nullish(), total_tokens: tokens.nullish(),
  }).nullish().catch(null),
});

async function readResponse(response: Response): Promise<unknown> {
  if (!response.body || Number(response.headers.get("content-length")) > responseLimit) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Graph response is missing or oversized.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > responseLimit) throw new Error("Graph response exceeded its size limit.");
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally {
    // Dispose unread data on early exit. A completed stream cancels without effect.
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function completeText(body: z.infer<typeof responseSchema>): string | null {
  if ((body.status && body.status !== "completed") || body.error != null || body.incomplete_details != null) return null;
  const messages = body.output.filter(item => item.type !== "reasoning");
  const [message] = messages;
  if (messages.length !== 1 || message.type !== "message" || message.role !== "assistant" ||
      (message.status && message.status !== "completed") ||
      !message.content?.length || message.content.some(part => part.type !== "output_text" || typeof part.text !== "string")) return null;
  const text = message.content.map(part => part.text).join("");
  return text.trim() && text.length <= MAX_EXTRACTION_LENGTH ? text : null;
}

export class OpenServGraphClient implements GraphClient {
  readonly kind = "openserv";

  constructor(
    private readonly apiKey: string,
    private readonly fetchResponse = globalThis.fetch,
    private readonly evidenceTimeoutMs = 20_000,
  ) {}

  private async invoke(stage: GraphExecution["stage"], pin: NonNullable<GraphPins[typeof stage]>, instructions: string, signal: AbortSignal) {
    if (!savedGraphId.test(pin.id)) throw new Error("Invalid saved graph ID.");
    signal = AbortSignal.any([signal, AbortSignal.timeout(stage === "evidence" ? this.evidenceTimeoutMs : 12_000)]);
    const started = performance.now();
    const response = await this.fetchResponse(endpoint, {
      method: "POST",
      headers: { Authorization: "Bearer " + this.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ model: pin.id, instructions }),
      cache: "no-store", redirect: "error", signal,
    });
    const header = providerId.safeParse(response.headers.get("x-openserv-request-id"));
    const raw = response.ok ? await readResponse(response).catch(() => null) : null;
    if (!response.ok) await response.body?.cancel().catch(() => undefined);
    const parsed = responseSchema.safeParse(raw);
    const body = parsed.success ? parsed.data : null;
    const wrongGraph = body?.model && savedGraphId.test(body.model) && body.model !== pin.id;
    const content = header.success && body?.id && !wrongGraph ? completeText(body) : null;
    const execution: GraphExecution | null = header.success ? {
      stage, name: null, graphId: pin.id, version: null,
      executionId: header.data, requestId: header.data, nodes: [],
      response: {
        id: body?.id ?? null, model: body?.model ?? null, configuredRevision: pin.version,
        httpStatus: response.status, elapsedMs: Math.round(performance.now() - started),
        completed: content !== null,
        usage: body?.usage ? {
          inputTokens: body.usage.input_tokens ?? null, outputTokens: body.usage.output_tokens ?? null,
          totalTokens: body.usage.total_tokens ?? null,
        } : null,
      },
    } : null;

    const name = stage === "evidence" ? "Evidence graph" : "Advisory graph";
    const issue = !response.ok ? name + " returned HTTP " + response.status + "." :
      !execution ? name + " returned no OpenServ run ID." :
      wrongGraph ? name + " returned a different saved graph ID." :
      !content ? name + " returned no complete structured response." : null;
    return { execution, content, issue };
  }

  async run(request: Parameters<GraphClient["run"]>[0], signal: AbortSignal): Promise<GraphReply> {
    const reply: GraphReply = {
      status: "partial", executions: [], extraction: null, triage: null, transport: "openserv_responses", issues: [],
    };
    const evidence = await this.invoke("evidence", request.pins.evidence, request.extractionRequest.messages[1].content, signal);
    if (evidence.execution) reply.executions.push(evidence.execution);
    if (evidence.issue) reply.issues?.push(evidence.issue);
    if (!evidence.content) return reply;
    reply.extraction = { content: evidence.content, complete: true };
    const advisoryPin = request.pins.advisory;
    if (advisoryPin) {
      const prepared = prepareGraphEvidence(request.input, evidence.content);
      const issues = [...prepared.issues, ...uncoveredRestrictionIssues(request.input, prepared.events)];
      const review = reconcile(request.input, prepared.events, { issues });
      if (advisoryPin.input === "continuity-v1" || needsTriage(review)) {
        // In a native deployment the Script sees this evidence; the Decision only receives the signals.
        const hostedEvents = advisoryPin.input === "continuity-v1"
          ? prepared.events.flatMap(event => {
            const grounded = groundedShiftEvent(request.input, event);
            return grounded ? [{ ...event, equipmentId: grounded.equipmentId, permitId: grounded.permitId }] : [];
          })
          : prepared.events;
        const hostedIssues = hostedEvents.length < prepared.events.length
          ? [...issues, "One or more observations failed independent source grounding."]
          : issues;
        const instructions = JSON.stringify(advisoryPin.input
          ? { input: request.input, events: hostedEvents, issues: hostedIssues }
          : advisorySignals(review));
        const advisory = await this.invoke("advisory", advisoryPin, instructions, signal).catch(() => null);
        if (advisory?.execution) reply.executions.push(advisory.execution);
        if (!advisory?.content) {
          reply.issues?.push(advisory?.issue ?? "The advisory graph could not be reached.");
          return reply;
        }
        try {
          const output: unknown = JSON.parse(advisory.content);
          if (advisoryPin.input === "continuity-v1") {
            const comparison = compareHostedContinuity(output, review);
            if (!comparison.valid) reply.issues?.push("Hosted reconciliation returned an invalid advisory or obligation list.");
            else {
              if (!comparison.verdictMatches) reply.issues?.push("Hosted reconciliation disagrees with the local advisory.");
              if (!comparison.obligationsMatch) reply.issues?.push("Hosted reconciliation disagrees with local obligation identities or states.");
              for (const issue of comparison.issues) {
                if (!hostedIssues.includes(issue)) reply.issues?.push("Hosted reconciliation: " + issue);
              }
              if (comparison.rejectedEventIndices.length) {
                reply.issues?.push("Hosted reconciliation rejected prepared evidence at indices " +
                  comparison.rejectedEventIndices.join(", ") + ".");
              }
            }
          } else reply.triage = output;
        } catch {
          reply.issues?.push("The advisory graph returned invalid JSON.");
          return reply;
        }
      }
    }
    reply.status = "completed";
    return reply;
  }
}
