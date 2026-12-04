import { z } from "zod";
import { reconcile } from "./engine";
import { decodeExtraction, recoverCandidateQuotes } from "./extraction";
import { groundedShiftEvent, mentionsEquipment, mentionsIdentifier } from "./grounding";
import type { Event, Review, ReviewInput, Verdict } from "./types";

export const triageLabels = ["escalate", "request_register_record", "human_review"] as const;
export type TriageLabel = typeof triageLabels[number];

// The adapter must map the provider's documented confidence scale before calling this step.
const triageSchema = z.strictObject({ label: z.enum(triageLabels), confidence: z.number().min(0).max(1) });
export const MIN_TRIAGE_CONFIDENCE = 0.8;
export const MAX_EXTRACTION_LENGTH = 250_000;

export function prepareGraphEvidence(input: ReviewInput, content: string) {
  const decoded = decodeExtraction(input, content);
  const events = recoverCandidateQuotes(input, decoded.events);
  return {
    ...decoded,
    events,
    rejectedGroundingIndices: events.flatMap((event, index) =>
      groundedShiftEvent(input, event) ? [] : [decoded.eventCandidateIndices[index]],
    ),
  };
}

export function needsTriage(review: Review): boolean {
  return review.findings.some(({ code }) =>
    code === "UNKNOWN_STATUS" || code === "INPUT_INCOMPLETE" || code === "ACTION_DEPENDENCY_UNKNOWN",
  ) || review.events.some(event => event.confidence === "LOW") || review.actionReview.unresolvedObligationIds.length > 0;
}

// Coverage is the model's claim. Compare common restriction wording with verbatim,
// grounded candidates even when the model reports COMPLETE for every shift.
export function uncoveredRestrictionIssues(input: ReviewInput, events: Event[]): string[] {
  const grounded = events.flatMap(event => groundedShiftEvent(input, event) ?? []);
  const cue = /\b(?:isolated|locked out|tagged out|unavailable|out of service|(?:removed|out) for inspection|reinstatement pending|not (?:yet )?reinstated|active (?:maintenance )?bypass|bypass(?:ed| (?:is )?(?:still )?active)|(?:permit\s+)?(?:suspended|on hold)|restriction (?:active|remains)|isolation status (?:is )?unknown)\b/gi;
  return input.shifts.flatMap(shift => {
    const candidates = grounded.filter(event => event.shiftId === shift.id && event.status !== "CLOSURE_CLAIM");
    let statementStart = 0;
    const uncovered = [...shift.notes.matchAll(/\r?\n|(?<=[.!?;])\s+|$/g)].some(separator => {
      const start = statementStart;
      const statement = shift.notes.slice(start, separator.index);
      statementStart = separator.index + separator[0].length;
      return [...statement.matchAll(cue)].some(match => {
        const cueStart = start + match.index;
        const cueEnd = cueStart + match[0].length;
        return input.equipment.some(equipment => {
          const permits = equipment.permitIds.filter(permit => mentionsIdentifier(statement, permit));
          return (mentionsEquipment(input, statement, equipment) || permits.length > 0) &&
            !candidates.some(event => event.equipmentId === equipment.id &&
              (!permits.length || (event.permitId !== null && permits.includes(event.permitId))) &&
              event.evidence.start <= cueStart && event.evidence.end >= cueEnd);
        });
      });
    });
    return uncovered ? ["Shift " + shift.id + " contains a restriction phrase without a grounded restriction candidate."] : [];
  });
}

export type AdvisoryGuard = {
  engineVerdict: Verdict;
  finalVerdict: Verdict;
  triage: TriageLabel | null;
  triageStatus: "not_run" | "not_needed" | "accepted" | "missing" | "invalid" | "low_confidence" | "unexpected";
  notWeakened: boolean;
};

const severity: Record<Verdict, number> = { NO_CONFLICT_FOUND: 0, REVIEW_REQUIRED: 1, HOLD: 2 };

export function guardGraphAdvisory(
  input: ReviewInput,
  events: Event[],
  extractionIssues: string[],
  executionIssues: string[],
  triage: unknown,
  triageConfigured = true,
): { review: Review; guard: AdvisoryGuard; issues: string[] } {
  const baseline = reconcile(input, events, { issues: extractionIssues });
  const issues = [...executionIssues];
  let triageStatus: AdvisoryGuard["triageStatus"] = triageConfigured ? "not_needed" : "not_run";
  let label: TriageLabel | null = null;
  const ambiguous = needsTriage(baseline);
  if (triage != null || (triageConfigured && ambiguous)) {
    const parsed = triageSchema.safeParse(triage);
    if (triage == null) triageStatus = "missing";
    else if (!ambiguous) triageStatus = "unexpected";
    else if (!parsed.success) triageStatus = "invalid";
    else if (parsed.data.confidence < MIN_TRIAGE_CONFIDENCE) triageStatus = "low_confidence";
    else {
      triageStatus = "accepted";
      label = parsed.data.label;
    }
    if (triageStatus !== "accepted") {
      issues.push({
        missing: "Graph triage did not return a decision for ambiguous evidence.",
        invalid: "Graph triage returned an invalid decision.",
        low_confidence: "Graph triage confidence was below the configured threshold.",
        unexpected: "Graph triage ran outside the deterministic ambiguity branch.",
      }[triageStatus]);
    }
  }
  const guarded = issues.length ? reconcile(input, events, { issues: [...extractionIssues, ...issues] }) : baseline;
  const review = severity[guarded.verdict] >= severity[baseline.verdict] ? guarded : baseline;
  return {
    review,
    guard: { engineVerdict: baseline.verdict, finalVerdict: review.verdict, triage: label, triageStatus,
      notWeakened: severity[review.verdict] >= severity[baseline.verdict] },
    issues,
  };
}
