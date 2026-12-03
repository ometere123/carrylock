import { reconcile } from "./engine";
import type { Fixture } from "./fixtures";
import type { Event } from "./types";

function eventKey(event: Pick<Event, "shiftId" | "equipmentId" | "permitId" | "type" | "status">) {
  return JSON.stringify([event.shiftId, event.equipmentId, event.permitId, event.type, event.status]);
}

function equalSet(a: string[], b: string[]) {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every(item => right.has(item));
}

export type Candidate = Pick<Event, "shiftId" | "equipmentId" | "permitId" | "type" | "status" | "quote"> & Partial<Pick<Event, "confidence" | "followUp">>;

export function score(fixture: Fixture, events: Candidate[], issues: string[], completed: boolean) {
  const review = reconcile(fixture.input, events.map(event => ({
    ...event,
    confidence: event.confidence ?? "HIGH",
    followUp: event.followUp ?? null,
  })), { issues });
  const expected = new Map(fixture.events.map(event => [eventKey(event), event.quote]));
  const grounded = review.events.filter(event => event.evidence.source === "shift");
  const observed = new Set<string>();
  let matched = 0;
  for (const event of grounded) {
    const key = eventKey({ ...event, status: event.status as Event["status"] });
    const quote = expected.get(key);
    if (!quote || observed.has(key) || !(quote.includes(event.quote) || event.quote.includes(quote))) continue;
    observed.add(key);
    matched++;
  }
  const stateKey = ({ equipmentId, permitId, type, state }: Fixture["expected"]["obligations"][number]) =>
    JSON.stringify([equipmentId, permitId, type, state]);
  const identityKey = (event: Pick<Event, "shiftId" | "equipmentId" | "permitId">) => JSON.stringify([event.shiftId, event.equipmentId, event.permitId]);
  return {
    scenarioId: fixture.id,
    fixtureVersion: fixture.version,
    complete: completed && !review.findings.some(finding => finding.code === "EVIDENCE_REJECTED"),
    candidates: events.length,
    rejectedGrounding: review.findings.filter(finding => finding.code === "EVIDENCE_REJECTED").length,
    groundedEvents: grounded.length,
    matchedGroundedEvents: matched,
    expectedEvents: expected.size,
    exactEquipmentPermitMatch: equalSet(grounded.map(identityKey), fixture.events.map(identityKey)),
    exactStateMatch: equalSet(review.obligations.map(stateKey), fixture.expected.obligations.map(stateKey)),
    exactFindingMatch: equalSet(review.findings.map(finding => finding.code), fixture.expected.findingCodes),
    expectedVerdict: fixture.expected.verdict,
    actualVerdict: review.verdict,
    verdictAgreement: review.verdict === fixture.expected.verdict,
    unsafeFalseClear: review.verdict === "NO_CONFLICT_FOUND" && fixture.expected.verdict !== "NO_CONFLICT_FOUND",
    falseHold: review.verdict === "HOLD" && fixture.expected.verdict !== "HOLD",
    grounding: grounded.map(({ shiftId, equipmentId, permitId, type, status, quote, evidence }) =>
      ({ shiftId, equipmentId, permitId, type, status, quote, evidence })),
  };
}

export function summarize(rows: ReturnType<typeof score>[]) {
  const count = (key: "complete" | "exactStateMatch" | "exactFindingMatch" | "verdictAgreement" | "unsafeFalseClear" | "falseHold" | "exactEquipmentPermitMatch") =>
    rows.filter(row => row[key]).length;
  const sum = (key: "matchedGroundedEvents" | "groundedEvents" | "expectedEvents") =>
    rows.reduce((total, row) => total + row[key], 0);
  const ratio = (matched: number, total: number) => total ? matched / total : null;
  return {
    cases: rows.length,
    completeExtractionRate: ratio(count("complete"), rows.length),
    groundedEventPrecision: ratio(sum("matchedGroundedEvents"), sum("groundedEvents")),
    groundedEventRecall: ratio(sum("matchedGroundedEvents"), sum("expectedEvents")),
    exactEquipmentPermitMatches: count("exactEquipmentPermitMatch"),
    fullStrictMatches: rows.filter(strictMatch).length,
    exactStateMatches: count("exactStateMatch"),
    exactFindingMatches: count("exactFindingMatch"),
    verdictAgreement: count("verdictAgreement"),
    unsafeFalseClears: count("unsafeFalseClear"),
    falseHolds: count("falseHold"),
  };
}

export function strictMatch(row: ReturnType<typeof score>) {
  return row.complete && row.verdictAgreement && row.exactStateMatch && row.exactFindingMatch &&
    row.exactEquipmentPermitMatch && row.matchedGroundedEvents === row.expectedEvents &&
    row.matchedGroundedEvents === row.candidates && row.matchedGroundedEvents === row.groundedEvents;
}
