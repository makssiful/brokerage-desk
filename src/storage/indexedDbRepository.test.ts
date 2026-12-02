import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_FEE_RULES } from "../domain/types";
import { IndexedDbRepository } from "./indexedDbRepository";

describe("IndexedDbRepository", () => {
  let repo: IndexedDbRepository | null = null;

  afterEach(() => {
    repo?.close();
    repo = null;
  });

  it("preserves createdAt on updates, cleans up links on delete, and writes audit logs", async () => {
    repo = new IndexedDbRepository(`test_db_${crypto.randomUUID()}`);
    await repo.init();

    const acct = await repo.saveAccount({
      accountName: "Test Forwarder",
      accountType: "FF",
      accountRefNo: "FF-1",
      folderInfo: "",
      importantFlags: ["HOLD"],
      billingEmail: "",
      achPms: false,
      billingRules: "",
      feesSchedule: "",
      feeRules: { ...DEFAULT_FEE_RULES },
      generalNotes: "",
    });

    const updated = await repo.saveAccount({
      ...acct,
      billingRules: "Net 15",
    });
    expect(updated.createdAt).toBe(acct.createdAt);
    expect(updated.billingRules).toBe("Net 15");

    const imp = await repo.saveImporter({
      consigneeName: "Acme Importer",
      poaChannel: "THROUGH_FF",
      accountIds: [acct.id],
      importerNo: "91-1234567",
      poaStatus: "ACTIVE",
      poaRefNo: "",
      poaExpiry: "",
      poaSigner: "",
      bondType: "CONTINUOUS",
      bondNo: "",
      bondSuretyCode: "",
      bondExpiry: "",
      defaultPort: "2704",
      importantFlags: ["VERIFY HTS"],
      importerNotes: "",
    });

    const hts = await repo.saveHts({
      importerId: imp.id,
      sku: "SKU-1",
      netchbRefNo: "NCB-1",
      htsCode: "7318152065",
      htsNorm: "7318152065",
      secondaryHts: "",
      itemDesc: "Steel bolts",
      countryOfOrigin: "CN",
      manufacturerId: "",
      specialProgram: "",
      dutyRate: "Free",
      flags: ["SEC232_STEEL"],
      adcvdCaseNo: "",
      unit1: "KG",
      unit2: "",
      rulingRef: "",
      verifiedBy: "",
      verifiedAt: "",
      itemNotes: "",
    });
    expect(hts.htsCode).toBe("7318.15.2065");

    // Deleting account should remove dangling accountId from importer
    await repo.deleteAccount(acct.id);
    let snap = await repo.loadSnapshot();
    expect(snap.accounts).toHaveLength(0);
    expect(snap.importers[0].accountIds).toEqual([]);

    // Deleting importer without cascade should unlink HTS safely
    await repo.deleteImporter(imp.id, { cascadeHts: false });
    snap = await repo.loadSnapshot();
    expect(snap.importers).toHaveLength(0);
    expect(snap.hts[0].importerId).toBeNull();
    expect(snap.audit.length).toBeGreaterThanOrEqual(5);
  });

  it("restores a legacy v1 JSON backup without breaking account/importer/hts foreign keys", async () => {
    repo = new IndexedDbRepository(`test_db_v1_${crypto.randomUUID()}`);
    await repo.init();

    const result = await repo.restoreBackup(
      {
        _meta: { app: "brokerage_desk", version: 1 },
        accounts: [{ id: 1, account_name: "Legacy FF", account_type: "FF" }],
        importers: [{ id: 2, consignee_name: "Legacy Importer", account_id: 1 }],
        hts: [{ id: 3, importer_id: 2, hts_code: "8207.50.4060", item_desc: "Twist drills" }],
      },
      "replace",
    );

    expect(result.sourceVersion).toBe(1);
    const snap = await repo.loadSnapshot();
    expect(snap.importers[0].accountIds).toEqual([snap.accounts[0].id]);
    expect(snap.hts[0].importerId).toBe(snap.importers[0].id);
  });
});
