import type { CbpFeeOverride } from "../domain/cbpFees";
import { normalizeBackupPayload, type ImportPreview } from "../domain/parsers";
import { formatHts, normalizeHts } from "../domain/tariffs";
import {
  DEFAULT_FEE_RULES,
  type Account,
  type AuditAction,
  type AuditEntry,
  type BackupPayloadV1,
  type BackupPayloadV2,
  type EntityKind,
  type EntryWorksheet,
  type HtsRecord,
  type Importer,
  type WorkspaceSnapshot,
} from "../domain/types";
import type {
  BrokerageRepository,
  DeleteAccountOptions,
  DeleteImporterOptions,
  RestoreMode,
} from "./repository";
import { buildDemoSeedData } from "./seed";

const DB_NAME = "brokerage_desk_v2";
const DB_VERSION = 1;
const LEGACY_DB_NAME = "brokerage_desk";

const STORES = {
  accounts: "accounts",
  importers: "importers",
  hts: "hts",
  audit: "audit",
  meta: "meta",
} as const;

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });
}

function openDatabase(name = DB_NAME): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORES.accounts)) {
        db.createObjectStore(STORES.accounts, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORES.importers)) {
        db.createObjectStore(STORES.importers, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORES.hts)) {
        const s = db.createObjectStore(STORES.hts, { keyPath: "id" });
        s.createIndex("htsNorm", "htsNorm", { unique: false });
        s.createIndex("importerId", "importerId", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.audit)) {
        const s = db.createObjectStore(STORES.audit, { keyPath: "id" });
        s.createIndex("timestamp", "timestamp", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.meta)) {
        db.createObjectStore(STORES.meta, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function readLegacyV1IfPresent(): Promise<BackupPayloadV1 | null> {
  if (typeof indexedDB === "undefined") return null;
  if (typeof indexedDB.databases === "function") {
    const dbs = await indexedDB.databases();
    if (!dbs.some((d) => d.name === LEGACY_DB_NAME)) return null;
  } else {
    return null;
  }

  return new Promise((resolve) => {
    const req = indexedDB.open(LEGACY_DB_NAME);
    req.onerror = () => resolve(null);
    req.onsuccess = async () => {
      const legacyDb = req.result;
      try {
        const names = Array.from(legacyDb.objectStoreNames);
        if (!names.includes("accounts") && !names.includes("importers") && !names.includes("hts")) {
          legacyDb.close();
          resolve(null);
          return;
        }
        const readAll = async (storeName: string) => {
          if (!names.includes(storeName)) return [];
          const tx = legacyDb.transaction(storeName, "readonly");
          return reqToPromise(tx.objectStore(storeName).getAll());
        };
        const [accounts, importers, hts] = await Promise.all([
          readAll("accounts"),
          readAll("importers"),
          readAll("hts"),
        ]);
        legacyDb.close();
        if (!accounts.length && !importers.length && !hts.length) {
          resolve(null);
          return;
        }
        resolve({
          _meta: { app: "brokerage_desk", version: 1 },
          accounts,
          importers,
          hts,
        });
      } catch {
        legacyDb.close();
        resolve(null);
      }
    };
  });
}

export class IndexedDbRepository implements BrokerageRepository {
  private db: IDBDatabase | null = null;
  private dbName: string;

  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
  }

  private requireDb(): IDBDatabase {
    if (!this.db) throw new Error("Database not initialized. Call init() first.");
    return this.db;
  }

  async init(): Promise<{ migratedFromV1: boolean }> {
    this.db = await openDatabase(this.dbName);
    let migratedFromV1 = false;

    if (this.dbName === DB_NAME) {
      const snap = await this.loadSnapshot();
      const metaTx = this.db.transaction(STORES.meta, "readonly");
      const flag = await reqToPromise(metaTx.objectStore(STORES.meta).get("v1_migrated"));
      if (!flag && snap.accounts.length === 0 && snap.importers.length === 0 && snap.hts.length === 0) {
        const legacy = await readLegacyV1IfPresent();
        if (legacy) {
          await this.restoreBackup(legacy, "replace", "System Migration");
          migratedFromV1 = true;
        }
        const wTx = this.db.transaction(STORES.meta, "readwrite");
        wTx.objectStore(STORES.meta).put({ key: "v1_migrated", value: true, at: new Date().toISOString() });
        await txComplete(wTx);
      }
    }
    return { migratedFromV1 };
  }

  private async getAll<T>(store: string): Promise<T[]> {
    const db = this.requireDb();
    const tx = db.transaction(store, "readonly");
    return reqToPromise(tx.objectStore(store).getAll());
  }

  private async logAudit(
    action: AuditAction,
    entityType: EntityKind,
    entityId: string,
    summary: string,
    actor = "Local Broker",
  ): Promise<void> {
    const db = this.requireDb();
    const entry: AuditEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      actor,
      action,
      entityType,
      entityId,
      summary,
    };
    const tx = db.transaction(STORES.audit, "readwrite");
    tx.objectStore(STORES.audit).put(entry);
    await txComplete(tx);
  }

  async loadSnapshot(): Promise<WorkspaceSnapshot> {
    const [accounts, importers, hts, audit] = await Promise.all([
      this.getAll<Account>(STORES.accounts),
      this.getAll<Importer>(STORES.importers),
      this.getAll<HtsRecord>(STORES.hts),
      this.getAll<AuditEntry>(STORES.audit),
    ]);

    accounts.sort((a, b) => a.accountName.localeCompare(b.accountName));
    importers.sort((a, b) => a.consigneeName.localeCompare(b.consigneeName));
    hts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    audit.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    return { accounts, importers, hts, audit: audit.slice(0, 250) };
  }

  async saveAccount(
    input: Omit<Account, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor = "Local Broker",
  ): Promise<Account> {
    const db = this.requireDb();
    const now = new Date().toISOString();
    let existing: Account | undefined;
    if (input.id) {
      const rTx = db.transaction(STORES.accounts, "readonly");
      existing = await reqToPromise(rTx.objectStore(STORES.accounts).get(input.id));
    }

    const record: Account = {
      ...input,
      id: existing?.id || input.id || crypto.randomUUID(),
      feeRules: { ...DEFAULT_FEE_RULES, ...(input.feeRules || {}) },
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const tx = db.transaction(STORES.accounts, "readwrite");
    tx.objectStore(STORES.accounts).put(record);
    await txComplete(tx);

    await this.logAudit(
      existing ? "UPDATE" : "CREATE",
      "account",
      record.id,
      `${existing ? "Updated" : "Created"} account "${record.accountName}"`,
      actor,
    );
    return record;
  }

  async deleteAccount(
    id: string,
    opts: DeleteAccountOptions = {},
    actor = "Local Broker",
  ): Promise<void> {
    const db = this.requireDb();
    const [accounts, importers] = await Promise.all([
      this.getAll<Account>(STORES.accounts),
      this.getAll<Importer>(STORES.importers),
    ]);
    const target = accounts.find((a) => a.id === id);
    const affected = importers.filter((i) => i.accountIds.includes(id));

    const tx = db.transaction([STORES.accounts, STORES.importers], "readwrite");
    tx.objectStore(STORES.accounts).delete(id);
    const now = new Date().toISOString();
    for (const imp of affected) {
      const nextIds = imp.accountIds.filter((aid) => aid !== id);
      if (opts.reassignToAccountId && !nextIds.includes(opts.reassignToAccountId)) {
        nextIds.unshift(opts.reassignToAccountId);
      }
      tx.objectStore(STORES.importers).put({ ...imp, accountIds: nextIds, updatedAt: now });
    }
    await txComplete(tx);

    await this.logAudit(
      "DELETE",
      "account",
      id,
      `Deleted account "${target?.accountName || id}" (${affected.length} consignee links cleaned)`,
      actor,
    );
  }

  async saveImporter(
    input: Omit<Importer, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor = "Local Broker",
  ): Promise<Importer> {
    const db = this.requireDb();
    const now = new Date().toISOString();
    let existing: Importer | undefined;
    if (input.id) {
      const rTx = db.transaction(STORES.importers, "readonly");
      existing = await reqToPromise(rTx.objectStore(STORES.importers).get(input.id));
    }

    const record: Importer = {
      ...input,
      id: existing?.id || input.id || crypto.randomUUID(),
      accountIds: Array.from(new Set(input.accountIds || [])),
      importantFlags: input.importantFlags || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const tx = db.transaction(STORES.importers, "readwrite");
    tx.objectStore(STORES.importers).put(record);
    await txComplete(tx);

    await this.logAudit(
      existing ? "UPDATE" : "CREATE",
      "importer",
      record.id,
      `${existing ? "Updated" : "Created"} consignee "${record.consigneeName}"`,
      actor,
    );
    return record;
  }

  async deleteImporter(
    id: string,
    opts: DeleteImporterOptions = {},
    actor = "Local Broker",
  ): Promise<void> {
    const db = this.requireDb();
    const [importers, hts] = await Promise.all([
      this.getAll<Importer>(STORES.importers),
      this.getAll<HtsRecord>(STORES.hts),
    ]);
    const target = importers.find((i) => i.id === id);
    const linkedHts = hts.filter((h) => h.importerId === id);

    const tx = db.transaction([STORES.importers, STORES.hts], "readwrite");
    tx.objectStore(STORES.importers).delete(id);
    const now = new Date().toISOString();
    for (const h of linkedHts) {
      if (opts.cascadeHts) {
        tx.objectStore(STORES.hts).delete(h.id);
      } else {
        tx.objectStore(STORES.hts).put({ ...h, importerId: null, updatedAt: now });
      }
    }
    await txComplete(tx);

    await this.logAudit(
      "DELETE",
      "importer",
      id,
      `Deleted consignee "${target?.consigneeName || id}" (${linkedHts.length} HTS lines ${opts.cascadeHts ? "deleted" : "unlinked"})`,
      actor,
    );
  }

  async saveHts(
    input: Omit<HtsRecord, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor = "Local Broker",
  ): Promise<HtsRecord> {
    const db = this.requireDb();
    const now = new Date().toISOString();
    let existing: HtsRecord | undefined;
    if (input.id) {
      const rTx = db.transaction(STORES.hts, "readonly");
      existing = await reqToPromise(rTx.objectStore(STORES.hts).get(input.id));
    }

    const record: HtsRecord = {
      ...input,
      id: existing?.id || input.id || crypto.randomUUID(),
      htsCode: formatHts(input.htsCode),
      htsNorm: normalizeHts(input.htsCode),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const tx = db.transaction(STORES.hts, "readwrite");
    tx.objectStore(STORES.hts).put(record);
    await txComplete(tx);

    await this.logAudit(
      existing ? "UPDATE" : "CREATE",
      "hts",
      record.id,
      `${existing ? "Updated" : "Created"} HTS ${record.htsCode}${record.sku ? ` (${record.sku})` : ""}`,
      actor,
    );
    return record;
  }

  async deleteHts(id: string, actor = "Local Broker"): Promise<void> {
    const db = this.requireDb();
    const rTx = db.transaction(STORES.hts, "readonly");
    const existing: HtsRecord | undefined = await reqToPromise(rTx.objectStore(STORES.hts).get(id));
    const tx = db.transaction(STORES.hts, "readwrite");
    tx.objectStore(STORES.hts).delete(id);
    await txComplete(tx);
    await this.logAudit(
      "DELETE",
      "hts",
      id,
      `Deleted HTS line ${existing?.htsCode || id}`,
      actor,
    );
  }

  async commitImport(
    preview: ImportPreview,
    actor = "Local Broker",
  ): Promise<{ created: number; updated: number }> {
    const db = this.requireDb();
    const now = new Date().toISOString();
    let created = 0;
    let updated = 0;

    if (preview.target === "accounts") {
      const existing = await this.getAll<Account>(STORES.accounts);
      const byId = new Map(existing.map((a) => [a.id, a]));
      const tx = db.transaction(STORES.accounts, "readwrite");
      const store = tx.objectStore(STORES.accounts);
      for (const item of preview.accountsToUpsert) {
        const prev = item.existingId ? byId.get(item.existingId) : undefined;
        store.put({
          ...item.data,
          id: prev?.id || crypto.randomUUID(),
          createdAt: prev?.createdAt || now,
          updatedAt: now,
        });
        if (prev) updated++;
        else created++;
      }
      await txComplete(tx);
    } else if (preview.target === "importers") {
      const existing = await this.getAll<Importer>(STORES.importers);
      const byId = new Map(existing.map((i) => [i.id, i]));
      const tx = db.transaction(STORES.importers, "readwrite");
      const store = tx.objectStore(STORES.importers);
      for (const item of preview.importersToUpsert) {
        const prev = item.existingId ? byId.get(item.existingId) : undefined;
        store.put({
          ...item.data,
          id: prev?.id || crypto.randomUUID(),
          createdAt: prev?.createdAt || now,
          updatedAt: now,
        });
        if (prev) updated++;
        else created++;
      }
      await txComplete(tx);
    } else if (preview.target === "hts") {
      const existingImporters = await this.getAll<Importer>(STORES.importers);
      const impByName = new Map(existingImporters.map((i) => [i.consigneeName.toLowerCase(), i]));

      const tx = db.transaction([STORES.importers, STORES.hts], "readwrite");
      const impStore = tx.objectStore(STORES.importers);
      const htsStore = tx.objectStore(STORES.hts);

      for (const item of preview.htsToCreate) {
        let impId = item.data.importerId;
        if (!impId && item.consigneeNameHint) {
          const key = item.consigneeNameHint.toLowerCase();
          let found = impByName.get(key);
          if (!found) {
            found = {
              id: crypto.randomUUID(),
              consigneeName: item.consigneeNameHint,
              poaChannel: "THROUGH_FF",
              accountIds: [],
              importerNo: "",
              poaStatus: "ACTIVE",
              poaRefNo: "",
              poaExpiry: "",
              poaSigner: "",
              bondType: "CONTINUOUS",
              bondNo: "",
              bondSuretyCode: "",
              bondExpiry: "",
              defaultPort: "",
              importantFlags: [],
              importerNotes: "",
              createdAt: now,
              updatedAt: now,
            };
            impStore.put(found);
            impByName.set(key, found);
          }
          impId = found.id;
        }
        htsStore.put({
          ...item.data,
          id: crypto.randomUUID(),
          importerId: impId,
          createdAt: now,
          updatedAt: now,
        });
        created++;
      }
      await txComplete(tx);
    }

    await this.logAudit(
      "IMPORT",
      "system",
      preview.target,
      `Imported ${preview.target}: ${created} created, ${updated} updated`,
      actor,
    );
    return { created, updated };
  }

  async restoreBackup(
    payload: BackupPayloadV2 | BackupPayloadV1,
    mode: RestoreMode,
    actor = "Local Broker",
  ): Promise<{ accounts: number; importers: number; hts: number; sourceVersion: number }> {
    const db = this.requireDb();
    const normalized = normalizeBackupPayload(payload);
    const tx = db.transaction([STORES.accounts, STORES.importers, STORES.hts], "readwrite");

    if (mode === "replace") {
      tx.objectStore(STORES.accounts).clear();
      tx.objectStore(STORES.importers).clear();
      tx.objectStore(STORES.hts).clear();
    }

    for (const a of normalized.accounts) tx.objectStore(STORES.accounts).put(a);
    for (const i of normalized.importers) tx.objectStore(STORES.importers).put(i);
    for (const h of normalized.hts) tx.objectStore(STORES.hts).put(h);
    await txComplete(tx);

    await this.logAudit(
      "RESTORE",
      "system",
      `v${normalized.sourceVersion}`,
      `Restored v${normalized.sourceVersion} backup (${mode}): ${normalized.accounts.length} accounts, ${normalized.importers.length} importers, ${normalized.hts.length} HTS`,
      actor,
    );

    return {
      accounts: normalized.accounts.length,
      importers: normalized.importers.length,
      hts: normalized.hts.length,
      sourceVersion: normalized.sourceVersion,
    };
  }

  async wipeAll(actor = "Local Broker"): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction([STORES.accounts, STORES.importers, STORES.hts, STORES.meta], "readwrite");
    tx.objectStore(STORES.accounts).clear();
    tx.objectStore(STORES.importers).clear();
    tx.objectStore(STORES.hts).clear();
    tx.objectStore(STORES.meta).delete("entry_draft");
    await txComplete(tx);
    await this.logAudit("WIPE", "system", "all", "Wiped all local workspace data", actor);
  }

  async seedDemo(actor = "Local Broker"): Promise<void> {
    const db = this.requireDb();
    const demo = buildDemoSeedData();
    const tx = db.transaction([STORES.accounts, STORES.importers, STORES.hts], "readwrite");
    for (const a of demo.accounts) tx.objectStore(STORES.accounts).put(a);
    for (const i of demo.importers) tx.objectStore(STORES.importers).put(i);
    for (const h of demo.hts) tx.objectStore(STORES.hts).put(h);
    await txComplete(tx);
    await this.logAudit(
      "IMPORT",
      "system",
      "demo",
      `Loaded demo dataset (${demo.accounts.length} accounts, ${demo.importers.length} importers, ${demo.hts.length} HTS)`,
      actor,
    );
  }

  async loadEntryDraft(): Promise<EntryWorksheet | null> {
    const db = this.requireDb();
    const tx = db.transaction(STORES.meta, "readonly");
    const rec = await reqToPromise(tx.objectStore(STORES.meta).get("entry_draft"));
    return rec?.value || null;
  }

  async saveEntryDraft(draft: EntryWorksheet): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(STORES.meta, "readwrite");
    tx.objectStore(STORES.meta).put({ key: "entry_draft", value: draft });
    await txComplete(tx);
  }

  async loadCbpFeeOverride(): Promise<CbpFeeOverride | null> {
    const db = this.requireDb();
    const tx = db.transaction(STORES.meta, "readonly");
    const rec = await reqToPromise(tx.objectStore(STORES.meta).get("cbp_fee_override"));
    return rec?.value || null;
  }

  async saveCbpFeeOverride(override: CbpFeeOverride | null, actor = "Local Broker"): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(STORES.meta, "readwrite");
    if (override) {
      tx.objectStore(STORES.meta).put({ key: "cbp_fee_override", value: override });
    } else {
      tx.objectStore(STORES.meta).delete("cbp_fee_override");
    }
    await txComplete(tx);
    await this.logAudit(
      "UPDATE",
      "system",
      "cbp_fees",
      override
        ? `Saved custom CBP fee override (MPF $${override.mpfMin}–$${override.mpfMax}, HMF ${(override.hmfRate * 100).toFixed(3)}%)`
        : "Reset CBP MPF/HMF schedule to built-in effective FY table",
      actor,
    );
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}

export const defaultRepository = new IndexedDbRepository();
