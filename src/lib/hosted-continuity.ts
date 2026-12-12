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
  }).safeParse(candidate);
  if (!parsed.success) return { verdictMatches: false, obligationsMatch: false, valid: false };

  const key = ({ equipmentId, permitId, type, state }: z.infer<typeof hostedObligation>) =>
    JSON.stringify([equipmentId, permitId, type, state]);
  return {
    verdictMatches: parsed.data.verdict === local.verdict,
    obligationsMatch: JSON.stringify(parsed.data.obligations.map(key).sort()) ===
      JSON.stringify(local.obligations.map(key).sort()),
    valid: true,
  };
}
