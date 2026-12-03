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

  it("preserves createdAt, supports Undo Delete restoring links, and clears fee override on wipe", async () => {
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
      contacts: [],
      generalNotes: "",
    });

    const updated = await repo.saveAccount({
      ...acct,
      billingRules: "Net 15",
    });
    expect(updated.createdAt).toBe(acct.createdAt);

    const imp = await repo.saveImporter({
      consigneeName: "Acme Importer",
      poaChannel: "THROUGH_FF",
      accountIds: [acct.id],
      importerNo: "91-1234567",
      poaStatus: "ACTIVE",
      poaRefNo: "",
      poaSignedDate: "2024-06-01",
      poaExpiry: "2027-06-01",
      poaSigner: "",
      bondType: "CONTINUOUS",
      bondNo: "",
      bondSuretyCode: "",
      bondExpiry: "",
      defaultPort: "2704",
      contacts: [],
      standingDocRequirements: ["Mill Certs"],
      importantFlags: ["VERIFY HTS"],
      importerNotes: "",
    });

    await repo.saveHts({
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

    // Delete account -> verify importer link cleaned -> Undo -> verify account & link restored!
    const acctUndo = await repo.deleteAccount(acct.id);
    expect(acctUndo).not.toBeNull();
    let snap = await repo.loadSnapshot();
    expect(snap.accounts).toHaveLength(0);
    expect(snap.importers[0].accountIds).toEqual([]);

    await repo.undoDelete(acctUndo!);
    snap = await repo.loadSnapshot();
    expect(snap.accounts).toHaveLength(1);
    expect(snap.importers[0].accountIds).toEqual([acct.id]);

    // Cascade-delete importer -> Undo -> verify both importer & HTS row restored!
    const impUndo = await repo.deleteImporter(imp.id, { cascadeHts: true });
    snap = await repo.loadSnapshot();
    expect(snap.importers).toHaveLength(0);
    expect(snap.hts).toHaveLength(0);

    await repo.undoDelete(impUndo!);
    snap = await repo.loadSnapshot();
    expect(snap.importers).toHaveLength(1);
    expect(snap.hts).toHaveLength(1);
    expect(snap.hts[0].importerId).toBe(imp.id);

    // Wipe clears cbp_fee_override as well
    await repo.saveCbpFeeOverride({
      fiscalYearLabel: "Custom",
      mpfRate: 0.003464,
      mpfMin: 40,
      mpfMax: 700,
      informalAutomatedFee: 3,
      hmfRate: 0.00125,
      citation: "Test",
      updatedAt: new Date().toISOString(),
    });
    expect(await repo.loadCbpFeeOverride()).not.toBeNull();
    await repo.wipeAll();
    expect(await repo.loadCbpFeeOverride()).toBeNull();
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
