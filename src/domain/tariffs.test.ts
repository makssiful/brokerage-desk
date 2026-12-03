import { describe, expect, it } from "vitest";
import { resolveCbpFeeSchedule } from "./cbpFees";
import { generateCbpMid, isValidMidFormat } from "./mid";
import {
  buildPreEntryChecklist,
  calculateLineDuty,
  estimateBrokerageBilling,
  estimateEntryDuties,
  evaluateDateExpiry,
  formatHts,
  inferDefaultAdditionalDutyPct,
  isGenericDescription,
  normalizeHts,
  validateEntryWorksheet,
  validateImporterNo,
} from "./tariffs";
import { DEFAULT_FEE_RULES, type EntryLine, type EntryWorksheet, type HtsRecord } from "./types";
import { auditPrecedentAgainstUsitc } from "./usitc";

describe("19 CFR Part 102 CBP MID generator", () => {
  it("computes standard 15-char CBP MID from manufacturer address", () => {
    const res = generateCbpMid({
      countryCode: "GB",
      companyName: "Ted Baker Limited",
      streetAddress: "620 King's Road",
      city: "London",
    });
    expect(res.mid).toBe("GBTEDBAK620LON");
    expect(res.warnings).toHaveLength(0);
    expect(isValidMidFormat(res.mid)).toBe(true);
  });

  it("enforces hyphens, initials, mid-name stop words, comma numbers, and rejects CA for Canada", () => {
    expect(
      generateCbpMid({
        countryCode: "US",
        companyName: "Rawles-Aden Corp.",
        streetAddress: "1,234 Main St",
        city: "Chicago",
      }).mid,
    ).toBe("USRAWCOR1234CHI");

    expect(
      generateCbpMid({
        countryCode: "DE",
        companyName: "A.B.C. Company",
        streetAddress: "42 Ring",
        city: "Berlin",
      }).mid,
    ).toBe("DEABCCOM42BER");

    expect(
      generateCbpMid({
        countryCode: "GB",
        companyName: "House of Steel Ltd",
        streetAddress: "10 Lane",
        city: "Leeds",
      }).mid,
    ).toBe("GBHOUSTE10LEE");

    const ca = generateCbpMid({
      countryCode: "CA",
      companyName: "Maple Leaf Works",
      streetAddress: "50 King St",
      city: "Toronto",
    });
    expect(ca.warnings.some((w) => w.includes("province code"))).toBe(true);
    expect(isValidMidFormat(ca.mid)).toBe(false);
    expect(isValidMidFormat("XOMAPLEA50TOR")).toBe(true);
  });
});

describe("Effective-dated CBP fee schedules", () => {
  it("resolves FY2025, FY2026, FY2027 schedules by entry date and flags stale dates after FY2027", () => {
    const fy25 = resolveCbpFeeSchedule("2025-05-01");
    expect(fy25.fiscalYear).toBe(2025);
    expect(fy25.mpfMin).toBe(32.71);
    expect(fy25.mpfMax).toBe(634.62);

    const fy26 = resolveCbpFeeSchedule("2026-03-15");
    expect(fy26.fiscalYear).toBe(2026);
    expect(fy26.mpfMin).toBe(33.58);
    expect(fy26.mpfMax).toBe(651.5);

    const fy27 = resolveCbpFeeSchedule("2026-12-02");
    expect(fy27.fiscalYear).toBe(2027);
    expect(fy27.mpfMin).toBe(34.58);
    expect(fy27.mpfMax).toBe(670.86);
    expect(fy27.informalAutomatedFee).toBe(2.77);

    const stale = resolveCbpFeeSchedule("2027-10-05");
    expect(stale.isStale).toBe(true);
    expect(stale.staleReason).toContain("FY2028");
  });

  it("applies custom broker override over built-in schedule", () => {
    const custom = resolveCbpFeeSchedule("2027-10-05", {
      fiscalYearLabel: "FY2028",
      mpfRate: 0.003464,
      mpfMin: 35.5,
      mpfMax: 690,
      informalAutomatedFee: 2.85,
      hmfRate: 0.00125,
      citation: "CBP Decision 27-XX",
      updatedAt: "2027-10-01T00:00:00Z",
    });
    expect(custom.isCustomOverride).toBe(true);
    expect(custom.isStale).toBe(false);
    expect(custom.mpfMin).toBe(35.5);
  });
});

describe("Tariff stacking, Specific/Compound Duty, 19 CFR MPF/HMF & Validators", () => {
  it("normalizes HTS, validates EINs, and flags generic descriptions", () => {
    expect(normalizeHts("7318.15.2065")).toBe("7318152065");
    expect(formatHts("7318152065")).toBe("7318.15.2065");
    expect(isGenericDescription("PARTS")).toBe(true);
    expect(isGenericDescription("Steel hex bolts, 10mm, zinc plated")).toBe(false);
    expect(validateImporterNo("912345678")).toEqual({ valid: true, normalized: "91-2345678" });
    expect(validateImporterNo("00-1234567").valid).toBe(false);
  });

  it("infers accurate Sec 301 List 4A (7.5% CN only) vs List 3 (25% CN only) and Sec 232 (25%)", () => {
    expect(inferDefaultAdditionalDutyPct(["SEC301_LIST4A"], "CN")).toBe(7.5);
    expect(inferDefaultAdditionalDutyPct(["SEC301_LIST4A"], "DE")).toBe(0);
    expect(inferDefaultAdditionalDutyPct(["SEC301_LIST3"], "CN")).toBe(25);
    expect(inferDefaultAdditionalDutyPct(["SEC232_STEEL", "SEC301_LIST3"], "CN")).toBe(50);
  });

  it("computes specific/compound duties safely and warns on unit mismatch", () => {
    const baseLine: EntryLine = {
      id: "l1",
      lineNo: 1,
      invoiceNo: "INV-1",
      sku: "S1",
      htsCode: "7318.15.2065",
      secondaryHts: "",
      description: "Fasteners",
      enteredValue: 10000,
      countryOfOrigin: "DE",
      manufacturerId: "",
      quantity1: 2000,
      uom1: "KG",
      quantity2: 500,
      uom2: "NO",
      grossWeightKg: 2100,
      specialProgram: "",
      dutyRate: "2.5¢/kg + 4.2%",
      additionalDutyPct: 0,
      adcvdCaseNo: "",
      flags: [],
      matchedHtsId: null,
      notes: "",
    };
    const res = calculateLineDuty(baseLine);
    expect(res.specificComponent).toBeCloseTo(50, 2);
    expect(res.adValoremComponent).toBeCloseTo(420, 2);
    expect(res.baseDuty).toBeCloseTo(470, 2);

    // Mismatched UOM warns instead of multiplying wrongly
    const mismatch = calculateLineDuty({ ...baseLine, dutyRate: "$1.20/liter", uom1: "KG", uom2: "" });
    expect(mismatch.specificComponent).toBe(0);
    expect(mismatch.warning).toContain("requires quantity in L");

    // "each" syntax supported
    const eachRate = calculateLineDuty({ ...baseLine, dutyRate: "2.5¢ each", uom1: "NO", quantity1: 400 });
    expect(eachRate.baseDuty).toBeCloseTo(10, 2);
  });

  it("enforces 19 CFR 24.23/24.24 MPF/HMF rules for Type 01, Type 11, Type 23 TIB, and USMCA SPI", () => {
    const fy27 = resolveCbpFeeSchedule("2026-12-02");
    const line: EntryLine = {
      id: "l1",
      lineNo: 1,
      invoiceNo: "INV-1",
      sku: "S1",
      htsCode: "7318.15.2065",
      secondaryHts: "9903.88.03",
      description: "Steel hex bolts, 10mm",
      enteredValue: 20000,
      countryOfOrigin: "CN",
      manufacturerId: "CNNINGBO882NIN",
      quantity1: 1000,
      uom1: "KG",
      quantity2: 5000,
      uom2: "NO",
      grossWeightKg: 1050,
      specialProgram: "",
      dutyRate: "2.5%",
      additionalDutyPct: 25,
      adcvdCaseNo: "",
      flags: ["SEC301_LIST3", "PGA_FDA"],
      matchedHtsId: null,
      notes: "",
    };
    const ws: EntryWorksheet = {
      id: "ws-1",
      netchbRefNo: "NCB-100",
      entryType: "01",
      entryDate: "2026-12-02",
      portOfEntry: "2704",
      transportMode: "OCEAN",
      importerId: null,
      accountId: null,
      includeIsf: true,
      includeDisbursement: true,
      includeMessenger: false,
      updatedAt: "",
      lines: [line],
    };

    const formal = estimateEntryDuties(ws, fy27);
    expect(formal.mpf).toBe(69.28);
    expect(formal.hmf).toBe(25);

    // Formal Type 01 valued <= $2,500 STILL pays formal MPF minimum ($34.58)
    const lowFormal = estimateEntryDuties({ ...ws, lines: [{ ...line, enteredValue: 1000 }] }, fy27);
    expect(lowFormal.mpf).toBe(34.58);

    // Informal Type 11 ocean <= $2,400 pays $2.77 MPF and $0 HMF (<= $3 de minimis)
    const informal = estimateEntryDuties(
      { ...ws, entryType: "11", lines: [{ ...line, enteredValue: 1000 }] },
      fy27,
    );
    expect(informal.mpf).toBe(2.77);
    expect(informal.hmf).toBe(0);

    // Type 23 TIB is duty-free and MPF-exempt
    const tib = estimateEntryDuties({ ...ws, entryType: "23" }, fy27);
    expect(tib.baseDuty).toBe(0);
    expect(tib.additionalDuty).toBe(0);
    expect(tib.mpf).toBe(0);

    // USMCA SPI "S" is MPF-exempt and $0 preferential base duty estimate
    const usmca = estimateEntryDuties(
      { ...ws, lines: [{ ...line, countryOfOrigin: "MX", specialProgram: "S", additionalDutyPct: 0 }] },
      fy27,
    );
    expect(usmca.mpf).toBe(0);
    expect(usmca.baseDuty).toBe(0);

    const billing = estimateBrokerageBilling(
      {
        ...DEFAULT_FEE_RULES,
        baseEntryFee: 75,
        includedLines: 3,
        extraLineFee: 5,
        isfFee: 35,
        pgaFee: 25,
        disbursementFee: 25,
        disbursementRatePct: 2,
      },
      ws,
      formal.totalCbpEstimated,
    );
    expect(billing.totalBrokerageFees).toBe(246.89);
  });

  it("immediately marks yesterday's POA as EXPIRED (no 24h Math.ceil lag) and validates header rules", async () => {
    const yesterday = evaluateDateExpiry("2026-12-01", 60, "2026-12-02");
    expect(yesterday.status).toBe("EXPIRED");
    expect(yesterday.daysRemaining).toBe(-1);

    const soon = evaluateDateExpiry("2026-12-15", 60, "2026-12-02");
    expect(soon.status).toBe("EXPIRING_SOON");
    expect(soon.daysRemaining).toBe(13);

    const issues = validateEntryWorksheet({
      id: "ws",
      netchbRefNo: "",
      entryType: "11",
      entryDate: "2026-12-02",
      portOfEntry: "2704",
      transportMode: "OCEAN",
      importerId: null,
      accountId: null,
      includeIsf: false,
      includeDisbursement: false,
      includeMessenger: false,
      updatedAt: "",
      lines: [
        {
          id: "l1",
          lineNo: 1,
          invoiceNo: "INV-1",
          sku: "",
          htsCode: "7318.15.2065",
          secondaryHts: "",
          description: "Steel hex bolts",
          enteredValue: 5000, // exceeds Type 11 $2,500 cap
          countryOfOrigin: "CN",
          manufacturerId: "CAMAPLE10TOR", // invalid CA prefix
          quantity1: 100,
          uom1: "KG",
          quantity2: 0,
          uom2: "NO", // missing qty2
          grossWeightKg: 100,
          specialProgram: "",
          dutyRate: "Free",
          additionalDutyPct: 0,
          adcvdCaseNo: "",
          flags: ["ADCVD"], // requires Type 03
          matchedHtsId: null,
          notes: "",
        },
      ],
    });
    expect(issues.some((i) => i.lineNo === 0 && i.message.includes("$2,500"))).toBe(true);
    expect(issues.some((i) => i.lineNo === 0 && i.message.includes("Entry Type 03"))).toBe(true);
    expect(issues.some((i) => i.message.includes("invalid CBP format"))).toBe(true);
    expect(issues.some((i) => i.message.includes("Quantity 2"))).toBe(true);

    const checklist = buildPreEntryChecklist(undefined, undefined, [
      {
        id: "l2",
        lineNo: 1,
        invoiceNo: "",
        sku: "",
        htsCode: "4420.90.8000",
        secondaryHts: "",
        description: "Oak planters",
        enteredValue: 5000,
        countryOfOrigin: "VN",
        manufacturerId: "VNSAIGON19HOC",
        quantity1: 100,
        uom1: "NO",
        quantity2: 0,
        uom2: "",
        grossWeightKg: 200,
        specialProgram: "",
        dutyRate: "3.2%",
        additionalDutyPct: 0,
        adcvdCaseNo: "",
        flags: ["PGA_LACEY"],
        matchedHtsId: null,
        notes: "",
      },
    ]);
    expect(checklist.some((c) => c.text.includes("PPQ 505"))).toBe(true);

    const saved: HtsRecord[] = [
      {
        id: "h1",
        importerId: null,
        sku: "S1",
        netchbRefNo: "",
        htsCode: "8207.50.4060",
        htsNorm: "8207504060",
        secondaryHts: "",
        itemDesc: "Drills",
        countryOfOrigin: "DE",
        manufacturerId: "",
        specialProgram: "",
        dutyRate: "5.0%",
        flags: [],
        adcvdCaseNo: "",
        unit1: "NO",
        unit2: "",
        rulingRef: "",
        verifiedBy: "",
        verifiedAt: "",
        itemNotes: "",
        createdAt: "",
        updatedAt: "",
      },
    ];
    const drift = await auditPrecedentAgainstUsitc(saved, undefined, async () => [
      {
        htsno: "8207.50.40.60",
        description: "Drills",
        units: ["No."],
        general: "8.4%",
        special: "",
        other: "",
        indent: 2,
        additionalDuties: "",
      },
    ]);
    expect(drift[0].status).toBe("RATE_OR_UOM_CHANGED");
  });
});
