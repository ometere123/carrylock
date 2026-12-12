import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { GraphReview } from "./graph-client";
import type { ServResult } from "./serv";

const DEFAULT_TOTAL_CALLS = 20;
const RESERVED_CALLS = 5;
const DEFAULT_HOURLY_PER_CLIENT = 3;
const DEFAULT_MAX_SPEND_USD = 1;
const BASELINE_CALLS = 18;
const BASELINE_MICROS = 262_480;
const HOUR_MS = 3_600_000;
const PENDING_MS = 75_000;
const LOCK_TIMEOUT_MS = 3_000;
const LEGACY_REDIS_KEY = "carrylock:serv-budget:v1";
const EXPANSION_REDIS_KEY = "carrylock:serv-budget:expansion:v1";
const GRAPH_BUDGET_MODEL = "CarryLock Graph Sharding";

type Pending = { id: string; expires: number; reservedMicros: number; callUnits?: number };
type CallRecord = {
  sequence: number;
  reservationId: string;
  at: string;
  requestedModel: string;
  estimatedConservativeUsd: number;
  status: string;
  httpStatus?: number | null;
  returnedModel?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  latencyMs?: number | null;
  estimatedListUsd?: number | null;
  reportedUsd?: number | null;
  callUnits?: number;
  accounting?: "settled" | "bounded" | "unconfirmed";
  providerRunIds?: string[];
  providerChargeUpperMicros?: number;
  providerChargeVerifiedAt?: string;
};
type CacheEntry = { expires: number } & ({ sealed: string } | { result: ServResult });
type Ledger = {
  version: 1;
  calls: number;
  spendMicros: number;
  clients: Record<string, number[]>;
  pending: Record<string, Pending>;
  cache: Record<string, CacheEntry>;
  records: CallRecord[];
};

type BudgetOutcome<T> =
  | { kind: "cached"; result: T }
  | { kind: "blocked"; reason: string; unavailable?: true }
  | { kind: "allowed"; reservation: Pending };

function nonnegativeInteger(input: unknown): input is number {
  return typeof input === "number" && Number.isSafeInteger(input) && input >= 0;
}

function configuredNumber(value: string | undefined, fallback: number) {
  if (!value?.trim()) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function budgetAccount(): "legacy" | "expansion" {
  const account = process.env.SERV_BUDGET_ACCOUNT?.trim() || "legacy";
  if (account === "legacy" || account === "expansion") return account;
  throw new Error("Unknown SERV budget account.");
}

function totalCallLimit(shared: boolean) {
  return Math.floor(budgetAccount() === "expansion"
    ? configuredNumber(process.env.SERV_EXPANSION_MAX_CALLS, 0)
    : shared ? configuredNumber(process.env.SERV_SHARED_MAX_CALLS, 0)
      : configuredNumber(process.env.SERV_DEV_MAX_CALLS, DEFAULT_TOTAL_CALLS));
}

function spendLimitUsd() {
  return budgetAccount() === "expansion"
    ? configuredNumber(process.env.SERV_EXPANSION_MAX_SPEND_USD, 0)
    : configuredNumber(process.env.SERV_MAX_SPEND_USD, DEFAULT_MAX_SPEND_USD);
}

function initialLedger(shared: boolean): Ledger {
  if (budgetAccount() === "expansion") {
    return { version: 1, calls: 0, spendMicros: 0, clients: {}, pending: {}, cache: {}, records: [] };
  }
  const calls = Math.max(shared ? BASELINE_CALLS : 0, Math.ceil(configuredNumber(process.env.SERV_BUDGET_USED_CALLS, BASELINE_CALLS)));
  const spendMicros = Math.max(shared ? BASELINE_MICROS : 0,
    Math.ceil(configuredNumber(process.env.SERV_BUDGET_USED_USD, BASELINE_MICROS / 1_000_000) * 1_000_000));
  return { version: 1, calls, spendMicros, clients: {}, pending: {}, cache: {}, records: [] };
}

function readLedger(raw: string | null, shared = false): Ledger {
  const baseline = initialLedger(shared);
  if (raw === null) return baseline;
  const ledger = JSON.parse(raw) as Partial<Ledger>;
  if (ledger.version !== 1 || !nonnegativeInteger(ledger.calls) || !nonnegativeInteger(ledger.spendMicros) ||
      !ledger.clients || !ledger.pending || !ledger.cache) {
    throw new Error("Unexpected SERV ledger format.");
  }
  return {
    version: 1,
    calls: Math.max(ledger.calls, baseline.calls),
    spendMicros: Math.max(ledger.spendMicros, baseline.spendMicros),
    clients: ledger.clients,
    pending: ledger.pending,
    cache: ledger.cache,
    records: ledger.records ?? [],
  };
}

function redisConfig() {
  const expansion = budgetAccount() === "expansion";
  const address = (expansion ? process.env.SERV_EXPANSION_REDIS_URL : process.env.SERV_BUDGET_REDIS_URL)?.trim();
  const token = (expansion ? process.env.SERV_EXPANSION_REDIS_TOKEN : process.env.SERV_BUDGET_REDIS_TOKEN)?.trim();
  if (!address || !token) return null;
  const legacyKey = process.env.SERV_BUDGET_REDIS_KEY?.trim() || LEGACY_REDIS_KEY;
  if (legacyKey === EXPANSION_REDIS_KEY) throw new Error("The legacy and expansion ledger keys must be distinct.");
  const url = new URL(address);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Invalid SERV budget store URL.");
  return { url, token, ledgerKey: expansion ? EXPANSION_REDIS_KEY : legacyKey };
}

async function withRedisLedger<T>(
  config: NonNullable<ReturnType<typeof redisConfig>>,
  operation: (ledger: Ledger) => T,
): Promise<T> {
  const { ledgerKey } = config;
  const lockKey = ledgerKey + ":lock";
  const token = randomUUID();

  async function command(command: string[]): Promise<string | number | null> {
    const response = await fetch(config.url, {
      method: "POST",
      headers: { Authorization: "Bearer " + config.token, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) throw new Error("SERV budget store unavailable.");
    const data = await response.json() as { result?: string | number | null; error?: unknown };
    if (data.error || data.result === undefined) throw new Error("SERV budget command failed.");
    return data.result;
  }

  const started = Date.now();
  for (;;) {
    if (await command(["SET", lockKey, token, "NX", "PX", "20000"]) === "OK") break;
    if (Date.now() - started >= LOCK_TIMEOUT_MS) throw new Error("SERV budget lock unavailable.");
    await delay(60);
  }

  try {
    const raw = await command(["GET", ledgerKey]);
    if (raw !== null && typeof raw !== "string") throw new Error("Unexpected SERV ledger response.");
    const ledger = readLedger(raw, true);
    const result = operation(ledger);
    const save = await command([
      "EVAL",
      "if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end redis.call('set', KEYS[2], ARGV[2]) return 1",
      "2", lockKey, ledgerKey, token, JSON.stringify(ledger),
    ]);
    if (save !== 1) throw new Error("SERV budget changed while locked.");
    return result;
  } finally {
    await command([
      "EVAL",
      "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
      "1", lockKey, token,
    ]).catch(() => undefined);
  }
}

function missingFile(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

async function withLocalLedger<T>(operation: (ledger: Ledger) => T): Promise<T> {
  const legacyPath = resolve(/* turbopackIgnore: true */ process.env.SERV_BUDGET_LEDGER_PATH || ".carrylock/serv-ledger.json");
  const expansionPath = resolve(/* turbopackIgnore: true */ process.env.SERV_EXPANSION_LEDGER_PATH || ".carrylock/serv-expansion-ledger.json");
  const ledgerPath = budgetAccount() === "expansion" ? expansionPath : legacyPath;
  const pathKey = (path: string) => process.platform === "win32" ? path.toLowerCase() : path;
  if (pathKey(expansionPath) === pathKey(legacyPath)) throw new Error("The legacy and expansion ledger paths must be distinct.");
  const lockPath = ledgerPath + ".lock";
  const ledgerDirectory = dirname(ledgerPath);
  await mkdir(/* turbopackIgnore: true */ ledgerDirectory, { recursive: true });
  const started = Date.now();
  for (;;) {
    try {
      const lock = await open(/* turbopackIgnore: true */ lockPath, "wx", 0o600);
      await lock.close();
      break;
    } catch (error) {
      if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "EEXIST") throw error;
      if (Date.now() - started >= LOCK_TIMEOUT_MS) throw new Error("SERV budget lock unavailable.");
      await delay(40);
    }
  }

  const tempPath = ledgerPath + "." + randomUUID() + ".tmp";
  try {
    const raw = await readFile(/* turbopackIgnore: true */ ledgerPath, "utf8").catch((error) => {
      if (missingFile(error)) return null;
      throw error;
    });
    const ledger = readLedger(raw);
    const result = operation(ledger);
    await writeFile(/* turbopackIgnore: true */ tempPath, JSON.stringify(ledger), { mode: 0o600, flag: "wx" });
    await rename(/* turbopackIgnore: true */ tempPath, /* turbopackIgnore: true */ ledgerPath);
    return result;
  } finally {
    await rm(/* turbopackIgnore: true */ tempPath, { force: true }).catch(() => undefined);
    await rm(/* turbopackIgnore: true */ lockPath, { force: true }).catch(() => undefined);
  }
}

async function withLedger<T>(operation: (ledger: Ledger) => T): Promise<T> {
  const config = redisConfig();
  if (config) return withRedisLedger(config, operation);
  if (process.env.VERCEL === "1") throw new Error("A shared SERV budget store is required on Vercel.");
  return withLocalLedger(operation);
}

export function canEnforceLiveBudget(): boolean {
  try {
    const shared = redisConfig() !== null;
    if (budgetAccount() === "expansion") {
      return (shared || process.env.VERCEL !== "1") && totalCallLimit(shared) > RESERVED_CALLS && spendLimitUsd() > 0;
    }
    if (shared) return totalCallLimit(true) > 0;
    return process.env.VERCEL !== "1";
  } catch {
    return false;
  }
}

export async function inspectLocalEvaluationBudget() {
  if (process.env.VERCEL === "1" || redisConfig()) throw new Error("Local evaluation requires the locked local ledger.");
  return withLocalLedger(ledger => ({
    account: budgetAccount(),
    calls: ledger.calls,
    spendMicros: ledger.spendMicros,
    regularRemaining: Math.max(0, totalCallLimit(false) - RESERVED_CALLS - ledger.calls),
  }));
}

export function budgetClient(request?: Request): string {
  const forwarded = process.env.VERCEL === "1" ? request?.headers.get("x-vercel-forwarded-for") : null;
  const address = forwarded?.split(",")[0].trim();
  if (address && isIP(address)) {
    return createHash("sha256").update(address).digest("hex");
  }
  return process.env.VERCEL === "1" ? "shared-unknown-web-client" : "local-client";
}

export function reservedDemoAuthorized(request: Request): boolean {
  const expected = process.env.SERV_FINAL_DEMO_TOKEN?.trim();
  const received = request.headers.get("x-carrylock-final-demo");
  if (!expected || expected.length < 24 || !received) {
    return process.env.VERCEL !== "1" && process.env.SERV_FINAL_DEMO_LOCAL === "1";
  }
  const secret = Buffer.from(expected);
  const supplied = Buffer.from(received);
  return secret.length === supplied.length && timingSafeEqual(secret, supplied);
}

function cacheCipherKey(apiKey: string): Buffer {
  return createHash("sha256").update("carrylock-cache-v1\u0000").update(apiKey).digest();
}

function sealCache(result: ServResult | GraphReview, hash: string, apiKey: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", cacheCipherKey(apiKey), iv);
  cipher.setAAD(Buffer.from(hash));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(result), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

function openCache(sealed: string, hash: string, apiKey: string): unknown {
  const payload = Buffer.from(sealed, "base64");
  const decipher = createDecipheriv("aes-256-gcm", cacheCipherKey(apiKey), payload.subarray(0, 12));
  decipher.setAAD(Buffer.from(hash));
  decipher.setAuthTag(payload.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8")) as ServResult;
}


function cleanUp(ledger: Ledger, now: number) {
  for (const [key, calls] of Object.entries(ledger.clients)) {
    const active = calls.filter((timestamp) => timestamp > now - HOUR_MS);
    if (active.length) ledger.clients[key] = active;
    else delete ledger.clients[key];
  }
  for (const [key, entry] of Object.entries(ledger.cache)) {
    if (entry.expires <= now) delete ledger.cache[key];
  }
  // Unsettled calls keep both the spend reservation and the duplicate fence.
}

async function reserveCall<T>(
  hash: string,
  client: string,
  finalDemo: boolean,
  reservedMicros: number,
  model: string,
  apiKey: string,
  callUnits: number,
  readCache: (value: unknown) => T,
): Promise<BudgetOutcome<T>> {
  try {
    if (!Number.isSafeInteger(callUnits) || callUnits < 1 || !nonnegativeInteger(reservedMicros) || reservedMicros === 0) {
      throw new Error("Invalid SERV reservation.");
    }
    return await withLedger((ledger) => {
      const now = Date.now();
      cleanUp(ledger, now);
      const cached = ledger.cache[hash];
      if (cached) {
        if ("sealed" in cached) return { kind: "cached", result: readCache(openCache(cached.sealed, hash, apiKey)) };
        // Existing pre-encryption synthetic evidence can be reused without a new billable call.
        ledger.cache[hash] = { expires: cached.expires, sealed: sealCache(cached.result, hash, apiKey) };
        return { kind: "cached", result: readCache(cached.result) };
      }
      if (ledger.pending[hash]) return {
        kind: "blocked", unavailable: ledger.pending[hash].expires <= now ? true : undefined,
        reason: ledger.pending[hash].expires > now
          ? "An identical extraction is already in progress."
          : "An identical request has unresolved accounting. No provider retry was sent.",
      };
      const shared = redisConfig() !== null;
      const totalCalls = totalCallLimit(shared);
      const callLimit = finalDemo ? totalCalls : Math.max(0, totalCalls - RESERVED_CALLS);
      if (ledger.calls + callUnits > callLimit) {
        return { kind: "blocked", reason: finalDemo
          ? "The total SERV request budget has been reached."
          : "The regular SERV request budget is spent. Remaining requests are reserved for the final demo." };
      }
      const clientCalls = ledger.clients[client] ?? [];
      const hourlyLimit = Math.floor(configuredNumber(process.env.SERV_LIVE_MAX_PER_HOUR, DEFAULT_HOURLY_PER_CLIENT));
      if (clientCalls.length >= hourlyLimit) {
        return { kind: "blocked", reason: "This client has reached its limit of " + hourlyLimit + " live requests in one hour." };
      }
      const spendLimit = spendLimitUsd() * 1_000_000;
      if (ledger.spendMicros + reservedMicros > spendLimit) {
        return { kind: "blocked", reason: "The SERV spending budget does not have capacity for this request." };
      }

      const reservation = {
        id: randomUUID(), reservedMicros, expires: now + PENDING_MS,
        ...(callUnits === 1 ? {} : { callUnits }),
      };
      ledger.pending[hash] = reservation;
      ledger.calls += callUnits;
      ledger.spendMicros += reservedMicros;
      ledger.clients[client] = [...clientCalls, now];
      ledger.records.push({
        sequence: Math.max((ledger.records.at(-1)?.sequence ?? 0) + 1, ledger.calls),
        reservationId: reservation.id,
        at: new Date(now).toISOString(),
        requestedModel: model,
        estimatedConservativeUsd: reservedMicros / 1_000_000,
        status: "reserved",
        ...(callUnits === 1 ? {} : { callUnits }),
      });
      return { kind: "allowed", reservation };
    });
  } catch {
    return { kind: "blocked", unavailable: true, reason: "The shared SERV budget could not be confirmed. No provider request was sent." };
  }
}

export function reserveServCall(
  hash: string, client: string, finalDemo: boolean, reservedMicros: number, model: string, apiKey: string,
) {
  return reserveCall(hash, client, finalDemo, reservedMicros, model, apiKey, 1, value => {
    if (!value || typeof value !== "object" || !("audit" in value)) throw new Error("Invalid cached SERV extraction.");
    return value as ServResult;
  });
}

export function reserveGraphCall(
  hash: string, client: string, finalDemo: boolean, reservedMicros: number, apiKey: string, callUnits = 2,
) {
  return reserveCall(hash, client, finalDemo, reservedMicros, GRAPH_BUDGET_MODEL, apiKey, callUnits, value => {
    const result = value as GraphReview;
    if (result?.source?.mode !== "graph" || !result.source.graph.executions.length) {
      throw new Error("Invalid cached graph execution.");
    }
    return result;
  });
}

export async function settleGraphCall(
  hash: string, reservation: Pending, result: GraphReview, apiKey: string,
  billing: { costMicros: number | null; callUnits: number | null; bounded?: boolean },
) {
  if (result.source.mode === "graph_test_double" ||
      (billing.costMicros !== null && !nonnegativeInteger(billing.costMicros)) ||
      (billing.callUnits !== null && !nonnegativeInteger(billing.callUnits)) ||
      (billing.bounded && (result.source.mode !== "graph" || billing.costMicros !== null || billing.callUnits !== null))) {
    throw new Error("Invalid graph settlement.");
  }
  await withLedger((ledger) => {
    const pending = ledger.pending[hash];
    if (pending?.id !== reservation.id) throw new Error("Graph reservation is missing or changed.");
    const record = ledger.records.find(entry => entry.reservationId === reservation.id);
    if (!record) throw new Error("Graph reservation record is missing.");
    const settled = billing.costMicros !== null && billing.callUnits !== null;
    const chargedMicros = billing.costMicros ?? pending.reservedMicros;
    const chargedCalls = billing.callUnits ?? pending.callUnits ?? 1;
    ledger.spendMicros += chargedMicros - pending.reservedMicros;
    ledger.calls += chargedCalls - (pending.callUnits ?? 1);
    record.status = result.source.graph.status;
    record.callUnits = chargedCalls;
    record.reportedUsd = billing.costMicros === null ? null : billing.costMicros / 1_000_000;
    record.accounting = settled ? "settled" : billing.bounded ? "bounded" : "unconfirmed";
    if (result.source.graph.executions.length) record.providerRunIds = result.source.graph.executions.map(run => run.executionId);
    if (settled || billing.bounded) delete ledger.pending[hash];
    else ledger.pending[hash] = { ...pending, reservedMicros: chargedMicros, callUnits: chargedCalls };

    if ((settled || billing.bounded) && result.source.mode === "graph") {
      ledger.cache[hash] = { expires: Date.now() + HOUR_MS, sealed: sealCache(result, hash, apiKey) };
    }
  });
}

export async function reconcileLocalComposedCharge(hash: string | null, runIds: string[], upperMicros: number) {
  if (budgetAccount() !== "expansion" || process.env.VERCEL === "1" || redisConfig() ||
      (hash !== null && !/^[a-f0-9]{64}$/.test(hash)) || runIds.length !== 2 || new Set(runIds).size !== 2 ||
      !runIds.every(id => /^[\w-]{1,100}$/.test(id)) || !Number.isSafeInteger(upperMicros) || upperMicros <= 0) {
    throw new Error("Supply the local composed review hash, both provider run IDs and a verified charge bound.");
  }
  return withLocalLedger(ledger => {
    const pending = hash ? ledger.pending[hash] : undefined;
    const sameRuns = (entry: CallRecord) => JSON.stringify(entry.providerRunIds) === JSON.stringify(runIds);
    const record = pending ? ledger.records.find(entry => entry.reservationId === pending.id) :
      ledger.records.find(entry => entry.accounting === "bounded" && sameRuns(entry));
    if (record?.providerChargeUpperMicros === upperMicros && sameRuns(record)) {
      return { spendMicros: ledger.spendMicros, upperMicros };
    }
    const reserved = pending?.reservedMicros ?? Math.round((record?.estimatedConservativeUsd ?? 0) * 1_000_000);
    if (!record || record.providerChargeUpperMicros !== undefined || record.requestedModel !== GRAPH_BUDGET_MODEL ||
        (pending ? record.accounting !== "unconfirmed" || record.status !== "partial" : record.accounting !== "bounded") ||
        (record.providerRunIds && !sameRuns(record)) ||
        ledger.records.some(entry => entry !== record && entry.providerRunIds?.some(id => runIds.includes(id))) ||
        reserved > ledger.spendMicros || upperMicros > reserved) {
      throw new Error("The confirmed provider executions do not match one unsettled composed reservation.");
    }
    ledger.spendMicros -= reserved - upperMicros;
    record.accounting = "bounded";
    record.providerRunIds = runIds;
    record.providerChargeUpperMicros = upperMicros;
    record.providerChargeVerifiedAt = new Date().toISOString();
    // Keep the original request fenced because its result failed review.
    if (hash && pending) ledger.pending[hash] = { ...pending, reservedMicros: upperMicros };
    return { spendMicros: ledger.spendMicros, upperMicros };
  });
}

// Only local evaluation operators can reconcile a completed run against the OpenServ Usage console.
export async function reconcileLocalGraphCharge(runId: string, upperMicros: number, apiKey: string) {
  if (budgetAccount() !== "expansion" || process.env.VERCEL === "1" || redisConfig() ||
      !/^[\w-]{1,100}$/.test(runId) || !nonnegativeInteger(upperMicros) || upperMicros === 0 || !apiKey.trim()) {
    throw new Error("Local expansion graph charge reconciliation requires a provider run ID and a positive verified upper bound.");
  }
  return withLocalLedger(ledger => {
    const bounded = ledger.records.filter(record => record.requestedModel === GRAPH_BUDGET_MODEL && record.accounting === "bounded");
    let matching = bounded.filter(record => record.providerRunIds?.length === 1 && record.providerRunIds[0] === runId);
    if (!matching.length) {
      // Older receipts did not persist run IDs on the ledger record. Recover only an unambiguous match.
      const cachedGraph = Object.entries(ledger.cache).some(([hash, entry]) => {
        if (!("sealed" in entry)) return false;
        try {
          const result = openCache(entry.sealed, hash, apiKey) as GraphReview;
          return result.source?.mode === "graph" && result.source.graph.responsesComplete &&
            result.source.graph.executions.length === 1 && result.source.graph.executions[0].executionId === runId;
        } catch {
          return false;
        }
      });
      if (cachedGraph) matching = bounded.filter(record => !record.providerRunIds);
    }
    if (matching.length !== 1) throw new Error("A single completed graph reservation could not be verified for that run.");
    const [record] = matching;
    const previousMicros = Math.round(record.estimatedConservativeUsd * 1_000_000);
    if (record.providerChargeUpperMicros !== undefined) {
      if (record.providerChargeUpperMicros !== upperMicros) throw new Error("This provider run already has a verified charge bound.");
      return { spendMicros: ledger.spendMicros, upperMicros };
    }
    if (upperMicros > previousMicros || previousMicros > ledger.spendMicros) throw new Error("The observed charge cannot reconcile the booked reservation.");
    ledger.spendMicros -= previousMicros - upperMicros;
    record.providerRunIds = [runId];
    record.providerChargeUpperMicros = upperMicros;
    record.providerChargeVerifiedAt = new Date().toISOString();
    return { spendMicros: ledger.spendMicros, upperMicros };
  });
}

export async function settleServCall(hash: string, reservation: Pending, result: ServResult, apiKey: string) {
  await withLedger((ledger) => {
    if (ledger.pending[hash]?.id !== reservation.id) throw new Error("SERV reservation is missing or changed.");
    delete ledger.pending[hash];
    const { usage } = result.audit;
    const catalogMicros = usage?.inputTokens != null && usage.outputTokens != null
      ? usage.inputTokens + usage.outputTokens * 6
      : null;
    const costMicros = usage?.reportedCostUsd != null ? Math.ceil(usage.reportedCostUsd * 1_000_000) : catalogMicros;
    if (costMicros !== null) ledger.spendMicros += costMicros - reservation.reservedMicros;
    const record = ledger.records.find((entry) => entry.reservationId === reservation.id);
    if (record) {
      record.status = result.audit.status;
      record.httpStatus = result.audit.httpStatus;
      record.returnedModel = result.audit.returnedModel;
      record.inputTokens = usage?.inputTokens ?? null;
      record.outputTokens = usage?.outputTokens ?? null;
      record.latencyMs = result.audit.latencyMs;
      record.estimatedListUsd = catalogMicros === null ? null : catalogMicros / 1_000_000;
      record.reportedUsd = usage?.reportedCostUsd ?? null;
    }
    if (result.audit.status === "completed" || result.audit.status === "partial") {
      ledger.cache[hash] = { expires: Date.now() + HOUR_MS, sealed: sealCache(result, hash, apiKey) };
    }
  });
}
