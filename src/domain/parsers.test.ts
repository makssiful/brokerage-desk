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
  toCsv,
} from "./parsers";
import type { BackupPayloadV1, EntryWorksheet, HtsRecord } from "./types";

describe("Delimited parsers, import preview & NetCHB export", () => {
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

  it("preserves POA Status, POA Signed Date, and Standing Docs on importer import", () => {
    const raw =
      "Consignee,EIN,POA Status,POA Signed,Standing Docs\nBad Corp,912345678,REVOKED,2024-01-10,Mill Certs; TSCA";
    const preview = previewImport(raw, "importers", { accounts: [], importers: [], hts: [] });
    expect(preview.createCount).toBe(1);
    const imp = preview.importersToUpsert[0].data;
    expect(imp.poaStatus).toBe("REVOKED");
    expect(imp.poaSignedDate).toBe("2024-01-10");
    expect(imp.importerNo).toBe("91-2345678");
    expect(imp.standingDocRequirements).toEqual(["Mill Certs", "TSCA"]);
  });

  it("skips existing HTS rows on re-import by default and avoids false collisions across new consignees", () => {
    const existingHts: HtsRecord[] = [
      {
        id: "h1",
        importerId: "i1",
        sku: "BOLT-1",
        netchbRefNo: "",
        htsCode: "7318.15.2065",
        htsNorm: "7318152065",
        secondaryHts: "",
        itemDesc: "Hex bolts",
        countryOfOrigin: "CN",
        manufacturerId: "",
        specialProgram: "",
        dutyRate: "Free",
        flags: [],
        adcvdCaseNo: "",
        unit1: "KG",
        unit2: "",
        rulingRef: "",
        verifiedBy: "",
        verifiedAt: "",
        itemNotes: "",
        createdAt: "",
        updatedAt: "",
      },
    ];
    const raw =
      "Consignee,SKU,HTS Code,Description,HTS Notes\n" +
      "Alpha Co,BOLT-1,7318.15.2065,Hex bolts,Note A\n" +
      "Beta Co,BOLT-2,7318.15.2065,Hex bolts,Note B\n" +
      "Gamma Co,BOLT-2,7318.15.2065,Hex bolts,Note C";

    const preview = previewImport(raw, "hts", {
      accounts: [],
      importers: [
        {
          id: "i1",
          consigneeName: "Alpha Co",
          poaChannel: "DIRECT",
          accountIds: [],
          importerNo: "",
          poaStatus: "ACTIVE",
          poaRefNo: "",
          poaSignedDate: "",
          poaExpiry: "",
          poaSigner: "",
          bondType: "CONTINUOUS",
          bondNo: "",
          bondSuretyCode: "",
          bondExpiry: "",
          defaultPort: "",
          contacts: [],
          standingDocRequirements: [],
          importantFlags: [],
          importerNotes: "",
          createdAt: "",
          updatedAt: "",
        },
      ],
      hts: existingHts,
    });

    // Alpha Co BOLT-1 skipped as duplicate; Beta Co and Gamma Co both kept (no "" collision!)
    expect(preview.duplicateCount).toBe(1);
    expect(preview.createCount).toBe(2);
    expect(preview.matchedFields).toContain("hts(1)");
    expect(preview.matchedFields).toContain("itemNotes");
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

  it("neutralizes Excel CSV formula injection and exports ABI-aligned NetCHB CSV", () => {
    const safeCsv = toCsv(["Desc"], [["=CMD|' /C calc'!A0"], ["-12.50"]]);
    expect(safeCsv).toContain("'=CMD");
    expect(safeCsv).toContain("-12.50"); // numeric negative preserved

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
    expect(parsed.lines[0].additionalDutyPct).toBe(50); // 25% Sec 232 + 25% Sec 301 L3 (CN)

    const ws: EntryWorksheet = {
      id: "ws",
      netchbRefNo: "NCB-999",
      entryType: "01",
      entryDate: "2026-12-02",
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
    expect(csv).toContain("Broker-Reference-No,Entry-Type,Entry-Date,Port-of-Entry,Transport-Mode");
    expect(csv).toContain("NCB-999,01,2026-12-02,2704,OCEAN");
  });
});
