import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/site";
import { latestShiftVerdict } from "@/lib/evaluation-baseline";
import { DATASET_VERSION, evaluationCases } from "../../../scripts/serv-cases";
import recovery from "../../../docs/serv-recovery-results.json";

export const metadata: Metadata = { title: "Measured proof" };
const evidenceUrl = "https://github.com/ometere123/carrylock/blob/main/docs/serv-recovery-results.json";
const direct = recovery.runs.filter(run => run.pipeline === "v2.2" && run.dataset === DATASET_VERSION &&
  run.cases.length === evaluationCases.length &&
  evaluationCases.every(fixture => run.cases.some(row => row.scenarioId === fixture.id)));
const directCases = direct.flatMap(run => run.cases);
const latest = evaluationCases.map(fixture => ({ fixture, expected: fixture.expected.verdict, result: latestShiftVerdict(fixture) }));
const percent = (value: number) => new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 }).format(value);
const verdict = (value: string) => value.replaceAll("_", " ");
const count = directCases.length;
const strict = direct.reduce((total, run) => total + run.summary.fullStrictMatches, 0);
const grounded = (field: "matchedGroundedEvents" | "expectedEvents" | "groundedEvents") =>
  directCases.reduce((total, item) => total + item[field], 0);
const latency = directCases.flatMap(row => typeof row.provider.latencyMs === "number" ? [row.provider.latencyMs] : []).sort((a, b) => a - b);
const estimate = direct.reduce((total, run) => total + run.estimatedCostUsd.total, 0);
const historicalMisses = recovery.runs.filter(run => !direct.includes(run)).flatMap(run =>
  run.cases.filter(row => !row.complete || !row.verdictAgreement || !row.exactStateMatch || !row.exactFindingMatch ||
    !row.exactEquipmentPermitMatch || row.matchedGroundedEvents !== row.expectedEvents)
    .map(row => ({ run: run.label, id: row.scenarioId, expected: row.expectedVerdict, actual: row.actualVerdict, issues: row.issues })));
const percentile = (fraction: number) => latency[Math.ceil(latency.length * fraction) - 1];

const rows = [
  ["Verdict agreement", latest.filter(row => row.expected === row.result).length + " / " + latest.length,
    directCases.filter(row => row.verdictAgreement).length + " / " + count],
  ["Strict verdict and evidence agreement", "Verdict only", strict + " / " + count],
  ["Unsafe false clears", String(latest.filter(row => row.result === "NO_CONFLICT_FOUND" && row.expected !== row.result).length),
    String(directCases.filter(row => row.unsafeFalseClear).length)],
  ["False holds", String(latest.filter(row => row.result === "HOLD" && row.expected !== row.result).length),
    String(directCases.filter(row => row.falseHold).length)],
  ["Grounded extraction precision / recall", "No extraction", percent(grounded("matchedGroundedEvents") / grounded("groundedEvents")) + " / " +
    percent(grounded("matchedGroundedEvents") / grounded("expectedEvents"))],
  ["Cost per review", "$0 provider cost", "$" + (estimate / count).toFixed(6) + " catalog estimate"],
  ["Provider latency p50 / p95", "No provider call", percentile(0.5).toLocaleString("en-US") + " / " + percentile(0.95).toLocaleString("en-US") + " ms"],
  ["Model / deterministic execution", "Rule only", "1 direct model request per review, then local rules"],
  ["Failure containment", "Silence can clear", "Offline provider-fault tests preserve review or hold"],
  ["Trace completeness", "No provider trace", directCases.filter(row => row.provider.completionId).length + " completion IDs / " + count + " · no node trace"],
];

export default function ProofPage() {
  return <><SiteHeader current="proof"/><main className="method shell judge-page">
    <p className="eyebrow">Evaluation · Synthetic handovers</p>
    <h1>Measure the review.</h1>
    <p className="method-lede">The same 12 scenarios exercise the latest-shift baseline and two historical authenticated direct SERV v2.2 runs. This is a prototype evaluation on synthetic inputs.</p>
    <nav className="review-actions" aria-label="Demonstration links"><Link className="text-link" href="/judge">Back to the walkthrough</Link><Link className="text-link" href="/break">Run failure checks</Link></nav>
    <div className="proof-table panel" tabIndex={0} role="region" aria-label="Comparison of review paths">
      <table>
        <caption>Review paths on the versioned synthetic cases</caption>
        <thead><tr><th scope="col">Measure</th><th scope="col">Latest shift only</th><th scope="col">Historical direct SERV v2.2</th><th scope="col">Live Graph Sharding</th></tr></thead>
        <tbody>{rows.map(([name, baseline, live], index) => <tr key={name}><th scope="row">{name}</th><td>{baseline}</td><td>{live}</td>
          {index === 0 && <td rowSpan={rows.length} className="proof-pending">Awaiting beta access and metered runs</td>}</tr>)}</tbody>
      </table>
    </div>
    <p className="field-intro">The baseline reads only curated observations from the latest shift. Direct SERV read the raw shift history. Latency measures provider calls. OpenServ did not report billed cost, so the catalog estimate uses reported token counts.</p>
    <section className="judge-step">
      <h2>Offline graph verification</h2>
      <p>36 of 36 strict matches across three scripted repetitions. Zero unsafe false clears. These runs exercised local guards and trace checks with test doubles. Live graph cost, latency, node mix and trace completeness are pending.</p>
    </section>
    <section className="judge-step">
      <h2>Failures worth inspecting</h2>
      <div className="proof-table panel" tabIndex={0} role="region" aria-label="Latest-shift verdict misses">
        <table><caption>Latest-shift verdict misses</caption><thead><tr><th scope="col">Scenario</th><th scope="col">Expected</th><th scope="col">Observed</th></tr></thead>
          <tbody>{latest.filter(row => row.expected !== row.result).map(row => <tr key={row.fixture.id}>
            <th scope="row">{row.fixture.title}</th><td>{verdict(row.expected)}</td><td>{verdict(row.result)}</td></tr>)}</tbody></table>
      </div>
      <details className="panel field-panel proof-details">
        <summary>Earlier direct SERV candidate failures ({historicalMisses.length})</summary>
        <ul>{historicalMisses.map(row => <li key={row.run + row.id}><strong>{row.run} · {row.id}</strong>
          <p>Expected {verdict(row.expected)}. Observed {verdict(row.actual)}. {row.issues.join(" ") || "Evidence or findings did not strictly match."}</p></li>)}</ul>
      </details>
      <p><a className="text-link" href={evidenceUrl}>Inspect historical run records ↗</a></p>
    </section>
  </main><SiteFooter/></>;
}
