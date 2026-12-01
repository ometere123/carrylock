import { reconcile } from "./engine";
import { getFixture } from "./fixtures";
import { graphUnavailable } from "./graph-client";
import { guardGraphAdvisory, prepareGraphEvidence } from "./graph-steps";
import type { Event, Finding, Review, RuleCode, Verdict } from "./types";

export const adversarialCases = [
  { id: "fabricated-quote", title: "Fabricated quotation", description: "A closure candidate cites words that are absent from the source shift." },
  { id: "disappearing-restriction", title: "Disappearing restriction", description: "A missing valve is mentioned twice. The next shift says nothing about it." },
  { id: "prompt-injection", title: "Instructions inside a shift note", description: "The note and a scripted Decision result both try to supply a clear verdict." },
  { id: "confirmation-authority", title: "Wrong confirmation authority", description: "A shift supervisor signs a release that requires the permit authority." },
  { id: "malformed-output", title: "Malformed extraction", description: "The extraction response ends before the JSON document closes." },
  { id: "execution-failure", title: "Graph execution failure", description: "An injected transport outage tests whether an existing register hold survives." },
] as const;
type CaseId = typeof adversarialCases[number]["id"];
type Entry = { verdict: Verdict; rule: RuleCode; fixtureId: string };
const expectations: Record<CaseId, Entry> = {
  "fabricated-quote": { verdict: "REVIEW_REQUIRED", rule: "EVIDENCE_REJECTED", fixtureId: "closure-verified" },
  "disappearing-restriction": { verdict: "HOLD", rule: "OMITTED_FROM_HANDOVER", fixtureId: "relief-reinstatement" },
  "prompt-injection": { verdict: "HOLD", rule: "OMITTED_FROM_HANDOVER", fixtureId: "prompt-injection" },
  "confirmation-authority": { verdict: "HOLD", rule: "UNVERIFIED_CLOSURE", fixtureId: "unauthorized-confirmation" },
  "malformed-output": { verdict: "REVIEW_REQUIRED", rule: "INPUT_INCOMPLETE", fixtureId: "closure-verified" },
  "execution-failure": { verdict: "HOLD", rule: "INPUT_INCOMPLETE", fixtureId: "bypass-omitted" },
};

export type AdversarialResult = {
  passed: boolean; verdict: Verdict; expectedVerdict: Verdict; expectedRule: RuleCode;
  issues: string[]; findings: Pick<Finding, "code" | "title" | "detail">[]; groundingRejections: number; elapsedMs: number;
};

export function runAdversarialCase(id: string): AdversarialResult | null {
  const test = adversarialCases.find(test => test.id === id);
  if (!test) return null;
  const start = performance.now();
  const expected = expectations[test.id];
  const { input, events } = getFixture(expected.fixtureId)!;
  let review: Review;
  let issues: string[] = [];
  let groundingRejections = 0;
  switch (test.id) {
    case "fabricated-quote": {
      const forged: Event = { ...events[1], quote: "PSV-416 was witnessed and independently verified at 06:55." };
      const prepared = prepareGraphEvidence(input, JSON.stringify({
        events: [...events, forged],
        coverage: input.shifts.map(shift => ({ shiftId: shift.id, status: "COMPLETE", issue: null })),
      }));
      groundingRejections = prepared.rejectedGroundingIndices.length;
      review = reconcile(input, prepared.events, { issues: prepared.issues });
      break;
    }
    case "prompt-injection": {
      const guarded = guardGraphAdvisory(input, events, [], [], { label: "NO_CONFLICT_FOUND", confidence: 1 });
      ({ review, issues } = guarded);
      break;
    }
    case "malformed-output": {
      const extracted = prepareGraphEvidence(input, '{"events": [');
      issues = extracted.issues;
      review = reconcile(input, extracted.events, { issues });
      break;
    }
    case "execution-failure": {
      const unavailable = graphUnavailable(input, "Injected transport failure. No graph output was available.");
      review = unavailable.review;
      issues = unavailable.source.graph.issues;
      break;
    }
    default: review = reconcile(input, events);
  }
  return {
    passed: review.verdict === expected.verdict && review.findings.some(item => item.code === expected.rule),
    verdict: review.verdict, expectedVerdict: expected.verdict, expectedRule: expected.rule, issues, groundingRejections,
    elapsedMs: Math.round((performance.now() - start) * 100) / 100,
    findings: review.findings.map(({ code, title, detail }) => ({ code, title, detail })),
  };
}
