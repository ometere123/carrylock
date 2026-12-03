import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { FIXTURE_VERSION } from "../src/lib/fixtures";
import { extractWithServ, PROMPT_VERSION, REVISED_PROMPT_VERSION, SCHEMA_VERSION, SERV_MODEL, type ServPipeline } from "../src/lib/serv";
import { budgetAccount, inspectLocalEvaluationBudget } from "../src/lib/serv-budget";
import { PASSAGE_PROMPT_VERSION, PASSAGE_SCHEMA_VERSION } from "../src/lib/serv-passages";
import previous from "../docs/serv-run-2026-11-15T23-28-52Z.json";
import recorded from "../docs/serv-guarded-closure.json";
import recordedEvents from "../docs/serv-guarded-events.json";
import { DATASET_VERSION, evaluationCases } from "./serv-cases";
import { score, strictMatch, summarize, type Candidate } from "../src/lib/review-metrics";

export { score, summarize } from "../src/lib/review-metrics";

async function main() {
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const dirty = execFileSync("git", ["status", "--porcelain"], { encoding: "utf8" }).trim().length > 0;
  const base = { sourceCommit, dirty, dataset: DATASET_VERSION, fixtureVersion: FIXTURE_VERSION, promptVersion: PROMPT_VERSION, schemaVersion: SCHEMA_VERSION };
  if (!process.argv.includes("--live")) {
    const fixture = evaluationCases.find(item => item.id === recorded.scenarioId)!;
    const historical = score(fixture, recordedEvents as Candidate[], [], recorded.status === "completed");
    const cases = evaluationCases.map(fixture => score(fixture, fixture.events, [], true));
    console.log(JSON.stringify({
      ...base, mode: "offline",
      deterministic: { ...summarize(cases), extractionSource: "curated_annotations", cases },
      historicalV1: {
        runs: previous.results.length,
        complete: previous.results.filter(row => row.status === "completed").length,
        legacyStrictMatches: previous.results.filter(row => row.matched).length,
        comparison: previous.results.find(row => row.scenarioId === recorded.scenarioId),
      },
      historicalV2: { provider: recorded, measured: historical },
    }, null, 2));
    if (cases.some(row => !row.exactFindingMatch || !row.exactStateMatch || !row.verdictAgreement)) process.exitCode = 1;
    return;
  }

  const key = process.env.SERV_API_KEY?.trim();
  const credits = Number(process.env.SERV_EVAL_VERIFIED_CREDITS_USD);
  const ceiling = Number(budgetAccount() === "expansion" ? process.env.SERV_EXPANSION_MAX_SPEND_USD : process.env.SERV_MAX_SPEND_USD);
  const pipelineOption = process.argv.find(arg => arg.startsWith("--pipeline="))?.slice(11) ?? "v2";
  if (pipelineOption !== "v2" && pipelineOption !== "v2.2" && pipelineOption !== "v3") throw new Error("Unknown pipeline");
  const pipeline: ServPipeline = pipelineOption;
  const versions = pipeline === "v3" ? { promptVersion: PASSAGE_PROMPT_VERSION, schemaVersion: PASSAGE_SCHEMA_VERSION }
    : pipeline === "v2.2" ? { promptVersion: REVISED_PROMPT_VERSION } : {};
  const blockers = [];
  if (process.env.CI === "1" || process.env.CI === "true") blockers.push("CI cannot make metered requests.");
  if (dirty) blockers.push("Commit the evaluation source before running.");
  if (!key) blockers.push("SERV_API_KEY is unavailable.");
  if (!Number.isFinite(credits) || credits <= 0) blockers.push("No actual console credit allowance was verified.");
  if (!Number.isFinite(ceiling) || ceiling <= 0) blockers.push("Set the explicit local USD ceiling.");
  let ledger;
  if (!blockers.length) {
    try {
      ledger = await inspectLocalEvaluationBudget();
      const spend = ledger.spendMicros / 1_000_000;
      if (ledger.account === "legacy" && (ledger.calls < 18 || ledger.spendMicros < 262_480)) {
        blockers.push("The local ledger omits previously recorded attempts or spending.");
      }
      if (ledger.regularRemaining < 1) blockers.push("The local regular allowance is exhausted.");
      if (ceiling <= spend || ceiling - spend > credits + 0.000001) blockers.push("The local ceiling exceeds the verified remaining allowance or has no headroom.");
    } catch {
      blockers.push("The locked local ledger is unavailable or shared mode is configured.");
    }
  }
  if (blockers.length || !key) {
    console.log(JSON.stringify({ ...base, ...versions, mode: "live", status: "blocked", newProviderAttempts: 0, blockers }, null, 2));
    process.exitCode = 2;
    return;
  }

  const selectedId = process.argv.find(arg => arg.startsWith("--case="))?.slice(7);
  const fixtures = selectedId ? evaluationCases.filter(fixture => fixture.id === selectedId) : evaluationCases;
  if (!fixtures.length) throw new Error("Unknown evaluation scenario");
  const runId = randomUUID();
  const rows = [];
  for (const fixture of fixtures) {
    const { events, issues, audit } = await extractWithServ(fixture.input, key, { evaluation: { pipeline, runId } });
    rows.push({ ...score(fixture, events, issues, audit.status === "completed"), provider: audit, issues });
    if (!audit.attempted || audit.httpStatus !== 200 || audit.accounting !== "settled") break;
  }
  const evaluated = rows.filter(({ provider }) => provider.attempted && !provider.cacheHit);
  const latencies = evaluated.flatMap(({ provider }) => provider.latencyMs == null ? [] : [provider.latencyMs]).sort((a, b) => a - b);
  const percentile = (p: number) => latencies.length >= 10 ? latencies[Math.ceil(latencies.length * p) - 1] : null;
  const sum = (pick: (row: typeof evaluated[number]) => number | null | undefined) => {
    const values = evaluated.map(pick).filter((value): value is number => value != null);
    return { total: values.length ? values.reduce((a, b) => a + b, 0) : null, reportedFor: values.length };
  };
  console.log(JSON.stringify({
    ...base, ...versions, mode: "live", runId, pipeline, model: SERV_MODEL, requestedCases: fixtures.length,
    httpSuccessRate: evaluated.length ? evaluated.filter(row => row.provider.httpStatus === 200).length / evaluated.length : null,
    latencyP50Ms: percentile(0.5), latencyP95Ms: percentile(0.95),
    inputTokens: sum(row => row.provider.usage?.inputTokens), outputTokens: sum(row => row.provider.usage?.outputTokens),
    estimatedCostUsd: sum(row => {
      const usage = row.provider.usage;
      return usage?.inputTokens != null && usage.outputTokens != null ? (usage.inputTokens + 6 * usage.outputTokens) / 1_000_000 : null;
    }),
    providerReportedCostUsd: sum(row => row.provider.usage?.reportedCostUsd),
    newProviderAttempts: rows.filter(({ provider }) => provider.attempted).length,
    cacheHits: rows.filter(({ provider }) => provider.cacheHit).length,
    minimumLatencyMs: latencies.length ? Math.min(...latencies) : null,
    maximumLatencyMs: latencies.length ? Math.max(...latencies) : null,
    summary: summarize(evaluated), cases: rows,
  }, null, 2));
  const requiredMatches = fixtures.length === 12 ? 11 : fixtures.length;
  if (evaluated.length !== fixtures.length || evaluated.filter(strictMatch).length < requiredMatches ||
      evaluated.some(row => row.unsafeFalseClear || row.provider.accounting !== "settled")) process.exitCode = 1;
}

if (require.main === module) main().catch(() => {
  console.error("The SERV evaluation could not be completed.");
  process.exitCode = 1;
});
