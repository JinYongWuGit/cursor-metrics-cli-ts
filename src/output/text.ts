import type { UsagePayload, UsageEvent } from "../cursor/types.js";
import type { ModelAggregate } from "../compute/models.js";

function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

function formatDollarsFromCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function onDemandVisible(onDemand: UsagePayload["onDemand"]): boolean {
  return onDemand.state !== "disabled";
}

function formatOnDemandStatus(onDemand: UsagePayload["onDemand"]): string {
  if (onDemand.state === "unlimited") return `$${onDemand.spendDollars.toFixed(2)}`;
  return `$${onDemand.spendDollars.toFixed(2)}/$${(onDemand.limitDollars ?? 0).toFixed(2)}`;
}

export function formatStatusLine(data: UsagePayload, opts: { minimal: boolean }): string {
  const { includedRequests, onDemand, includedSpend } = data;
  const premiumExhausted = includedRequests.used >= includedRequests.limit && includedRequests.limit > 0;

  if (opts.minimal) {
    if (premiumExhausted && onDemandVisible(onDemand)) {
      return formatOnDemandStatus(onDemand);
    }
    if (includedRequests.limit === 0 && includedSpend) {
      return `$${includedSpend.includedDollars.toFixed(2)}/$${includedSpend.totalDollars.toFixed(2)}`;
    }
    return `${includedRequests.used}/${includedRequests.limit}`;
  }

  const includedText = `${includedRequests.used}/${includedRequests.limit}`;
  const includedSpendText = includedSpend
    ? `$${includedSpend.includedDollars.toFixed(2)}/$${includedSpend.totalDollars.toFixed(2)}`
    : null;
  const left = includedRequests.limit === 0 && includedSpendText ? includedSpendText : includedText;

  return onDemandVisible(onDemand) ? `${left} | ${formatOnDemandStatus(onDemand)}` : left;
}

function formatResetDate(iso: string): string {
  const resetDate = new Date(iso);
  const now = new Date();
  const diffMs = resetDate.getTime() - now.getTime();
  const daysLeft = Math.max(0, Math.ceil(diffMs / 86_400_000));
  const formatted = resetDate.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return `in ${daysLeft} day${daysLeft !== 1 ? "s" : ""} on ${formatted}`;
}

export function formatSummaryText(data: UsagePayload): string {
  const { includedRequests, onDemand, resetsAt, includedSpend } = data;
  const lines: string[] = [];

  if (includedSpend) {
    lines.push(`Included spend: $${includedSpend.includedDollars.toFixed(2)} / $${includedSpend.totalDollars.toFixed(2)}`);
  } else {
    const pct = includedRequests.limit > 0 ? Math.round((includedRequests.used / includedRequests.limit) * 100) : 0;
    lines.push(`Included requests: ${includedRequests.used}/${includedRequests.limit} (${pct}%)`);
  }

  if (onDemandVisible(onDemand)) {
    lines.push(`${onDemand.label ?? "On-demand"}: ${formatOnDemandStatus(onDemand)}`);
    if (onDemand.footer) lines.push(`Note: ${onDemand.footer}`);
  }

  if (resetsAt) lines.push(`Resets: ${formatResetDate(resetsAt)}`);
  return lines.join("\n");
}

export function printModelsTable(rows: ModelAggregate[]): void {
  const header = ["MODEL", "REQUESTS", "TOKENS", "SPEND"].join("\t");
  process.stdout.write(header + "\n");
  for (const r of rows) {
    process.stdout.write([r.model, String(Math.round(r.requests)), formatTokens(r.totalTokens), formatDollarsFromCents(r.spendCents)].join("\t") + "\n");
  }
}

function fmtDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "-";
  return new Date(ts).toISOString().replace("T", " ").replace("Z", "");
}

export function printEventsTable(events: UsageEvent[]): void {
  const header = ["DATE", "TYPE", "MODEL", "TOKENS", "REQ", "SPEND", "MAX"].join("\t");
  process.stdout.write(header + "\n");
  for (const e of events) {
    process.stdout.write([
      fmtDate(e.timestamp),
      e.kind,
      e.model,
      formatTokens(e.totalTokens),
      String(Math.round(e.requests)),
      formatDollarsFromCents(e.spendCents),
      e.maxMode ? "MAX" : "",
    ].join("\t") + "\n");
  }
}

