import { describe, expect, it } from "vitest";
import {
  exportNetChbCsv,
  IMPORTER_HEADER_ALIASES,
  mapHeaders,
  normalizeBackupPayload,
  parseDelimited,
  parseInvoiceAndMatchPrecedent,
  parseTariffFlags,
  previewImport,
} from "./parsers";
import type { BackupPayloadV1, EntryWorksheet, HtsRecord } from "./types";

describe("Delimited parsers and header mapping", () => {
  it("preserves quoted multi-line cells pasted from Excel TSV", () => {
    const tsv =
      'Client\tImportant\tBilling\n"Acme Logistics"\t"HOLD RELEASE\nCALL AP FIRST"\t"Weekly Friday"';
    const rows = parseDelimited(tsv, "\t");
    expect(rows).toHaveLength(2);
    expect(rows[1][0]).toBe("Acme Logistics");
    expect(rows[1][1]).toBe("HOLD RELEASE\nCALL AP FIRST");
  });

  it("does not double-map 'Importer' header to both consigneeName and importerNo", () => {
    const map = mapHeaders(["Importer", "EIN", "Forwarder"], IMPORTER_HEADER_ALIASES);
    expect(map.consigneeName).toBe(0);
    expect(map.importerNo).toBe(1);
    expect(map.accountName).toBe(2);
  });

  it("parses tariff and agency-specific PGA flags accurately without false 302 matches", () => {
    expect(parseTariffFlags("Sec 232 Steel / List 3 / FDA / TSCA")).toEqual([
      "SEC232_STEEL",
      "SEC301_LIST3",
      "PGA_FDA",
      "PGA_EPA_TSCA",
    ]);
    expect(parseTariffFlags("Order #302 standard")).toEqual([]);
    expect(parseTariffFlags("SEC301_LIST4, ADCVD")).toEqual(["SEC301_LIST4A", "ADCVD"]);
  });

  it("remaps legacy v1 integer foreign keys cleanly to UUIDs during backup restore", () => {
    const legacy: BackupPayloadV1 = {
      _meta: { app: "brokerage_desk", version: 1 },
      accounts: [{ id: 10, account_name: "Pacific FF", account_type: "FF" }],
      importers: [{ id: 20, consignee_name: "Cascade Hardware", account_id: 10 }],
      hts: [{ id: 30, importer_id: 20, hts_code: "7318.15.2065", item_desc: "Hex bolts" }],
    };

    const res = normalizeBackupPayload(legacy);
    expect(res.sourceVersion).toBe(1);
    expect(res.accounts).toHaveLength(1);
    expect(res.importers[0].accountIds).toEqual([res.accounts[0].id]);
    expect(res.hts[0].importerId).toEqual(res.importers[0].id);
  });

  it("previews import upserts vs skips without mutating DB", () => {
    const raw = "Client,Type,Ref#\nPacific FF,FF,FF-999\nNew Direct Co,Direct Client,DC-100";
    const preview = previewImport(
      raw,
      "accounts",
      {
        accounts: [
          {
            id: "a1",
            accountName: "Pacific FF",
            accountType: "FF",
            accountRefNo: "FF-100",
            folderInfo: "",
            importantFlags: [],
            billingEmail: "",
            achPms: false,
            billingRules: "",
            feesSchedule: "",
            feeRules: {
              baseEntryFee: 0,
              includedLines: 3,
              extraLineFee: 0,
              isfFee: 0,
              pgaFee: 0,
              disbursementFee: 0,
              disbursementRatePct: 0,
              messengerFee: 0,
              otherFeeLabel: "",
              otherFeeAmount: 0,
            },
            generalNotes: "",
            createdAt: "2026-01-01T00:00:00Z",
            updatedAt: "2026-01-01T00:00:00Z",
          },
        ],
        importers: [],
        hts: [],
      },
      { duplicateStrategy: "upsert" },
    );

    expect(preview.createCount).toBe(1);
    expect(preview.updateCount).toBe(1);
    expect(preview.accountsToUpsert.find((x) => x.existingId === "a1")?.data.accountRefNo).toBe("FF-999");
  });

  it("matches pasted commercial invoice lines against HTS precedent and exports NetCHB CSV", () => {
    const precedent: HtsRecord[] = [
      {
        id: "h1",
        importerId: "i1",
        sku: "CH-HEX-10ZP",
        netchbRefNo: "NCB-1",
        htsCode: "7318.15.2065",
        htsNorm: "7318152065",
        secondaryHts: "9903.88.03",
        itemDesc: "Steel hex bolts, 10mm, zinc plated",
        countryOfOrigin: "CN",
        manufacturerId: "CNNINGBO882NIN",
        specialProgram: "",
        dutyRate: "Free",
        flags: ["SEC232_STEEL", "SEC301_LIST3"],
        adcvdCaseNo: "",
        unit1: "KG",
        unit2: "NO",
        rulingRef: "",
        verifiedBy: "",
        verifiedAt: "",
        itemNotes: "",
        createdAt: "",
        updatedAt: "",
      },
    ];

    const invoicePaste = "Invoice\tSKU\tDescription\tQty\tValue\tWeight\nINV-55\tCH-HEX-10ZP\tHex bolts\t500\t4200.50\t520";
    const parsed = parseInvoiceAndMatchPrecedent(invoicePaste, precedent);
    expect(parsed.matchedCount).toBe(1);
    expect(parsed.lines[0].htsCode).toBe("7318.15.2065");
    expect(parsed.lines[0].manufacturerId).toBe("CNNINGBO882NIN");

    const ws: EntryWorksheet = {
      id: "ws",
      netchbRefNo: "NCB-999",
      entryType: "01",
      portOfEntry: "2704",
      transportMode: "OCEAN",
      importerId: "i1",
      accountId: null,
      includeIsf: false,
      includeDisbursement: false,
      includeMessenger: false,
      lines: parsed.lines,
      updatedAt: "",
    };
    const csv = exportNetChbCsv(ws);
    expect(csv).toContain("Broker-Reference-No,Entry-Type,Port-of-Entry,Line-No,Invoice-No");
    expect(csv).toContain("NCB-999,01,2704,1,INV-55,CH-HEX-10ZP,7318.15.2065,9903.88.03");
  });
});
