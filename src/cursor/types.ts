export type UsagePayload = {
  includedRequests: { used: number; limit: number };
  includedSpend?: { includedDollars: number; totalDollars: number };
  onDemand: {
    state: "disabled" | "limited" | "unlimited";
    spendDollars: number;
    limitDollars: number | null;
    label?: string;
    footer?: string;
  };
  resetsAt: string | null;
};

export type UsageEvent = {
  timestamp: number;
  model: string;
  kind: "Included" | "On-Demand" | "Errored" | "Aborted";
  totalTokens: number;
  requests: number;
  spendCents: number;
  maxMode: boolean;
};

export type DailySpendRow = {
  day: number;
  category: string;
  spendCents: number;
  totalTokens: number;
};

