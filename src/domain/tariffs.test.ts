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
  isGenericDescription,
  normalizeHts,
  validateEntryLines,
  validateImporterNo,
} from "./tariffs";
import { DEFAULT_FEE_RULES, type EntryLine, type EntryWorksheet, type HtsRecord } from "./types";
import { auditPrecedentAgainstUsitc } from "./usitc";

describe("CBP MID generator", () => {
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

  it("strips leading articles like 'The' and selects largest street number", () => {
    const res = generateCbpMid({
      countryCode: "cn",
      companyName: "The Ningbo Fasteners Co.",
      streetAddress: "Suite 12, 8820 Binhai Road",
      city: "Ningbo",
    });
    expect(res.mid).toBe("CNNINFAS8820NIN");
  });
});

describe("Effective-dated CBP fee schedules", () => {
  it("resolves FY2025, FY2026, FY2027 schedules by entry date and flags stale dates after FY2027", () => {
    const fy25 = resolveCbpFeeSchedule("2025-05-01");
    expect(fy25.fiscalYear).toBe(2025);
    expect(fy25.mpfMin).toBe(32.71);
    expect(fy25.mpfMax).toBe(634.62);
    expect(fy25.isStale).toBe(false);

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

describe("Tariff, HTS, Specific/Compound Duty, MPF/HMF & Billing calculations", () => {
  it("normalizes and formats 10-digit HTS codes", () => {
    expect(normalizeHts("7318.15.2065")).toBe("7318152065");
    expect(formatHts("7318152065")).toBe("7318.15.2065");
    expect(formatHts("7318.15.20.65")).toBe("7318.15.2065");
  });

  it("flags vague commercial descriptions for NetCHB", () => {
    expect(isGenericDescription("PARTS")).toBe(true);
    expect(isGenericDescription("Gift")).toBe(true);
    expect(isGenericDescription("Steel hex bolts, 10mm, zinc plated")).toBe(false);
  });

  it("validates EIN and CBP importer numbers", () => {
    expect(validateImporterNo("91-2345678").valid).toBe(true);
    expect(validateImporterNo("91-234567800").valid).toBe(true);
    expect(validateImporterNo("250115-12345").valid).toBe(true);
    expect(validateImporterNo("ABC-INVALID").valid).toBe(false);
  });

  it("computes specific and compound statutory duties (¢/kg + %)", () => {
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
      flags: [],
      matchedHtsId: null,
      notes: "",
    };
    const res = calculateLineDuty(baseLine);
    // 2000 kg * $0.025 = $50 specific; 10000 * 4.2% = $420 ad valorem => $470
    expect(res.specificComponent).toBeCloseTo(50, 2);
    expect(res.adValoremComponent).toBeCloseTo(420, 2);
    expect(res.baseDuty).toBeCloseTo(470, 2);
    expect(res.warning).toBeUndefined();

    const perUnit = calculateLineDuty({ ...baseLine, dutyRate: "$0.30/NO", uom1: "NO", quantity1: 100 });
    expect(perUnit.baseDuty).toBeCloseTo(30, 2);
  });

  it("calculates base duty, additional Ch.99 duty, FY2027 MPF caps, informal MPF, and ocean HMF", () => {
    const fy27 = resolveCbpFeeSchedule("2026-12-02");
    const ws: EntryWorksheet = {
      id: "ws-1",
      netchbRefNo: "NCB-100",
      entryType: "01",
      portOfEntry: "2704",
      transportMode: "OCEAN",
      importerId: null,
      accountId: null,
      includeIsf: true,
      includeDisbursement: true,
      includeMessenger: false,
      updatedAt: "",
      lines: [
        {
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
          flags: ["SEC301_LIST3", "PGA_FDA"],
          matchedHtsId: null,
          notes: "",
        },
      ],
    };

    const duties = estimateEntryDuties(ws, fy27);
    expect(duties.baseDuty).toBe(500);
    expect(duties.additionalDuty).toBe(5000);
    expect(duties.mpf).toBe(69.28); // 20000 * 0.003464 (between $34.58 and $670.86)
    expect(duties.hmf).toBe(25);
    expect(duties.totalCbpEstimated).toBe(5594.28);

    // Informal entry Type 11 uses FY2027 automated informal fee ($2.77)
    const informal = estimateEntryDuties(
      { ...ws, entryType: "11", transportMode: "AIR", lines: [{ ...ws.lines[0], enteredValue: 1000 }] },
      fy27,
    );
    expect(informal.mpf).toBe(2.77);
    expect(informal.hmf).toBe(0);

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
      duties.totalCbpEstimated,
    );
    expect(billing.totalBrokerageFees).toBe(246.89);
  });

  it("detects entry validation errors, POA expiry warnings, and USITC precedent drift", async () => {
    const issues = validateEntryLines([
      {
        id: "l1",
        lineNo: 1,
        invoiceNo: "INV-1",
        sku: "",
        htsCode: "7318.15",
        secondaryHts: "",
        description: "PARTS",
        enteredValue: 0,
        countryOfOrigin: "CN",
        manufacturerId: "",
        quantity1: 0,
        uom1: "",
        quantity2: 0,
        uom2: "",
        grossWeightKg: 0,
        specialProgram: "",
        dutyRate: "",
        additionalDutyPct: 0,
        flags: ["SEC301_LIST3"],
        matchedHtsId: null,
        notes: "",
      },
    ]);
    expect(issues.some((i) => i.severity === "error" && i.message.includes("10 digits"))).toBe(true);
    expect(issues.some((i) => i.message.includes("too generic"))).toBe(true);
    expect(issues.some((i) => i.message.includes("Ch. 99"))).toBe(true);

    const exp = evaluateDateExpiry("2026-12-15", 60, new Date("2026-12-02T00:00:00Z"));
    expect(exp.status).toBe("EXPIRING_SOON");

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
        flags: ["PGA_LACEY"],
        matchedHtsId: null,
        notes: "",
      },
    ]);
    expect(checklist.some((c) => c.text.includes("PPQ 505"))).toBe(true);

    // USITC precedent drift auditor test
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
        dutyRate: "5.0%", // outdated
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
      {
        id: "h2",
        importerId: null,
        sku: "S2",
        netchbRefNo: "",
        htsCode: "9999.99.9999",
        htsNorm: "9999999999",
        secondaryHts: "",
        itemDesc: "Retired code",
        countryOfOrigin: "CN",
        manufacturerId: "",
        specialProgram: "",
        dutyRate: "Free",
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
    const drift = await auditPrecedentAgainstUsitc(saved, undefined, async (q) =>
      q === "8207504060"
        ? [{ htsno: "8207.50.40.60", description: "Drills", units: ["No."], general: "8.4%", special: "", other: "", indent: 2, additionalDuties: "" }]
        : [],
    );
    expect(drift[0].status).toBe("RATE_OR_UOM_CHANGED");
    expect(drift[0].changes[0]).toContain("8.4%");
    expect(drift[1].status).toBe("NOT_FOUND");
  });
});
