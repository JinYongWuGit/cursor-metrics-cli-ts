import { loadCursorSession, cursorHeaders, type AuthInfo } from "../auth/session.js";
import type { DailySpendRow, UsageEvent, UsagePayload } from "./types.js";
import { getDurationCutoff } from "../compute/durations.js";

type Logger = (msg: string) => void;

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_EVENT_PAGES = 10;

function makeLogger(verbose: boolean): Logger {
  if (!verbose) return () => {};
  return (msg) => process.stderr.write(`[cursor-usage] ${msg}\n`);
}

function withTimeout(timeoutMs: number, init: RequestInit = {}): RequestInit {
  return { ...init, signal: AbortSignal.timeout(timeoutMs) };
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function normalizeModelName(model: string): string {
  return model === "auto" ? "default" : model;
}

type RequestTotals = { used: number; limit: number; source: string };

function extractBucketTotals(bucket: Record<string, unknown>, source: string): RequestTotals | null {
  const used =
    toNumber(bucket.numRequests) ??
    toNumber(bucket.usedRequests) ??
    toNumber(bucket.requestsUsed) ??
    toNumber(bucket.includedRequestsUsed);

  const limit =
    toNumber(bucket.maxRequestUsage) ??
    toNumber(bucket.maxRequests) ??
    toNumber(bucket.requestLimit) ??
    toNumber(bucket.includedRequestLimit);

  if (used === null && limit === null) return null;
  return { used: used ?? 0, limit: limit ?? 0, source };
}

function pickBestTotals(candidates: RequestTotals[]): RequestTotals | null {
  if (candidates.length === 0) return null;
  const [best] = [...candidates].sort((a, b) => {
    const aScore = Number(a.limit > 0) + Number(a.used > 0);
    const bScore = Number(b.limit > 0) + Number(b.used > 0);
    if (aScore !== bScore) return bScore - aScore;
    if (a.limit !== b.limit) return b.limit - a.limit;
    return b.used - a.used;
  });
  return best ?? null;
}

function extractUsageTotals(usageRaw: unknown, log: Logger): RequestTotals {
  const usage = asRecord(usageRaw);
  if (!usage) return { used: 0, limit: 0, source: "none" };

  const gpt4 = asRecord(usage["gpt-4"]);
  const gpt4Totals = gpt4 ? extractBucketTotals(gpt4, "gpt-4") : null;

  const dynamicCandidates: RequestTotals[] = [];
  const rootTotals = extractBucketTotals(usage, "root");
  if (rootTotals) dynamicCandidates.push(rootTotals);
  for (const [key, value] of Object.entries(usage)) {
    if (key === "gpt-4") continue;
    const bucket = asRecord(value);
    if (!bucket) continue;
    const totals = extractBucketTotals(bucket, key);
    if (totals) dynamicCandidates.push(totals);
  }

  const bestDynamic = pickBestTotals(dynamicCandidates);
  if (!gpt4Totals && !bestDynamic) return { used: 0, limit: 0, source: "none" };
  if (gpt4Totals && !bestDynamic) return gpt4Totals;
  if (!gpt4Totals && bestDynamic) return bestDynamic;

  if (gpt4Totals && bestDynamic) {
    const chooseDynamic =
      bestDynamic.limit > gpt4Totals.limit ||
      (bestDynamic.limit === gpt4Totals.limit && bestDynamic.used > gpt4Totals.used);
    const selected = chooseDynamic ? bestDynamic : gpt4Totals;
    log(`Using usage bucket: ${selected.source} (${selected.used}/${selected.limit})`);
    return selected;
  }
  return { used: 0, limit: 0, source: "none" };
}

type SetupCache = {
  isTeamMember: boolean;
  teamId?: number;
  maxRequestUsage: number;
  onDemandEnabled: boolean;
};

function parseUsageSummaryMonthlyUsage(summaryRaw: unknown): {
  usedDollars: number;
  limitDollars: number;
  resetsAt: string | null;
  enabled: boolean;
} | null {
  const summary = asRecord(summaryRaw);
  if (!summary) return null;

  const individualUsage = asRecord(summary.individualUsage);
  const overall = individualUsage ? asRecord(individualUsage.overall) : null;
  if (!overall) return null;

  const usedCents = toNumber(overall.used);
  const limitCents = toNumber(overall.limit);
  if (usedCents === null || limitCents === null) return null;

  const enabled = Boolean(overall.enabled);
  const resetsAt = typeof summary.billingCycleEnd === "string" ? summary.billingCycleEnd : null;
  return { usedDollars: usedCents / 100, limitDollars: limitCents / 100, resetsAt, enabled };
}

async function ensureSetup(
  auth: AuthInfo,
  headers: Record<string, string>,
  timeoutMs: number,
  log: Logger,
): Promise<SetupCache | null> {
  const [stripeRes, usageRes] = await Promise.all([
    fetch("https://cursor.com/api/auth/stripe", withTimeout(timeoutMs, { headers })),
    fetch(`https://cursor.com/api/usage?user=${auth.userId}`, withTimeout(timeoutMs, { headers })),
  ]);

  const stripe = stripeRes.ok ? await stripeRes.json() : null;
  const usage = usageRes.ok ? await usageRes.json() : null;
  const totals = extractUsageTotals(usage, log);

  const isTeamMember = Boolean(stripe?.isTeamMember && stripe?.teamId);
  return {
    isTeamMember,
    teamId: stripe?.teamId,
    maxRequestUsage: totals.limit > 0 ? totals.limit : totals.used,
    onDemandEnabled: Boolean(stripe?.isOnBillableAuto),
  };
}

function extractTeamUsedRequests(member: Record<string, unknown>): number {
  return (
    toNumber(member.includedRequestsUsed) ??
    toNumber(member.numRequests) ??
    toNumber(member.requestsUsed) ??
    toNumber(member.fastPremiumRequests) ??
    0
  );
}

function extractTeamRequestLimit(member: Record<string, unknown>, fallbackLimit: number): number {
  return (toNumber(member.includedRequestLimit) ?? toNumber(member.maxRequestUsage) ?? fallbackLimit);
}

async function resolveDashboardUserId(
  auth: AuthInfo,
  headers: Record<string, string>,
  timeoutMs: number,
  setup: SetupCache,
  log: Logger,
): Promise<number | null> {
  const directUserId = toNumber(auth.userId);
  if (directUserId !== null) return directUserId;
  if (!setup.isTeamMember || !setup.teamId) return null;

  const res = await fetch("https://cursor.com/api/dashboard/get-team-spend", withTimeout(timeoutMs, {
    method: "POST",
    headers,
    body: JSON.stringify({ teamId: setup.teamId }),
  }));
  if (!res.ok) return null;
  const data = await res.json();
  const members: unknown[] = Array.isArray(data.teamMemberSpend) ? data.teamMemberSpend : [];
  for (const member of members) {
    const record = asRecord(member);
    if (!record) continue;
    const memberEmail = typeof record.email === "string" ? record.email : null;
    const memberAuthId = typeof record.authId === "string" ? record.authId : null;
    const memberUserId = toNumber(record.userId);
    if (memberUserId === null) continue;

    if (
      (auth.email && memberEmail === auth.email) ||
      (memberAuthId && memberAuthId === auth.userId) ||
      String(record.userId) === auth.userId
    ) {
      return memberUserId;
    }
  }
  log("Could not resolve dashboard user id from team spend");
  return null;
}

function parseEventKind(kind: string): UsageEvent["kind"] {
  if (kind === "USAGE_EVENT_KIND_USAGE_BASED") return "On-Demand";
  if (kind === "USAGE_EVENT_KIND_ERRORED_NOT_CHARGED") return "Errored";
  if (kind === "USAGE_EVENT_KIND_ABORTED_NOT_CHARGED") return "Aborted";
  return "Included";
}

export async function fetchUsageEvents(opts: {
  dbPath?: string | null;
  timeoutMs?: number | null;
  verbose?: boolean;
  maxEventPages?: number | null;
}): Promise<UsageEvent[] | null> {
  const log = makeLogger(Boolean(opts.verbose));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxPages = opts.maxEventPages ?? DEFAULT_MAX_EVENT_PAGES;

  const auth = loadCursorSession({ dbPath: opts.dbPath });
  if (!auth) return null;

  const headers = cursorHeaders(auth.sessionToken);
  const setup = await ensureSetup(auth, headers, timeoutMs, log);
  const teamId = setup?.teamId ?? 0;

  const endDate = Date.now();
  const startDate = endDate - 31 * 86_400_000;
  const pageSize = 500;

  let page = 1;
  const allEvents: UsageEvent[] = [];

  while (page <= maxPages) {
    const res = await fetch("https://cursor.com/api/dashboard/get-filtered-usage-events", withTimeout(timeoutMs, {
      method: "POST",
      headers,
      body: JSON.stringify({
        teamId,
        startDate: String(startDate),
        endDate: String(endDate),
        page,
        pageSize,
      }),
    }));
    if (!res.ok) break;
    const data = await res.json();
    const dataRecord = asRecord(data) ?? {};
    const events: unknown[] = Array.isArray(dataRecord.usageEventsDisplay) ? dataRecord.usageEventsDisplay : [];

    for (const event of events) {
      const e = asRecord(event) ?? {};
      const tok = asRecord(e.tokenUsage) ?? {};
      const totalTokens =
        (toNumber(tok.inputTokens) ?? 0) +
        (toNumber(tok.outputTokens) ?? 0) +
        (toNumber(tok.cacheWriteTokens) ?? 0) +
        (toNumber(tok.cacheReadTokens) ?? 0);

      const requests = toNumber(e.numRequests) ?? 1;
      const totalCents = toNumber(tok.totalCents);
      const spendCents = Math.round(toNumber(e.chargedCents) ?? totalCents ?? toNumber(e.requestsCosts) ?? 0);

      allEvents.push({
        timestamp: toNumber(e.timestamp) ?? 0,
        model: typeof e.model === "string" ? normalizeModelName(e.model) : "unknown",
        kind: parseEventKind(typeof e.kind === "string" ? e.kind : ""),
        totalTokens,
        requests,
        spendCents,
        maxMode: Boolean(e.maxMode),
      });
    }

    if (events.length < pageSize) break;
    page++;
  }

  // newest-first is most useful for CLI
  allEvents.sort((a, b) => b.timestamp - a.timestamp);
  return allEvents;
}

export async function fetchDailySpendByCategory(opts: {
  dbPath?: string | null;
  timeoutMs?: number | null;
  verbose?: boolean;
}): Promise<DailySpendRow[]> {
  const log = makeLogger(Boolean(opts.verbose));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const auth = loadCursorSession({ dbPath: opts.dbPath });
  if (!auth) return [];
  const headers = cursorHeaders(auth.sessionToken);
  const setup = await ensureSetup(auth, headers, timeoutMs, log);
  if (!setup?.isTeamMember || !setup.teamId) return [];

  const dashboardUserId = await resolveDashboardUserId(auth, headers, timeoutMs, setup, log);
  if (dashboardUserId === null) return [];

  const periodEndMs = Date.now();
  const periodStartMs = periodEndMs - 31 * 86_400_000;

  const res = await fetch("https://cursor.com/api/dashboard/get-daily-spend-by-category", withTimeout(timeoutMs, {
    method: "POST",
    headers,
    body: JSON.stringify({
      teamId: setup.teamId,
      userId: dashboardUserId,
      periodStartMs,
      periodEndMs,
      groupBy: 1,
      spendType: 3,
    }),
  }));

  if (!res.ok) return [];
  const data = await res.json();
  const rows: unknown[] = Array.isArray(data.dailySpend) ? data.dailySpend : [];

  const out: DailySpendRow[] = [];
  for (const row of rows) {
    const r = asRecord(row);
    if (!r) continue;
    const day = toNumber(r.day);
    const categoryRaw = typeof r.category === "string" ? r.category : null;
    const category = categoryRaw ? normalizeModelName(categoryRaw) : null;
    const spendCents = toNumber(r.spendCents);
    const totalTokens = toNumber(r.totalTokens) ?? 0;
    if (day === null || !category || spendCents === null) continue;
    out.push({ day, category, spendCents, totalTokens });
  }
  return out;
}

async function fetchSoloUsage(
  auth: AuthInfo,
  headers: Record<string, string>,
  timeoutMs: number,
  log: Logger,
  setup: SetupCache,
): Promise<UsagePayload | null> {
  const res = await fetch(`https://cursor.com/api/usage?user=${auth.userId}`, withTimeout(timeoutMs, { headers }));
  if (!res.ok) return null;
  const usage = await res.json();
  const totals = extractUsageTotals(usage, log);
  const resetsAt = usage.startOfMonth ? nextMonth(usage.startOfMonth) : null;

  return {
    includedRequests: { used: totals.used, limit: totals.limit },
    onDemand: setup.onDemandEnabled
      ? { state: "limited", spendDollars: 0, limitDollars: 0 }
      : { state: "disabled", spendDollars: 0, limitDollars: null },
    resetsAt,
  };
}

function nextMonth(iso: string): string {
  const d = new Date(iso);
  d.setMonth(d.getMonth() + 1);
  return d.toISOString();
}

async function fetchTeamUsage(
  auth: AuthInfo,
  headers: Record<string, string>,
  timeoutMs: number,
  log: Logger,
  setup: SetupCache,
): Promise<UsagePayload | null> {
  const [teamSpendRes, usageRes, usageSummaryRes] = await Promise.all([
    fetch("https://cursor.com/api/dashboard/get-team-spend", withTimeout(timeoutMs, {
      method: "POST",
      headers,
      body: JSON.stringify({ teamId: setup.teamId }),
    })),
    fetch(`https://cursor.com/api/usage?user=${auth.userId}`, withTimeout(timeoutMs, { headers })),
    fetch(`https://cursor.com/api/usage-summary?teamId=${setup.teamId}`, withTimeout(timeoutMs, { headers })),
  ]);
  if (!teamSpendRes.ok) return null;

  let usageTotals: RequestTotals | null = null;
  if (usageRes.ok) {
    const usage = await usageRes.json();
    usageTotals = extractUsageTotals(usage, log);
  }

  const data = await teamSpendRes.json();
  const dataRecord = asRecord(data) ?? {};
  const members: unknown[] = Array.isArray(dataRecord.teamMemberSpend) ? dataRecord.teamMemberSpend : [];
  const me = members.find((member) => {
    const record = asRecord(member);
    return record && (record.email === auth.email || String(record.userId) === auth.userId);
  });
  if (!me) return null;
  const meRecord = asRecord(me) ?? {};

  const nextCycleStart = toNumber(dataRecord.nextCycleStart);
  const resetsAt = nextCycleStart !== null ? new Date(nextCycleStart).toISOString() : null;

  const memberUsed = extractTeamUsedRequests(meRecord);
  const memberLimit = extractTeamRequestLimit(meRecord, setup.maxRequestUsage);

  const used = usageTotals && usageTotals.used > 0 ? usageTotals.used : memberUsed;
  const limit = usageTotals && usageTotals.limit > 0 ? usageTotals.limit : memberLimit;

  const spendCents = toNumber(meRecord.spendCents) ?? 0;
  const spendDollars = spendCents / 100;
  const hardLimit = toNumber(meRecord.hardLimitOverrideDollars);
  const onDemandState = !setup.onDemandEnabled
    ? "disabled"
    : hardLimit !== null && hardLimit > 0
      ? "limited"
      : "unlimited";
  const limitDollars = onDemandState === "limited" ? hardLimit : null;

  let monthlyUsage: ReturnType<typeof parseUsageSummaryMonthlyUsage> | null = null;
  if (usageSummaryRes.ok) {
    const summaryJson = await usageSummaryRes.json();
    monthlyUsage = parseUsageSummaryMonthlyUsage(summaryJson);
  }

  return {
    includedRequests: { used, limit },
    onDemand: {
      state: monthlyUsage && monthlyUsage.enabled ? "limited" : onDemandState,
      spendDollars: monthlyUsage && monthlyUsage.enabled ? monthlyUsage.usedDollars : spendDollars,
      limitDollars: monthlyUsage && monthlyUsage.enabled ? monthlyUsage.limitDollars : limitDollars,
      label: monthlyUsage && monthlyUsage.enabled ? "Monthly usage" : undefined,
      footer: monthlyUsage && monthlyUsage.enabled ? "Included total usage (dashboard)" : undefined,
    },
    resetsAt: monthlyUsage?.resetsAt ?? resetsAt,
  };
}

function isOnDemandVisible(onDemand: UsagePayload["onDemand"]): boolean {
  return onDemand.state !== "disabled";
}

function deriveIncludedSpendFromEvents(data: UsagePayload, events: UsageEvent[]): UsagePayload {
  // Align with the extension's behavior: for team accounts, included requests may be 0/0,
  // but events + monthly usage can derive included spend vs total spend.
  const totalDollars = data.onDemand.spendDollars;
  if (!Number.isFinite(totalDollars) || totalDollars <= 0) return data;
  if (!events || events.length === 0) return data;

  const cutoff = getDurationCutoff("billingCycle", data.resetsAt, Date.now());
  let includedSpendCents = 0;
  for (const e of events) {
    if (e.timestamp < cutoff) continue;
    if (e.kind === "Included") includedSpendCents += e.spendCents;
  }
  const includedDollars = includedSpendCents / 100;
  if (!Number.isFinite(includedDollars) || includedDollars <= 0) return data;

  // Keep invariant: includedDollars <= totalDollars (rounding + attribution differences can invert it slightly).
  return { ...data, includedSpend: { includedDollars: Math.min(includedDollars, totalDollars), totalDollars } };
}

export async function fetchUsageData(opts: {
  dbPath?: string | null;
  timeoutMs?: number | null;
  verbose?: boolean;
  maxEventPages?: number | null;
  includeEventsForSpendDerivation: boolean;
}): Promise<{ data: UsagePayload | null; events?: UsageEvent[] }> {
  const log = makeLogger(Boolean(opts.verbose));
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const auth = loadCursorSession({ dbPath: opts.dbPath });
  if (!auth) return { data: null };

  const headers = cursorHeaders(auth.sessionToken);
  const setup = await ensureSetup(auth, headers, timeoutMs, log);
  if (!setup) return { data: null };

  const baseData = setup.isTeamMember
    ? await fetchTeamUsage(auth, headers, timeoutMs, log, setup)
    : await fetchSoloUsage(auth, headers, timeoutMs, log, setup);

  if (!baseData) return { data: null };

  if (!opts.includeEventsForSpendDerivation) return { data: baseData };

  const events = await fetchUsageEvents({
    dbPath: opts.dbPath,
    timeoutMs,
    verbose: Boolean(opts.verbose),
    maxEventPages: opts.maxEventPages,
  });
  if (!events || events.length === 0) return { data: baseData, events: [] };

  const derived = deriveIncludedSpendFromEvents(baseData, events);
  return { data: derived, events };
}

