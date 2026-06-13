import { fetchDailySpendByCategory, fetchUsageData, fetchUsageEvents } from "./cursor/api.js";
import { aggregateByModel, filterZeroTokenModels, type ModelAggregate } from "./compute/models.js";
import { parseArgs } from "./cli/args.js";
import { formatStatusLine, formatSummaryText, printEventsTable, printModelsTable } from "./output/text.js";
import { toJson } from "./output/json.js";
import { toCsv } from "./output/csv.js";
import { type UsageDuration } from "./compute/durations.js";

function usage(exitCode = 0): never {
  const msg = `
cursor-usage <command> [flags]

Commands:
  status
  summary
  models
  events
  export

Flags:
  --duration 1d|7d|30d|billingCycle
  --minimal
  --json
  --db-path <path>
  --timeout-ms <n>
  --max-event-pages <n>
  --sort-by model|requests|tokens|spend
  --sort-order asc|desc
  --exclude-zero-token-models
  --quota-aware-event-display
  --limit <n>
  --filter all|included|ondemand
  --format json|csv        (export)
  --what events|models|all (export)
  --verbose
`.trim();
  process.stderr.write(msg + "\n");
  process.exit(exitCode);
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0] && !argv[0].startsWith("-") ? argv[0] : "status";
  const args = parseArgs(argv);

  if (args.help) usage(0);

  const duration: UsageDuration = args.duration ?? "billingCycle";

  if (cmd === "status" || cmd === "summary") {
    const { data, events } = await fetchUsageData({
      dbPath: args.dbPath,
      timeoutMs: args.timeoutMs,
      verbose: args.verbose,
      maxEventPages: args.maxEventPages,
      includeEventsForSpendDerivation: true,
    });

    if (!data) {
      process.stderr.write("Cursor usage unavailable (not signed in, or API blocked).\n");
      process.exit(2);
    }

    if (args.json || cmd === "summary" && args.json) {
      process.stdout.write(toJson({ data, events: events ?? [] }) + "\n");
      return;
    }

    if (cmd === "status") {
      process.stdout.write(formatStatusLine(data, { minimal: args.minimal }) + "\n");
      return;
    }
    process.stdout.write(formatSummaryText(data) + "\n");
    return;
  }

  if (cmd === "models") {
    const [events, dailySpend, data] = await Promise.all([
      fetchUsageEvents({
        dbPath: args.dbPath,
        timeoutMs: args.timeoutMs,
        verbose: args.verbose,
        maxEventPages: args.maxEventPages,
      }),
      fetchDailySpendByCategory({
        dbPath: args.dbPath,
        timeoutMs: args.timeoutMs,
        verbose: args.verbose,
      }),
      fetchUsageData({
        dbPath: args.dbPath,
        timeoutMs: args.timeoutMs,
        verbose: args.verbose,
        maxEventPages: args.maxEventPages,
        includeEventsForSpendDerivation: false,
      }).then((r) => r.data),
    ]);

    if (!events) {
      process.stderr.write("Could not fetch events.\n");
      process.exit(2);
    }

    const rows = filterZeroTokenModels(
      aggregateByModel(events, dailySpend, duration, data?.resetsAt ?? null, Date.now(), args.sortBy, args.sortOrder),
      Boolean(args.excludeZeroTokenModels),
    );

    if (args.json) {
      process.stdout.write(toJson({ duration, resetsAt: data?.resetsAt ?? null, rows }) + "\n");
      return;
    }
    printModelsTable(rows);
    return;
  }

  if (cmd === "events") {
    const events = await fetchUsageEvents({
      dbPath: args.dbPath,
      timeoutMs: args.timeoutMs,
      verbose: args.verbose,
      maxEventPages: args.maxEventPages,
    });
    if (!events) {
      process.stderr.write("Could not fetch events.\n");
      process.exit(2);
    }

    const filtered = (() => {
      const f = args.filter ?? "all";
      if (f === "included") return events.filter((e) => e.kind === "Included");
      if (f === "ondemand") return events.filter((e) => e.kind === "On-Demand");
      return events;
    })();
    const limited = typeof args.limit === "number" ? filtered.slice(0, args.limit) : filtered;

    if (args.json) {
      process.stdout.write(toJson({ count: limited.length, events: limited }) + "\n");
      return;
    }
    printEventsTable(limited);
    return;
  }

  if (cmd === "export") {
    const what = args.what ?? "all";
    const format = args.format ?? "json";

    const [events, dailySpend, data] = await Promise.all([
      what === "models" ? Promise.resolve([]) : fetchUsageEvents({
        dbPath: args.dbPath,
        timeoutMs: args.timeoutMs,
        verbose: args.verbose,
        maxEventPages: args.maxEventPages,
      }) ?? [],
      what === "events" ? Promise.resolve([]) : fetchDailySpendByCategory({
        dbPath: args.dbPath,
        timeoutMs: args.timeoutMs,
        verbose: args.verbose,
      }),
      fetchUsageData({
        dbPath: args.dbPath,
        timeoutMs: args.timeoutMs,
        verbose: args.verbose,
        maxEventPages: args.maxEventPages,
        includeEventsForSpendDerivation: false,
      }).then((r) => r.data),
    ]);

    let modelRows: ModelAggregate[] = [];
    if (what === "models" || what === "all") {
      const ev = (Array.isArray(events) ? events : []) as any;
      modelRows = filterZeroTokenModels(
        aggregateByModel(ev, dailySpend, duration, data?.resetsAt ?? null, Date.now(), args.sortBy, args.sortOrder),
        Boolean(args.excludeZeroTokenModels),
      );
    }

    const payload = {
      generatedAt: Date.now(),
      duration,
      resetsAt: data?.resetsAt ?? null,
      data: what === "models" ? null : data ?? null,
      models: what === "events" ? [] : modelRows,
      events: what === "models" ? [] : (events ?? []),
    };

    if (format === "json") {
      process.stdout.write(toJson(payload) + "\n");
      return;
    }

    process.stdout.write(toCsv(payload) + "\n");
    return;
  }

  usage(1);
}

main().catch((err) => {
  const msg = err instanceof Error ? err.stack ?? err.message : String(err);
  process.stderr.write(msg + "\n");
  process.exit(1);
});

