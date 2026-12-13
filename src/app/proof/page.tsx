import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/site";
import { latestShiftVerdict } from "@/lib/evaluation-baseline";
import { DATASET_VERSION, evaluationCases } from "../../../scripts/serv-cases";
import { strictMatch, summarize } from "@/lib/review-metrics";
import type { LiveGraphEvaluationRow } from "../../../scripts/evaluate-graph";
import recovery from "../../../docs/serv-recovery-results.json";
import graphReport from "../../../docs/graph-live-results.json";
import continuityReport from "../../../docs/graph-continuity-v3-live-results.json";
import challengeReport from "../../../docs/graph-persistence-live-results.json";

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

const liveCases = graphReport.mode === "openserv_responses_evaluation" && graphReport.dataset === DATASET_VERSION
  ? (graphReport.cases as LiveGraphEvaluationRow[]).filter(row =>
    row.source !== "graph_test_double" && row.graph.attempted && !row.cacheHit)
  : [];
const liveMetrics = summarize(liveCases);
const attributed = liveCases.filter(row => row.source === "graph" && row.graph.executions.some(run => run.response?.id));
const liveLatency = attributed.map(row => row.graph.executions.reduce((ms, run) => ms + (run.response?.elapsedMs ?? 0), 0))
  .sort((a, b) => a - b);
const reportedCharges = liveCases.flatMap(row => row.providerChargeUsd === null ? [] : [row.providerChargeUsd]);
const averageReportedCharge = reportedCharges.length
  ? reportedCharges.reduce((total, charge) => total + charge, 0) / reportedCharges.length : null;
const liveFailures = liveCases.filter(row => !strictMatch(row));
const continuityCases = continuityReport.cases as LiveGraphEvaluationRow[];
const latestContinuity = [...new Map(continuityCases.map(row => [row.scenarioId, row])).values()];
const continuityMetrics = summarize(latestContinuity);
const continuityConsole = "https://console.openserv.ai/graphs?graph=6b1db4f62eead3c18bf9ecce";
const consoleTraces = liveCases.flatMap(row => row.providerConsole ? [row.providerConsole] : []);
const livePercent = (value: number | null) => value === null ? "Unavailable" : percent(value);
const measuredGraph = [
  liveMetrics.verdictAgreement + " / " + liveCases.length,
  liveMetrics.fullStrictMatches + " / " + liveCases.length,
  String(liveMetrics.unsafeFalseClears), String(liveMetrics.falseHolds),
  livePercent(liveMetrics.groundedEventPrecision) + " / " + livePercent(liveMetrics.groundedEventRecall),
  averageReportedCharge === null ? "Provider charge unavailable" :
    "$" + averageReportedCharge.toFixed(6) + " reported for " + reportedCharges.length + " / " + liveCases.length,
  liveLatency.length ? [0.5, 0.95].map(p => liveLatency[Math.ceil(liveLatency.length * p) - 1].toLocaleString("en-US"))
    .join(" / ") + " ms" : "Unavailable",
  liveCases.flatMap(row => row.graph.executions).length + " recorded graph runs · step counts in console",
  liveFailures.length + " incomplete or differing reviews · " + liveMetrics.unsafeFalseClears + " unsafe clears",
  attributed.length + " / " + liveCases.length + " response IDs · " +
    liveCases.filter(row => row.graph.traceComplete).length + " complete node traces",
];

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
        <tbody>{rows.map(([name, baseline, direct], index) => <tr key={name}><th scope="row">{name}</th><td>{baseline}</td><td>{direct}</td>
          {liveCases.length ? <td>{measuredGraph[index]}</td> :
            index === 0 && <td rowSpan={rows.length} className="proof-pending">Metered runs pending</td>}</tr>)}</tbody>
      </table>
    </div>
    <p className="field-intro">The baseline reads curated observations from the latest shift. Direct SERV read the raw shift history. The direct SERV cost estimate uses reported token counts and the catalog rates.</p>
    {liveCases.length > 0 && <p className="field-intro">Graph results include {liveCases.length} uncached {liveCases.length === 1 ? "attempt" : "attempts"} across
      {" "}{new Set(liveCases.map(row => row.scenarioId)).size} of {evaluationCases.length} synthetic scenarios.
      Graph latency sums the time CarryLock measured around each attributable provider request.</p>}
    {consoleTraces.length > 0 && <ul className="field-intro">
      {consoleTraces.map(trace => <li key={trace.url}>
        {trace.agentVisits} Agent visits, {trace.decisionVisits} Decision visits, and {trace.scriptVisits} Script visits.
        OpenServ measured {(trace.durationMs / 1000).toLocaleString("en-US")} seconds.{" "}
        <a href={trace.url} target="_blank" rel="noreferrer">OpenServ run trace ↗</a>
      </li>)}
    </ul>}
    <section className="judge-step">
      <h2>Hosted reconciliation</h2>
      <p>Saved genuine executions. {continuityReport.firstMetrics.fullStrictMatches} of {latestContinuity.length} scenarios passed on their first attempt and {continuityMetrics.fullStrictMatches} of {latestContinuity.length} passed on their latest attempt. Across all {continuityCases.length} attempts there were {continuityReport.metrics.unsafeFalseClears} unsafe false clears.</p>
      <p>The hosted continuity graph runs one Script after the extraction graph. CarryLock compares the hosted advisory and obligation states with its local engine.</p>
      <ul>{continuityCases.map((row, index) => {
        const runId = row.graph.executions.find(run => run.stage === "advisory")?.executionId;
        return <li key={row.scenarioId + index}>
          {row.scenarioId} · {verdict(row.actualVerdict)} · {strictMatch(row) ? "Strict pass" : "Incomplete or differing"}
          {runId && <> · <a href={continuityConsole + "&run=" + encodeURIComponent(runId)}>OpenServ trace</a></>}
        </li>;
      })}</ul>
      <p><a className="text-link" href="https://github.com/ometere123/carrylock/blob/main/docs/graph-continuity-v3-live-results.json">Inspect composed execution receipts ↗</a></p>
      <p><a className="text-link" href="https://github.com/ometere123/carrylock/blob/main/docs/FINAL-EVIDENCE.md">Compare equivalent cases and inspect console evidence ↗</a></p>
      <p><a className="text-link" href="https://github.com/ometere123/carrylock/blob/main/docs/FINAL-ACCEPTANCE.md">See the corrected permit handoff and closure controls ↗</a></p>
    </section>
    <section className="judge-step">
      <h2>Hosted obligation persistence</h2>
      <p>Both variants start with PSV-416 out for inspection. The saved hosted runs use the modified raw notes. The verified-closure control supplies the matching supervisor record.</p>
      <ul>{challengeReport.batches.flatMap(batch => batch.cases).map(row => {
        const run = row.graph.executions.find(item => item.stage === "advisory");
        const label = row.scenarioId === "persistence-omission" ? "Restriction omitted" : "Reinstatement claimed without a register record";
        return <li key={row.scenarioId}>{label} · {verdict(row.actualVerdict)}
          {run && <> · <a href={continuityConsole + "&run=" + encodeURIComponent(run.executionId)}>Saved hosted trace</a></>}</li>;
      })}</ul>
      <p><a className="text-link" href="https://github.com/ometere123/carrylock/blob/main/docs/graph-persistence-live-results.json">Inspect both challenge receipts ↗</a></p>
    </section>
    <section className="judge-step">
      <h2>Offline graph verification</h2>
      <p>36 of 36 strict matches across three scripted repetitions. Zero unsafe false clears. These runs exercised local guards and trace checks with test doubles.</p>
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
      {liveFailures.length > 0 && <details className="panel field-panel proof-details">
        <summary>Live graph failures and differences ({liveFailures.length})</summary>
        <ul>{liveFailures.map((row, index) => <li key={row.scenarioId + index}><strong>{row.scenarioId}</strong>
          <p>Expected {verdict(row.expectedVerdict)}. Observed {verdict(row.actualVerdict)}.{" "}
            {row.graph.issues.join(" ") || "Evidence or findings did not strictly match."}</p>
          {row.graph.executions.length > 0 && <p>Run IDs {row.graph.executions.map(run => run.executionId).join(", ")}</p>}</li>)}</ul>
      </details>}
      <p><a className="text-link" href={evidenceUrl}>Inspect historical run records ↗</a></p>
    </section>
  </main><SiteFooter/></>;
}
