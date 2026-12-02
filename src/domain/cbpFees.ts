import rawConfig from "./cbpFees.json";

export interface CbpFeeSchedule {
  fiscalYear: number;
  effectiveFrom: string;
  effectiveTo: string;
  mpfRate: number;
  mpfMin: number;
  mpfMax: number;
  informalAutomatedFee: number;
  manualSurcharge: number;
  hmfRate: number;
  citation: string;
  sourceUrl: string;
}

export interface CbpFeeOverride {
  fiscalYearLabel: string;
  mpfRate: number;
  mpfMin: number;
  mpfMax: number;
  informalAutomatedFee: number;
  hmfRate: number;
  citation: string;
  updatedAt: string;
}

export interface ResolvedCbpFeeSchedule extends CbpFeeSchedule {
  isCustomOverride: boolean;
  isStale: boolean;
  staleReason?: string;
}

export const BUILTIN_CBP_SCHEDULES: CbpFeeSchedule[] = rawConfig.schedules;
export const LAST_FEE_REVIEW_DATE: string = rawConfig.lastReviewed;

/**
 * Selects the effective CBP COBRA/MPF/HMF schedule for a given entry date (default: today),
 * applying a local broker override if configured and flagging if today is past the latest
 * built-in federal fiscal year (Oct 1 annual adjustment).
 */
export function resolveCbpFeeSchedule(
  asOfDate: Date | string = new Date(),
  override?: CbpFeeOverride | null,
): ResolvedCbpFeeSchedule {
  const isoDay =
    typeof asOfDate === "string"
      ? asOfDate.slice(0, 10)
      : asOfDate.toISOString().slice(0, 10);

  const sorted = [...BUILTIN_CBP_SCHEDULES].sort((a, b) =>
    a.effectiveFrom.localeCompare(b.effectiveFrom),
  );
  const latest = sorted[sorted.length - 1];

  if (override) {
    return {
      fiscalYear: latest.fiscalYear,
      effectiveFrom: override.updatedAt.slice(0, 10),
      effectiveTo: "",
      mpfRate: override.mpfRate,
      mpfMin: override.mpfMin,
      mpfMax: override.mpfMax,
      informalAutomatedFee: override.informalAutomatedFee,
      manualSurcharge: latest.manualSurcharge,
      hmfRate: override.hmfRate,
      citation: override.citation || `Custom Override (${override.fiscalYearLabel})`,
      sourceUrl: latest.sourceUrl,
      isCustomOverride: true,
      isStale: false,
    };
  }

  const matched =
    sorted.find((s) => isoDay >= s.effectiveFrom && isoDay <= s.effectiveTo) ||
    (isoDay < sorted[0].effectiveFrom ? sorted[0] : latest);

  const isStale = isoDay > latest.effectiveTo;
  return {
    ...matched,
    isCustomOverride: false,
    isStale,
    staleReason: isStale
      ? `Built-in CBP MPF caps cover through FY${latest.fiscalYear} (${latest.effectiveTo}). Verify new FY${latest.fiscalYear + 1} Federal Register notice and update in Broker Tools.`
      : undefined,
  };
}
