import type { UsageDuration } from "../compute/durations.js";
import type { ModelBreakdownSortBy, SortOrder } from "../compute/models.js";

export type ParsedArgs = {
  help: boolean;
  json: boolean;
  minimal: boolean;
  verbose: boolean;
  duration: UsageDuration | null;
  dbPath: string | null;
  timeoutMs: number | null;
  maxEventPages: number | null;
  sortBy: ModelBreakdownSortBy | null;
  sortOrder: SortOrder | null;
  excludeZeroTokenModels: boolean;
  quotaAwareEventDisplay: boolean;
  limit: number | null;
  filter: "all" | "included" | "ondemand" | null;
  format: "json" | "csv" | null;
  what: "events" | "models" | "all" | null;
};

function takeValue(argv: string[], i: number): [value: string | null, next: number] {
  const cur = argv[i];
  if (!cur) return [null, i + 1];
  const eq = cur.indexOf("=");
  if (eq >= 0) return [cur.slice(eq + 1), i + 1];
  const next = argv[i + 1];
  if (!next || next.startsWith("-")) return [null, i + 1];
  return [next, i + 2];
}

function toNumber(v: string | null): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = {
    help: false,
    json: false,
    minimal: false,
    verbose: false,
    duration: null,
    dbPath: null,
    timeoutMs: null,
    maxEventPages: null,
    sortBy: null,
    sortOrder: null,
    excludeZeroTokenModels: false,
    quotaAwareEventDisplay: true,
    limit: null,
    filter: null,
    format: null,
    what: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("-")) continue;

    if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--json") out.json = true;
    else if (a === "--minimal") out.minimal = true;
    else if (a === "--verbose") out.verbose = true;
    else if (a.startsWith("--duration")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      if (v === "1d" || v === "7d" || v === "30d" || v === "billingCycle") out.duration = v;
    } else if (a.startsWith("--db-path")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      if (v) out.dbPath = v;
    } else if (a.startsWith("--timeout-ms")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      const n = toNumber(v);
      if (n !== null) out.timeoutMs = n;
    } else if (a.startsWith("--max-event-pages")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      const n = toNumber(v);
      if (n !== null) out.maxEventPages = n;
    } else if (a.startsWith("--sort-by")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      if (v === "model" || v === "requests" || v === "tokens" || v === "spend") out.sortBy = v;
    } else if (a.startsWith("--sort-order")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      if (v === "asc" || v === "desc") out.sortOrder = v;
    } else if (a === "--exclude-zero-token-models") {
      out.excludeZeroTokenModels = true;
    } else if (a === "--quota-aware-event-display") {
      out.quotaAwareEventDisplay = true;
    } else if (a === "--no-quota-aware-event-display") {
      out.quotaAwareEventDisplay = false;
    } else if (a.startsWith("--limit")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      const n = toNumber(v);
      if (n !== null) out.limit = Math.max(0, Math.floor(n));
    } else if (a.startsWith("--filter")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      if (v === "all" || v === "included" || v === "ondemand") out.filter = v;
    } else if (a.startsWith("--format")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      if (v === "json" || v === "csv") out.format = v;
    } else if (a.startsWith("--what")) {
      const [v, next] = takeValue(argv, i);
      i = next - 1;
      if (v === "events" || v === "models" || v === "all") out.what = v;
    }
  }

  return out;
}

