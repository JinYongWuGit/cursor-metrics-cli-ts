import type { DailySpendRow, UsageEvent } from "../cursor/types.js";
import { getDurationCutoff, type UsageDuration } from "./durations.js";

export type ModelAggregate = {
  model: string;
  totalTokens: number;
  requests: number;
  spendCents: number;
};

export type ModelBreakdownSortBy = "model" | "requests" | "tokens" | "spend";
export type SortOrder = "asc" | "desc";

function compareStrings(a: string, b: string): number {
  return a.localeCompare(b, "en-US");
}

function compareNumbers(a: number, b: number): number {
  return a - b;
}

function sortRows(rows: ModelAggregate[], sortBy: ModelBreakdownSortBy, sortOrder: SortOrder): ModelAggregate[] {
  const direction = sortOrder === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sortBy === "model") {
      const byName = compareStrings(a.model, b.model);
      return byName === 0 ? 0 : byName * direction;
    }

    const metricDiff = sortBy === "requests"
      ? compareNumbers(a.requests, b.requests)
      : sortBy === "spend"
        ? compareNumbers(a.spendCents, b.spendCents)
        : compareNumbers(a.totalTokens, b.totalTokens);

    if (metricDiff !== 0) return metricDiff * direction;
    return compareStrings(a.model, b.model);
  });
}

export function aggregateSpendByCategory(
  rows: DailySpendRow[],
  duration: UsageDuration,
  resetAtIso: string | null,
  now = Date.now(),
): Map<string, number> {
  const cutoff = getDurationCutoff(duration, resetAtIso, now);
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (row.day < cutoff) continue;
    totals.set(row.category, (totals.get(row.category) ?? 0) + row.spendCents);
  }
  return totals;
}

export function aggregateByModel(
  events: UsageEvent[],
  spendRows: DailySpendRow[],
  duration: UsageDuration,
  resetAtIso: string | null,
  now = Date.now(),
  sortBy: ModelBreakdownSortBy | null = null,
  sortOrder: SortOrder | null = null,
): ModelAggregate[] {
  const cutoff = getDurationCutoff(duration, resetAtIso, now);
  const spendByCategory = aggregateSpendByCategory(spendRows, duration, resetAtIso, now);
  const modelMap = new Map<string, { totalTokens: number; requests: number; spendCents: number }>();

  for (const event of events) {
    if (event.timestamp < cutoff) continue;
    const entry = modelMap.get(event.model) ?? { totalTokens: 0, requests: 0, spendCents: 0 };
    entry.totalTokens += event.totalTokens;
    entry.requests += event.requests;
    entry.spendCents += event.spendCents;
    modelMap.set(event.model, entry);
  }

  const rows = [...modelMap.entries()].map(([model, totals]) => ({
    model,
    totalTokens: totals.totalTokens,
    requests: totals.requests,
    spendCents: totals.spendCents > 0 ? totals.spendCents : (spendByCategory.get(model) ?? 0),
  }));

  return sortRows(rows, sortBy ?? "tokens", sortOrder ?? "desc");
}

export function filterZeroTokenModels(rows: ModelAggregate[], excludeZeroTokenModels: boolean): ModelAggregate[] {
  if (!excludeZeroTokenModels) return rows;
  return rows.filter((r) => r.totalTokens > 0);
}

