import { z } from "zod";
import { EVENT_TYPES, type Review } from "./types";

const hostedObligation = z.object({
  equipmentId: z.string(),
  permitId: z.string().nullable(),
  type: z.enum(EVENT_TYPES),
  state: z.enum(["OPEN", "CLOSED_VERIFIED", "CONFLICT", "UNKNOWN"]),
});

export function compareHostedContinuity(candidate: unknown, local: Review) {
  const parsed = z.object({
    verdict: z.enum(["HOLD", "REVIEW_REQUIRED", "NO_CONFLICT_FOUND"]),
    obligations: z.array(hostedObligation).max(256),
    issues: z.array(z.string().trim().min(1).max(500)).max(64).optional(),
    rejectedEventIndices: z.array(z.number().int().nonnegative()).max(256).optional(),
  }).safeParse(candidate);
  if (!parsed.success) return { valid: false } as const;

  const key = ({ equipmentId, permitId, type, state }: z.infer<typeof hostedObligation>) =>
    JSON.stringify([equipmentId, permitId, type, state]);
  return {
    verdictMatches: parsed.data.verdict === local.verdict,
    obligationsMatch: JSON.stringify(parsed.data.obligations.map(key).sort()) ===
      JSON.stringify(local.obligations.map(key).sort()),
    issues: parsed.data.issues ?? [],
    rejectedEventIndices: parsed.data.rejectedEventIndices ?? [],
    valid: true as const,
  };
}
