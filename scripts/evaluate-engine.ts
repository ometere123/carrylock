import { reconcile } from "../src/lib/engine";
import { FIXTURES, FIXTURE_VERSION } from "../src/lib/fixtures";
import { latestShiftVerdict } from "../src/lib/evaluation-baseline";

const cases = FIXTURES.map((fixture) => {
  const actual = reconcile(fixture.input, fixture.events);
  const expected = fixture.expected.verdict;
  const notesOnly = latestShiftVerdict(fixture, false);
  const withRegister = latestShiftVerdict(fixture, true);
  return { id: fixture.id, expected, reconciliation: actual.verdict, notesOnly, withRegister };
});

type ResultColumn = "reconciliation" | "notesOnly" | "withRegister";

function summarize(column: ResultColumn) {
  return {
    correctVerdicts: cases.filter((row) => row[column] === row.expected).length,
    total: cases.length,
    expectedHoldsCalledClear: cases.filter(
      (row) => row.expected === "HOLD" && row[column] === "NO_CONFLICT_FOUND",
    ).map((row) => row.id),
  };
}

const report = {
  fixtureVersion: FIXTURE_VERSION,
  inputs: "Versioned synthetic notes and curated event annotations. This measures decision logic separately from live extraction.",
  baseline: "Looks only at relevant latest-shift events. Active means HOLD, explicit unknown means REVIEW_REQUIRED, and missing or claimed closure means NO_CONFLICT_FOUND. The register variant also checks active register entries for that same shift.",
  reconciliation: summarize("reconciliation"),
  latestNotesOnly: summarize("notesOnly"),
  latestNotesAndRegister: summarize("withRegister"),
  cases,
};

console.log(JSON.stringify(report, null, 2));
if (report.reconciliation.correctVerdicts !== cases.length) process.exitCode = 1;
