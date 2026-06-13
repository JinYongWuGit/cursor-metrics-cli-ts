type ExportPayload = {
  data?: any;
  models?: Array<{ model: string; requests: number; totalTokens: number; spendCents: number }>;
  events?: Array<{ timestamp: number; kind: string; model: string; totalTokens: number; requests: number; spendCents: number; maxMode: boolean }>;
};

function csvEscape(value: string): string {
  if (value.includes("\"") || value.includes(",") || value.includes("\n") || value.includes("\r")) {
    return `"${value.replace(/\"/g, "\"\"")}"`;
  }
  return value;
}

function sanitizeCell(value: string): string {
  // Prevent spreadsheet formula injection when opening CSV in Excel/Sheets.
  return /^[=+\-@]/.test(value) ? `'${value}` : value;
}

export function toCsv(payload: ExportPayload): string {
  // If both are present, output a simple multi-section CSV (blank line separated).
  const sections: string[] = [];

  if (Array.isArray(payload.models) && payload.models.length > 0) {
    const lines: string[] = [];
    lines.push(["Model", "Requests", "Tokens", "SpendUsd"].join(","));
    for (const r of payload.models) {
      const spendUsd = (r.spendCents / 100).toFixed(2);
      const cells = [
        sanitizeCell(r.model),
        String(Math.round(r.requests)),
        String(Math.round(r.totalTokens)),
        spendUsd,
      ].map(csvEscape);
      lines.push(cells.join(","));
    }
    sections.push(lines.join("\n"));
  }

  if (Array.isArray(payload.events) && payload.events.length > 0) {
    const lines: string[] = [];
    lines.push(["Timestamp", "Type", "Model", "Tokens", "Requests", "SpendUsd", "MaxMode"].join(","));
    for (const e of payload.events) {
      const spendUsd = (e.spendCents / 100).toFixed(2);
      const cells = [
        new Date(e.timestamp).toISOString(),
        sanitizeCell(e.kind),
        sanitizeCell(e.model),
        String(Math.round(e.totalTokens)),
        String(Math.round(e.requests)),
        spendUsd,
        e.maxMode ? "MAX" : "",
      ].map(csvEscape);
      lines.push(cells.join(","));
    }
    sections.push(lines.join("\n"));
  }

  if (sections.length === 0) {
    return "";
  }
  return sections.join("\n\n");
}

