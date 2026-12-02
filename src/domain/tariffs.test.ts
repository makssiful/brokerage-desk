import { describe, expect, it } from "vitest";
import { generateCbpMid, isValidMidFormat } from "./mid";
import {
  buildPreEntryChecklist,
  estimateBrokerageBilling,
  estimateEntryDuties,
  evaluateDateExpiry,
  formatHts,
  isGenericDescription,
  normalizeHts,
  validateEntryLines,
  validateImporterNo,
} from "./tariffs";
import { DEFAULT_FEE_RULES, type EntryWorksheet } from "./types";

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

describe("Tariff, HTS, Duty, MPF/HMF & Billing calculations", () => {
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

  it("calculates base duty, additional Ch.99 duty, MPF caps, and ocean HMF", () => {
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

    const duties = estimateEntryDuties(ws);
    expect(duties.baseDuty).toBe(500);
    expect(duties.additionalDuty).toBe(5000);
    expect(duties.mpf).toBe(69.28); // 20000 * 0.003464
    expect(duties.hmf).toBe(25); // 20000 * 0.00125
    expect(duties.totalCbpEstimated).toBe(5594.28);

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
    // 75 + 35 (ISF) + 25 (1 PGA agency) + 111.89 (2% of 5594.28 > $25 min)
    expect(billing.totalBrokerageFees).toBe(246.89);
  });

  it("detects entry validation errors and POA expiry warnings", () => {
    const issues = validateEntryLines([
      {
        id: "l1",
        lineNo: 1,
        invoiceNo: "INV-1",
        sku: "",
        htsCode: "7318.15", // incomplete
        secondaryHts: "",
        description: "PARTS", // generic
        enteredValue: 0, // invalid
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
  });
});
