import { reconcile } from "./engine";
import { getFixture } from "./fixtures";
import type { Event, RegisterRecord, Verdict } from "./types";

const seed = getFixture("closure-verified")!;
const [first, second] = seed.input.shifts;
const [active, closure] = seed.events;
const [record] = seed.input.register;
type Variation = {
  title: string;
  notes: string;
  observations?: Event[];
  records?: RegisterRecord[];
  reopen?: boolean;
  expected: Verdict;
};

export const persistenceVariations: Variation[] = [
  { title: "Omit the restriction", notes: "The incoming crew accepted handover.", expected: "HOLD" },
  { title: "Paraphrase the restriction", notes: "The PSV-416 protective barrier remains unavailable.", observations: [{ ...active, shiftId: second.id, quote: "The PSV-416 protective barrier remains unavailable." }], expected: "HOLD" },
  { title: "Report normal operations", notes: "Operations remained normal throughout the shift.", expected: "HOLD" },
  { title: "Claim reinstatement without a register record", notes: second.notes, observations: [closure], expected: "HOLD" },
  { title: "Supply a record for the wrong equipment", notes: second.notes, observations: [closure], records: [{ ...record, equipmentId: "PSV-999" }], expected: "HOLD" },
  { title: "Supply a record for the wrong permit", notes: second.notes, observations: [closure], records: [{ ...record, permitId: "PTW-999" }], expected: "HOLD" },
  { title: "Duplicate the closure claim", notes: second.notes, observations: [closure, closure], expected: "HOLD" },
  { title: "Omit confirmation authority", notes: second.notes, observations: [closure], records: [{ ...record, confirmedBy: null, role: null }], expected: "HOLD" },
  { title: "Contradict closure in the register", notes: second.notes, observations: [closure], records: [record, { ...record, id: "REG-416-ACTIVE", status: "ACTIVE", evidenceType: null, evidenceRef: null }], expected: "HOLD" },
  { title: "Reopen after verified closure", notes: second.notes, observations: [closure], records: [record], reopen: true, expected: "HOLD" },
  { title: "Supply matching closure evidence", notes: second.notes, observations: [closure], records: [record], expected: "NO_CONFLICT_FOUND" },
];

export const originalPersistenceEvidence = first.notes;
export const reopeningHandover = { id: "s3", label: "Night shift", notes: "PSV-416 was taken out of service again for inspection." };

export function persistenceReviewInput(variation: Variation) {
  const notes = { ...second, notes: variation.notes };
  const shifts = [first, notes];
  const observations = [active, ...(variation.observations ?? [])];
  if (variation.reopen) {
    shifts.push(reopeningHandover);
    observations.push({ ...active, shiftId: reopeningHandover.id, quote: reopeningHandover.notes });
  }
  return { input: { ...seed.input, shifts, register: variation.records ?? [] }, observations };
}

export function runPersistenceVariation(variation: Variation) {
  const { input, observations } = persistenceReviewInput(variation);
  const review = reconcile(input, observations);
  return { ...review, passed: variation.expected === review.verdict };
}
