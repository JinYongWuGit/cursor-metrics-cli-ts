export type UsageDuration = "1d" | "7d" | "30d" | "billingCycle";

function getBillingCycleStart(resetAtIso: string, now = Date.now()): number {
  const resetAt = new Date(resetAtIso);
  if (Number.isNaN(resetAt.getTime())) {
    return now - 31 * 86_400_000;
  }
  resetAt.setMonth(resetAt.getMonth() - 1);
  return resetAt.getTime();
}

export function getDurationCutoff(duration: UsageDuration, resetAtIso: string | null, now = Date.now()): number {
  if (duration === "billingCycle") {
    if (!resetAtIso) return now - 31 * 86_400_000;
    return getBillingCycleStart(resetAtIso, now);
  }
  const daysMap: Record<Exclude<UsageDuration, "billingCycle">, number> = { "1d": 1, "7d": 7, "30d": 30 };
  return now - daysMap[duration] * 86_400_000;
}

