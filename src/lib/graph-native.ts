import { reconcile } from "./engine";
import type { Event, Review, ReviewInput } from "./types";

export function advisorySignals(review: Review) {
  return {
    findingCodes: [...new Set(review.findings.map(finding => finding.code))],
    unresolvedObligationCount: review.actionReview.unresolvedObligationIds.length,
    lowConfidenceCount: review.events.filter(event => event.confidence === "LOW").length,
  };
}

// This entry point bundles the same deterministic reviewer used by the web route.
// The saved graph may use these signals to route a Decision. CarryLock still computes its own advisory.
export function reconcileForDecision({ input, events, issues }: { input: ReviewInput; events: Event[]; issues: string[] }) {
  return advisorySignals(reconcile(input, events, { issues }));
}

export function reconciliationEvidence(review: Review) {
  return {
    verdict: review.verdict,
    actionReview: review.actionReview,
    obligations: review.obligations.map(({ id, equipmentId, permitId, type, state, missingEvidence }) =>
      ({ id, equipmentId, permitId, type, state, missingEvidence })),
    findings: review.findings.map(({ code, shiftId, obligationId }) => ({ code, shiftId, obligationId })),
    timeline: review.timeline.map(({ shiftId, transitions }) => ({ shiftId, transitions })),
    missingEvidence: review.missingEvidence,
  };
}

export function reconcileForVerification({ input, events, issues }: { input: ReviewInput; events: Event[]; issues: string[] }) {
  return reconciliationEvidence(reconcile(input, events, { issues }));
}
