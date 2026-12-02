import { resolveCbpFeeSchedule, type ResolvedCbpFeeSchedule } from "./cbpFees";
import type { Account, EntryLine, EntryWorksheet, FeeRules, Importer } from "./types";

export interface FlagDefinition {
  code: string;
  label: string;
  category: "TARIFF" | "REMEDY" | "PGA";
  tone: "purple" | "warn" | "bad" | "blue" | "teal";
  checklistPrompt: string;
}

export const FLAG_DEFINITIONS: Record<string, FlagDefinition> = {
  SEC232_STEEL: {
    code: "SEC232_STEEL",
    label: "Sec 232 Steel",
    category: "TARIFF",
    tone: "purple",
    checklistPrompt: "Verify Sec 232 Steel Ch. 99 code, melt & pour country, and mill test certificate.",
  },
  SEC232_ALUM: {
    code: "SEC232_ALUM",
    label: "Sec 232 Aluminum",
    category: "TARIFF",
    tone: "purple",
    checklistPrompt: "Verify Sec 232 Aluminum Ch. 99 code, smelt & cast country, and cert.",
  },
  SEC232_DERIV: {
    code: "SEC232_DERIV",
    label: "Sec 232 Derivative",
    category: "TARIFF",
    tone: "purple",
    checklistPrompt: "Confirm Sec 232 steel/aluminum derivative value breakout & Ch. 99 reporting.",
  },
  SEC301_LIST1: {
    code: "SEC301_LIST1",
    label: "Sec 301 L1",
    category: "TARIFF",
    tone: "warn",
    checklistPrompt: "Apply Ch. 99 Sec 301 List 1 (9903.88.01) if COO is CN.",
  },
  SEC301_LIST2: {
    code: "SEC301_LIST2",
    label: "Sec 301 L2",
    category: "TARIFF",
    tone: "warn",
    checklistPrompt: "Apply Ch. 99 Sec 301 List 2 (9903.88.02) if COO is CN.",
  },
  SEC301_LIST3: {
    code: "SEC301_LIST3",
    label: "Sec 301 L3",
    category: "TARIFF",
    tone: "warn",
    checklistPrompt: "Apply Ch. 99 Sec 301 List 3 (9903.88.03) if COO is CN.",
  },
  SEC301_LIST4A: {
    code: "SEC301_LIST4A",
    label: "Sec 301 L4A",
    category: "TARIFF",
    tone: "warn",
    checklistPrompt: "Apply Ch. 99 Sec 301 List 4A (9903.88.15) if COO is CN.",
  },
  IEEPA_RECIPROCAL: {
    code: "IEEPA_RECIPROCAL",
    label: "IEEPA / Reciprocal",
    category: "TARIFF",
    tone: "warn",
    checklistPrompt: "Verify active IEEPA / reciprocal Ch. 99 tariff applicability & exemptions.",
  },
  ADCVD: {
    code: "ADCVD",
    label: "AD/CVD",
    category: "REMEDY",
    tone: "bad",
    checklistPrompt: "Confirm AD/CVD case #, Entry Type 03, cash deposit rate, and non-reimbursement statement.",
  },
  PGA_FDA: {
    code: "PGA_FDA",
    label: "FDA",
    category: "PGA",
    tone: "blue",
    checklistPrompt: "Transmit FDA PG message set (product code, intended use, registration, Prior Notice if food).",
  },
  PGA_USDA: {
    code: "PGA_USDA",
    label: "USDA / APHIS",
    category: "PGA",
    tone: "teal",
    checklistPrompt: "Check APHIS Core / phytosanitary certificate / import permit requirements.",
  },
  PGA_LACEY: {
    code: "PGA_LACEY",
    label: "Lacey Act",
    category: "PGA",
    tone: "teal",
    checklistPrompt: "Collect botanical genus/species, country of harvest, and file Lacey Act PPQ 505.",
  },
  PGA_EPA_TSCA: {
    code: "PGA_EPA_TSCA",
    label: "EPA / TSCA",
    category: "PGA",
    tone: "teal",
    checklistPrompt: "Obtain signed Positive or Negative TSCA certification statement from importer.",
  },
  PGA_DOT_NHTSA: {
    code: "PGA_DOT_NHTSA",
    label: "DOT / NHTSA",
    category: "PGA",
    tone: "blue",
    checklistPrompt: "Prepare NHTSA HS-7 declaration and FMVSS conformance codes.",
  },
  PGA_FCC: {
    code: "PGA_FCC",
    label: "FCC",
    category: "PGA",
    tone: "blue",
    checklistPrompt: "Verify FCC ID / SDoC compliance record for RF/electronic devices.",
  },
  PGA_CPSC: {
    code: "PGA_CPSC",
    label: "CPSC",
    category: "PGA",
    tone: "blue",
    checklistPrompt: "Confirm GCC/CPC certificate availability for CPSC regulated consumer goods.",
  },
  PGA_FWS: {
    code: "PGA_FWS",
    label: "USFWS",
    category: "PGA",
    tone: "teal",
    checklistPrompt: "Check USFWS eDec / Form 3-177 wildlife clearance requirements.",
  },
  PGA: {
    code: "PGA",
    label: "PGA (General)",
    category: "PGA",
    tone: "blue",
    checklistPrompt: "Confirm specific Partner Government Agency message set in NetCHB.",
  },
};

export const ALL_FLAG_CODES = Object.keys(FLAG_DEFINITIONS);

/** Strip everything except digits from an HTS code */
export function normalizeHts(code: string): string {
  return String(code || "").replace(/[^0-9]/g, "");
}

/** Format 8- or 10-digit HTS into standard dotted CBP/NetCHB format (XXXX.XX.XXXX) */
export function formatHts(code: string): string {
  const digits = normalizeHts(code);
  if (digits.length === 10) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 10)}`;
  }
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`;
  }
  if (digits.length === 6) {
    return `${digits.slice(0, 4)}.${digits.slice(4, 6)}`;
  }
  return code.trim();
}

export function isFullHts10(code: string): boolean {
  return normalizeHts(code).length === 10;
}

/** Validate US EIN (XX-XXXXXXX or XX-XXXXXXX00), SSN (XXX-XX-XXXX), or CBP-assigned # (YYDDPP-XXXXX) */
export function validateImporterNo(raw: string): { valid: boolean; normalized: string; message?: string } {
  const v = raw.trim().toUpperCase();
  if (!v) return { valid: true, normalized: "" };
  const ein = /^\d{2}-?\d{7}(?:[A-Z0-9]{2})?$/;
  const cbp = /^\d{6}-?\d{5}$/;
  const ssn = /^\d{3}-?\d{2}-?\d{4}$/;
  if (ein.test(v) || cbp.test(v) || ssn.test(v)) {
    return { valid: true, normalized: v };
  }
  return {
    valid: false,
    normalized: v,
    message: "Expected EIN (XX-XXXXXXX), CBP# (YYDDPP-XXXXX), or SSN (XXX-XX-XXXX).",
  };
}

/** Generic commercial descriptions that NetCHB / CBP ACE flag as vague */
const GENERIC_DESC_TERMS = new Set([
  "PARTS",
  "PART",
  "SPARE PARTS",
  "ITEMS",
  "ITEM",
  "GOODS",
  "MERCHANDISE",
  "GIFT",
  "GIFTS",
  "SAMPLE",
  "SAMPLES",
  "ACCESSORIES",
  "ELECTRONICS",
  "HARDWARE",
  "TOOLS",
  "APPAREL",
  "CLOTHING",
  "PLASTIC",
  "METAL",
  "STEEL",
  "MISC",
  "MISCELLANEOUS",
  "GENERAL MERCHANDISE",
  "CONSOLIDATED",
  "VARIOUS",
]);

export function isGenericDescription(desc: string): boolean {
  const cleaned = desc.trim().toUpperCase().replace(/[^A-Z0-9\s]/g, " ").replace(/\s+/g, " ");
  if (!cleaned || cleaned.length < 4) return true;
  return GENERIC_DESC_TERMS.has(cleaned);
}

/** Parse percentage duty rate string (e.g. "2.5%", "Free", "2.5¢/kg + 4.2%") into numeric ad valorem percent */
export function parseAdValoremRatePct(rateStr: string): number {
  const s = (rateStr || "").trim().toLowerCase();
  if (!s || s === "free" || s === "0") return 0;
  const pctMatch = s.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) return Number(pctMatch[1]);
  const plainNum = s.match(/^(\d+(?:\.\d+)?)$/);
  if (plainNum) return Number(plainNum[1]);
  return 0;
}

export interface LineDutyDetail {
  baseDuty: number;
  additionalDuty: number;
  adValoremComponent: number;
  specificComponent: number;
  warning?: string;
}

/**
 * Evaluates ad valorem ("6.8%"), specific ("2.5¢/kg", "$0.30/NO", "14¢/doz"),
 * and compound ("2.5¢/kg + 4.2%") CBP statutory duty strings plus Ch. 99 additional %.
 */
export function calculateLineDuty(line: EntryLine): LineDutyDetail {
  const val = Math.max(0, Number(line.enteredValue) || 0);
  const raw = (line.dutyRate || "").trim();
  const lower = raw.toLowerCase();
  const addPct = Math.max(0, Number(line.additionalDutyPct) || 0);
  const additionalDuty = val * (addPct / 100);

  if (!raw || lower === "free" || lower === "0" || lower === "0%") {
    return { baseDuty: 0, additionalDuty, adValoremComponent: 0, specificComponent: 0 };
  }

  let adValoremComponent = 0;
  let specificComponent = 0;
  let matchedAny = false;
  let warning: string | undefined;

  const pctMatch = lower.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    adValoremComponent = val * (Number(pctMatch[1]) / 100);
    matchedAny = true;
  } else if (/^\d+(?:\.\d+)?$/.test(lower)) {
    adValoremComponent = val * (Number(lower) / 100);
    matchedAny = true;
  }

  // Match specific rates such as "2.5¢/kg", "2.5 cents/kg", "$0.30/no.", "$1.20/liter"
  const specificRegex = /(?:(\$|usd\s*)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:¢|cents?))\s*(?:\/|per\s+)([a-z0-9.]+)/gi;
  for (const m of raw.matchAll(specificRegex)) {
    matchedAny = true;
    const isDollars = Boolean(m[1]);
    const amountPerUnit = isDollars ? Number(m[2]) : Number(m[3]) / 100;
    const unitToken = (m[4] || "").replace(/\./g, "").toUpperCase();

    let qty = 0;
    if (unitToken === "KG" || unitToken === "KGS" || unitToken === "KILOGRAM") {
      if (line.uom1.toUpperCase() === "KG" && line.quantity1 > 0) qty = line.quantity1;
      else if (line.uom2.toUpperCase() === "KG" && line.quantity2 > 0) qty = line.quantity2;
      else if (line.grossWeightKg > 0) qty = line.grossWeightKg;
    } else if (unitToken === line.uom1.toUpperCase() && line.quantity1 > 0) {
      qty = line.quantity1;
    } else if (unitToken === line.uom2.toUpperCase() && line.quantity2 > 0) {
      qty = line.quantity2;
    } else if (line.quantity1 > 0) {
      qty = line.quantity1;
    }

    if (qty > 0) {
      specificComponent += amountPerUnit * qty;
    } else {
      warning = `Specific duty "${raw}" needs Qty/Weight (${unitToken}) to compute.`;
    }
  }

  if (!matchedAny) {
    warning = `Could not auto-calculate complex duty rate "${raw}" — verify in NetCHB.`;
  }

  return {
    baseDuty: adValoremComponent + specificComponent,
    additionalDuty,
    adValoremComponent,
    specificComponent,
    warning,
  };
}

export interface DutyEstimate {
  totalEnteredValue: number;
  baseDuty: number;
  additionalDuty: number;
  mpf: number;
  hmf: number;
  totalCbpEstimated: number;
  isFormalEntry: boolean;
  schedule: ResolvedCbpFeeSchedule;
  dutyWarnings: Array<{ lineNo: number; message: string }>;
}

// Re-export active default CBP constants for backwards compatibility / reference
const ACTIVE_DEFAULT_SCHEDULE = resolveCbpFeeSchedule();
export const MPF_RATE = ACTIVE_DEFAULT_SCHEDULE.mpfRate;
export const MPF_MIN = ACTIVE_DEFAULT_SCHEDULE.mpfMin;
export const MPF_MAX = ACTIVE_DEFAULT_SCHEDULE.mpfMax;
export const HMF_RATE = ACTIVE_DEFAULT_SCHEDULE.hmfRate;

export function estimateEntryDuties(
  worksheet: EntryWorksheet,
  feeSchedule?: ResolvedCbpFeeSchedule,
): DutyEstimate {
  const schedule = feeSchedule || resolveCbpFeeSchedule();
  let totalEnteredValue = 0;
  let baseDuty = 0;
  let additionalDuty = 0;
  const dutyWarnings: Array<{ lineNo: number; message: string }> = [];

  for (const line of worksheet.lines) {
    const val = Math.max(0, Number(line.enteredValue) || 0);
    totalEnteredValue += val;
    const calc = calculateLineDuty(line);
    baseDuty += calc.baseDuty;
    additionalDuty += calc.additionalDuty;
    if (calc.warning) {
      dutyWarnings.push({ lineNo: line.lineNo, message: calc.warning });
    }
  }

  const isFormalEntry =
    worksheet.entryType !== "11" && (totalEnteredValue > 2500 || worksheet.entryType === "03");

  let mpf = 0;
  if (totalEnteredValue > 0) {
    if (isFormalEntry) {
      mpf = Math.min(schedule.mpfMax, Math.max(schedule.mpfMin, totalEnteredValue * schedule.mpfRate));
    } else if (worksheet.entryType === "11" || totalEnteredValue <= 2500) {
      mpf = schedule.informalAutomatedFee;
    }
  }
  const hmf = worksheet.transportMode === "OCEAN" ? totalEnteredValue * schedule.hmfRate : 0;

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const rVal = round2(totalEnteredValue);
  const rBase = round2(baseDuty);
  const rAdd = round2(additionalDuty);
  const rMpf = round2(mpf);
  const rHmf = round2(hmf);

  return {
    totalEnteredValue: rVal,
    baseDuty: rBase,
    additionalDuty: rAdd,
    mpf: rMpf,
    hmf: rHmf,
    totalCbpEstimated: round2(rBase + rAdd + rMpf + rHmf),
    isFormalEntry,
    schedule,
    dutyWarnings,
  };
}

export interface FeeBreakdownItem {
  label: string;
  amount: number;
}

export interface BillingEstimate {
  items: FeeBreakdownItem[];
  totalBrokerageFees: number;
}

export function estimateBrokerageBilling(
  rules: FeeRules,
  worksheet: EntryWorksheet,
  totalCbpEstimated: number,
): BillingEstimate {
  const items: FeeBreakdownItem[] = [];
  const round2 = (n: number) => Math.round(n * 100) / 100;

  if (rules.baseEntryFee > 0) {
    items.push({ label: "Customs Entry Fee", amount: round2(rules.baseEntryFee) });
  }

  const lineCount = worksheet.lines.length;
  const extraLines = Math.max(0, lineCount - (rules.includedLines || 0));
  if (extraLines > 0 && rules.extraLineFee > 0) {
    items.push({
      label: `Extra HTS Lines (${extraLines} × $${rules.extraLineFee.toFixed(2)})`,
      amount: round2(extraLines * rules.extraLineFee),
    });
  }

  if (worksheet.includeIsf && rules.isfFee > 0) {
    items.push({ label: "ISF Filing", amount: round2(rules.isfFee) });
  }

  const pgaAgencies = new Set<string>();
  for (const line of worksheet.lines) {
    for (const f of line.flags) {
      if (f === "PGA" || f.startsWith("PGA_")) pgaAgencies.add(f);
    }
  }
  if (pgaAgencies.size > 0 && rules.pgaFee > 0) {
    items.push({
      label: `PGA Filing (${pgaAgencies.size} agency${pgaAgencies.size > 1 ? " sets" : ""})`,
      amount: round2(pgaAgencies.size * rules.pgaFee),
    });
  }

  if (worksheet.includeDisbursement && (rules.disbursementFee > 0 || rules.disbursementRatePct > 0)) {
    const pctAmt = totalCbpEstimated * ((rules.disbursementRatePct || 0) / 100);
    const amt = Math.max(rules.disbursementFee || 0, pctAmt);
    if (amt > 0) {
      items.push({ label: "Duty Disbursement / Advancement", amount: round2(amt) });
    }
  }

  if (worksheet.includeMessenger && rules.messengerFee > 0) {
    items.push({ label: "Messenger / Document Handling", amount: round2(rules.messengerFee) });
  }

  if (rules.otherFeeAmount > 0) {
    items.push({
      label: rules.otherFeeLabel || "Other Brokerage Fee",
      amount: round2(rules.otherFeeAmount),
    });
  }

  const totalBrokerageFees = round2(items.reduce((s, x) => s + x.amount, 0));
  return { items, totalBrokerageFees };
}

export type ExpiryStatus = "OK" | "EXPIRING_SOON" | "EXPIRED" | "MISSING";

export function evaluateDateExpiry(isoDate: string, warnDays = 60, now = new Date()): {
  status: ExpiryStatus;
  daysRemaining: number | null;
} {
  if (!isoDate || !isoDate.trim()) {
    return { status: "MISSING", daysRemaining: null };
  }
  const target = new Date(`${isoDate.slice(0, 10)}T23:59:59`);
  if (Number.isNaN(target.getTime())) {
    return { status: "MISSING", daysRemaining: null };
  }
  const diffMs = target.getTime() - now.getTime();
  const daysRemaining = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
  if (daysRemaining < 0) return { status: "EXPIRED", daysRemaining };
  if (daysRemaining <= warnDays) return { status: "EXPIRING_SOON", daysRemaining };
  return { status: "OK", daysRemaining };
}

export interface LineValidationIssue {
  lineNo: number;
  severity: "error" | "warn";
  message: string;
}

export function validateEntryLines(lines: EntryLine[]): LineValidationIssue[] {
  const issues: LineValidationIssue[] = [];
  for (const line of lines) {
    if (!isFullHts10(line.htsCode)) {
      issues.push({
        lineNo: line.lineNo,
        severity: "error",
        message: `HTS "${line.htsCode || "(blank)"}" must be 10 digits for NetCHB/ABI.`,
      });
    }
    if (isGenericDescription(line.description)) {
      issues.push({
        lineNo: line.lineNo,
        severity: "warn",
        message: `Description "${line.description || "(blank)"}" is too generic — NetCHB/CBP may flag it.`,
      });
    }
    if (!line.countryOfOrigin || line.countryOfOrigin.trim().length !== 2) {
      issues.push({
        lineNo: line.lineNo,
        severity: "error",
        message: "Missing 2-letter ISO Country of Origin (COO).",
      });
    }
    if (line.enteredValue <= 0) {
      issues.push({
        lineNo: line.lineNo,
        severity: "error",
        message: "Entered customs value must be greater than $0.",
      });
    }
    if (!line.uom1) {
      issues.push({
        lineNo: line.lineNo,
        severity: "warn",
        message: "Missing primary Unit of Measure (UOM1).",
      });
    }
    if (line.quantity1 <= 0) {
      issues.push({
        lineNo: line.lineNo,
        severity: "warn",
        message: "Quantity 1 is zero or blank.",
      });
    }
    if (!line.manufacturerId) {
      issues.push({
        lineNo: line.lineNo,
        severity: "warn",
        message: "Missing Manufacturer ID (MID) — required for formal entries.",
      });
    }
    if (
      line.countryOfOrigin.toUpperCase() === "CN" &&
      line.flags.some((f) => f.startsWith("SEC301_")) &&
      !line.secondaryHts
    ) {
      issues.push({
        lineNo: line.lineNo,
        severity: "warn",
        message: "Sec 301 flag present for CN origin, but Secondary Ch. 99 HTS is blank.",
      });
    }
    if (line.flags.includes("ADCVD")) {
      issues.push({
        lineNo: line.lineNo,
        severity: "warn",
        message: "AD/CVD flagged — ensure Entry Type 03 and case number are entered in NetCHB.",
      });
    }
  }
  return issues;
}

export interface ComplianceChecklistItem {
  id: string;
  severity: "critical" | "warn" | "info";
  text: string;
}

export function buildPreEntryChecklist(
  importer: Importer | undefined,
  account: Account | undefined,
  lines: EntryLine[],
): ComplianceChecklistItem[] {
  const items: ComplianceChecklistItem[] = [];

  if (account) {
    for (const flag of account.importantFlags) {
      items.push({ id: `acct-flag-${flag}`, severity: "critical", text: `ACCOUNT ALERT: ${flag}` });
    }
    if (account.billingRules) {
      items.push({ id: "billing-rule", severity: "info", text: `Billing rule: ${account.billingRules}` });
    }
    if (account.achPms) {
      items.push({ id: "ach-pms", severity: "info", text: "Account uses ACH / Periodic Monthly Statement (do not bill broker disbursement unless authorized)." });
    }
  }

  if (importer) {
    for (const flag of importer.importantFlags) {
      items.push({ id: `imp-flag-${flag}`, severity: "critical", text: `IMPORTER ALERT: ${flag}` });
    }
    if (importer.poaStatus !== "ACTIVE") {
      items.push({
        id: "poa-status",
        severity: "critical",
        text: `POA status is ${importer.poaStatus} — verify valid executed POA before transmitting to CBP.`,
      });
    }
    const poaExp = evaluateDateExpiry(importer.poaExpiry);
    if (poaExp.status === "EXPIRED") {
      items.push({
        id: "poa-exp",
        severity: "critical",
        text: `POA expired on ${importer.poaExpiry}. Obtain fresh POA prior to entry.`,
      });
    } else if (poaExp.status === "EXPIRING_SOON") {
      items.push({
        id: "poa-soon",
        severity: "warn",
        text: `POA expires in ${poaExp.daysRemaining} days (${importer.poaExpiry}). Request renewal.`,
      });
    }
    if (importer.bondType === "NONE") {
      items.push({
        id: "bond-none",
        severity: "critical",
        text: "No Continuous Bond on file — quote & issue Single Transaction Bond (STB) + ISF bond if ocean.",
      });
    } else if (importer.bondType === "CONTINUOUS") {
      const bondExp = evaluateDateExpiry(importer.bondExpiry);
      if (bondExp.status === "EXPIRED") {
        items.push({
          id: "bond-exp",
          severity: "critical",
          text: `Continuous Bond expired on ${importer.bondExpiry} — verify active bond in ACE.`,
        });
      }
    }
  }

  const seenFlags = new Set<string>();
  for (const line of lines) {
    for (const flag of line.flags) {
      if (seenFlags.has(flag)) continue;
      seenFlags.add(flag);
      const def = FLAG_DEFINITIONS[flag];
      if (def) {
        items.push({
          id: `flag-${flag}`,
          severity: def.category === "REMEDY" ? "critical" : "warn",
          text: `${def.label}: ${def.checklistPrompt}`,
        });
      }
    }
  }

  return items;
}
