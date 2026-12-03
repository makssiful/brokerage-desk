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
  DeleteUndoToken,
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

function hydrateAccount(a: Account): Account {
  return {
    ...a,
    accountName: a.accountName || "",
    importantFlags: Array.isArray(a.importantFlags) ? a.importantFlags : [],
    feeRules: { ...DEFAULT_FEE_RULES, ...(a.feeRules || {}) },
    contacts: Array.isArray(a.contacts) ? a.contacts : [],
  };
}

function hydrateImporter(i: Importer): Importer {
  return {
    ...i,
    consigneeName: i.consigneeName || "",
    accountIds: Array.isArray(i.accountIds) ? i.accountIds : [],
    poaSignedDate: i.poaSignedDate || "",
    contacts: Array.isArray(i.contacts) ? i.contacts : [],
    standingDocRequirements: Array.isArray(i.standingDocRequirements)
      ? i.standingDocRequirements
      : [],
    importantFlags: Array.isArray(i.importantFlags) ? i.importantFlags : [],
  };
}

function hydrateHts(h: HtsRecord): HtsRecord {
  return {
    ...h,
    htsCode: h.htsCode || "",
    htsNorm: h.htsNorm || normalizeHts(h.htsCode || ""),
    flags: Array.isArray(h.flags) ? h.flags : [],
    updatedAt: h.updatedAt || h.createdAt || "",
  };
}

function makeAudit(
  action: AuditAction,
  entityType: EntityKind,
  entityId: string,
  summary: string,
  actor = "Local Broker",
): AuditEntry {
  return {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    actor,
    action,
    entityType,
    entityId,
    summary,
  };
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
      if (
        !flag &&
        snap.accounts.length === 0 &&
        snap.importers.length === 0 &&
        snap.hts.length === 0 &&
        typeof indexedDB.databases === "function"
      ) {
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

  async loadSnapshot(): Promise<WorkspaceSnapshot> {
    const [rawAccounts, rawImporters, rawHts, audit] = await Promise.all([
      this.getAll<Account>(STORES.accounts),
      this.getAll<Importer>(STORES.importers),
      this.getAll<HtsRecord>(STORES.hts),
      this.getAll<AuditEntry>(STORES.audit),
    ]);

    const accounts = rawAccounts.map(hydrateAccount);
    const importers = rawImporters.map(hydrateImporter);
    const hts = rawHts.map(hydrateHts);

    accounts.sort((a, b) => a.accountName.localeCompare(b.accountName));
    importers.sort((a, b) => a.consigneeName.localeCompare(b.consigneeName));
    hts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    audit.sort((a, b) => (b.timestamp || "").localeCompare(a.timestamp || ""));

    return { accounts, importers, hts, audit: audit.slice(0, 1000) };
  }

  async saveAccount(
    input: Omit<Account, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor = "Local Broker",
  ): Promise<Account> {
    const db = this.requireDb();
    const now = new Date().toISOString();
    const tx = db.transaction([STORES.accounts, STORES.audit], "readwrite");
    const store = tx.objectStore(STORES.accounts);
    const existing: Account | undefined = input.id ? await reqToPromise(store.get(input.id)) : undefined;

    const record: Account = {
      ...input,
      id: existing?.id || input.id || crypto.randomUUID(),
      feeRules: { ...DEFAULT_FEE_RULES, ...(input.feeRules || {}) },
      contacts: Array.isArray(input.contacts) ? input.contacts : existing?.contacts || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    store.put(record);
    tx.objectStore(STORES.audit).put(
      makeAudit(
        existing ? "UPDATE" : "CREATE",
        "account",
        record.id,
        `${existing ? "Updated" : "Created"} account "${record.accountName}"`,
        actor,
      ),
    );
    await txComplete(tx);
    return record;
  }

  async deleteAccount(
    id: string,
    opts: DeleteAccountOptions = {},
    actor = "Local Broker",
  ): Promise<DeleteUndoToken | null> {
    const db = this.requireDb();
    const tx = db.transaction([STORES.accounts, STORES.importers, STORES.audit], "readwrite");
    const acctStore = tx.objectStore(STORES.accounts);
    const impStore = tx.objectStore(STORES.importers);

    const target: Account | undefined = await reqToPromise(acctStore.get(id));
    if (!target) {
      await txComplete(tx);
      return null;
    }

    const allImporters: Importer[] = (await reqToPromise(impStore.getAll())).map(hydrateImporter);
    const affected = allImporters.filter((i) => i.accountIds.includes(id));
    const previousImporters = affected.map((i) => ({ ...i, accountIds: [...i.accountIds] }));

    acctStore.delete(id);
    const now = new Date().toISOString();
    for (const imp of affected) {
      const nextIds = imp.accountIds.filter((aid) => aid !== id);
      if (opts.reassignToAccountId && !nextIds.includes(opts.reassignToAccountId)) {
        nextIds.unshift(opts.reassignToAccountId);
      }
      impStore.put({ ...imp, accountIds: nextIds, updatedAt: now });
    }

    tx.objectStore(STORES.audit).put(
      makeAudit(
        "DELETE",
        "account",
        id,
        `Deleted account "${target.accountName}" (${affected.length} consignee links cleaned)`,
        actor,
      ),
    );
    await txComplete(tx);
    return { kind: "account", account: hydrateAccount(target), previousImporters };
  }

  async saveImporter(
    input: Omit<Importer, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor = "Local Broker",
  ): Promise<Importer> {
    const db = this.requireDb();
    const now = new Date().toISOString();
    const tx = db.transaction([STORES.importers, STORES.audit], "readwrite");
    const store = tx.objectStore(STORES.importers);
    const existing: Importer | undefined = input.id ? await reqToPromise(store.get(input.id)) : undefined;

    const record: Importer = {
      ...input,
      id: existing?.id || input.id || crypto.randomUUID(),
      accountIds: Array.from(new Set(input.accountIds || [])),
      contacts: Array.isArray(input.contacts) ? input.contacts : existing?.contacts || [],
      standingDocRequirements: Array.isArray(input.standingDocRequirements)
        ? input.standingDocRequirements
        : existing?.standingDocRequirements || [],
      importantFlags: input.importantFlags || [],
      poaSignedDate: input.poaSignedDate ?? existing?.poaSignedDate ?? "",
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    store.put(record);
    tx.objectStore(STORES.audit).put(
      makeAudit(
        existing ? "UPDATE" : "CREATE",
        "importer",
        record.id,
        `${existing ? "Updated" : "Created"} consignee "${record.consigneeName}"`,
        actor,
      ),
    );
    await txComplete(tx);
    return record;
  }

  async deleteImporter(
    id: string,
    opts: DeleteImporterOptions = {},
    actor = "Local Broker",
  ): Promise<DeleteUndoToken | null> {
    const db = this.requireDb();
    const tx = db.transaction([STORES.importers, STORES.hts, STORES.audit], "readwrite");
    const impStore = tx.objectStore(STORES.importers);
    const htsStore = tx.objectStore(STORES.hts);

    const target: Importer | undefined = await reqToPromise(impStore.get(id));
    if (!target) {
      await txComplete(tx);
      return null;
    }

    const allHts: HtsRecord[] = (await reqToPromise(htsStore.getAll())).map(hydrateHts);
    const linkedHts = allHts.filter((h) => h.importerId === id);
    const previousHts = linkedHts.map((h) => ({ ...h }));

    impStore.delete(id);
    const now = new Date().toISOString();
    for (const h of linkedHts) {
      if (opts.cascadeHts) {
        htsStore.delete(h.id);
      } else {
        htsStore.put({ ...h, importerId: null, updatedAt: now });
      }
    }

    tx.objectStore(STORES.audit).put(
      makeAudit(
        "DELETE",
        "importer",
        id,
        `Deleted consignee "${target.consigneeName}" (${linkedHts.length} HTS lines ${opts.cascadeHts ? "deleted" : "unlinked"})`,
        actor,
      ),
    );
    await txComplete(tx);
    return { kind: "importer", importer: hydrateImporter(target), previousHts };
  }

  async saveHts(
    input: Omit<HtsRecord, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor = "Local Broker",
  ): Promise<HtsRecord> {
    const db = this.requireDb();
    const now = new Date().toISOString();
    const tx = db.transaction([STORES.hts, STORES.audit], "readwrite");
    const store = tx.objectStore(STORES.hts);
    const existing: HtsRecord | undefined = input.id ? await reqToPromise(store.get(input.id)) : undefined;

    const record: HtsRecord = {
      ...input,
      id: existing?.id || input.id || crypto.randomUUID(),
      htsCode: formatHts(input.htsCode),
      htsNorm: normalizeHts(input.htsCode),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    store.put(record);
    tx.objectStore(STORES.audit).put(
      makeAudit(
        existing ? "UPDATE" : "CREATE",
        "hts",
        record.id,
        `${existing ? "Updated" : "Created"} HTS ${record.htsCode}${record.sku ? ` (${record.sku})` : ""}`,
        actor,
      ),
    );
    await txComplete(tx);
    return record;
  }

  async deleteHts(id: string, actor = "Local Broker"): Promise<DeleteUndoToken | null> {
    const db = this.requireDb();
    const tx = db.transaction([STORES.hts, STORES.audit], "readwrite");
    const store = tx.objectStore(STORES.hts);
    const existing: HtsRecord | undefined = await reqToPromise(store.get(id));
    if (!existing) {
      await txComplete(tx);
      return null;
    }
    store.delete(id);
    tx.objectStore(STORES.audit).put(
      makeAudit("DELETE", "hts", id, `Deleted HTS line ${existing.htsCode}`, actor),
    );
    await txComplete(tx);
    return { kind: "hts", hts: hydrateHts(existing) };
  }

  async undoDelete(token: DeleteUndoToken, actor = "Local Broker"): Promise<void> {
    const db = this.requireDb();
    if (token.kind === "account") {
      const tx = db.transaction([STORES.accounts, STORES.importers, STORES.audit], "readwrite");
      tx.objectStore(STORES.accounts).put(token.account);
      for (const imp of token.previousImporters) {
        tx.objectStore(STORES.importers).put(imp);
      }
      tx.objectStore(STORES.audit).put(
        makeAudit("UNDO", "account", token.account.id, `Restored deleted account "${token.account.accountName}"`, actor),
      );
      await txComplete(tx);
    } else if (token.kind === "importer") {
      const tx = db.transaction([STORES.importers, STORES.hts, STORES.audit], "readwrite");
      tx.objectStore(STORES.importers).put(token.importer);
      for (const h of token.previousHts) {
        tx.objectStore(STORES.hts).put(h);
      }
      tx.objectStore(STORES.audit).put(
        makeAudit("UNDO", "importer", token.importer.id, `Restored deleted consignee "${token.importer.consigneeName}"`, actor),
      );
      await txComplete(tx);
    } else {
      const tx = db.transaction([STORES.hts, STORES.audit], "readwrite");
      tx.objectStore(STORES.hts).put(token.hts);
      tx.objectStore(STORES.audit).put(
        makeAudit("UNDO", "hts", token.hts.id, `Restored deleted HTS ${token.hts.htsCode}`, actor),
      );
      await txComplete(tx);
    }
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
      const tx = db.transaction([STORES.accounts, STORES.audit], "readwrite");
      const store = tx.objectStore(STORES.accounts);
      const existing: Account[] = await reqToPromise(store.getAll());
      const byId = new Map(existing.map((a) => [a.id, a]));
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
      tx.objectStore(STORES.audit).put(
        makeAudit("IMPORT", "system", "accounts", `Imported accounts: ${created} created, ${updated} updated`, actor),
      );
      await txComplete(tx);
    } else if (preview.target === "importers") {
      const tx = db.transaction([STORES.importers, STORES.audit], "readwrite");
      const store = tx.objectStore(STORES.importers);
      const existing: Importer[] = await reqToPromise(store.getAll());
      const byId = new Map(existing.map((i) => [i.id, i]));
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
      tx.objectStore(STORES.audit).put(
        makeAudit("IMPORT", "system", "importers", `Imported importers: ${created} created, ${updated} updated`, actor),
      );
      await txComplete(tx);
    } else if (preview.target === "hts") {
      const tx = db.transaction([STORES.importers, STORES.hts, STORES.audit], "readwrite");
      const impStore = tx.objectStore(STORES.importers);
      const htsStore = tx.objectStore(STORES.hts);
      const existingImporters: Importer[] = await reqToPromise(impStore.getAll());
      const existingHts: HtsRecord[] = await reqToPromise(htsStore.getAll());
      const impByName = new Map(existingImporters.map((i) => [i.consigneeName.toLowerCase(), i]));
      const htsById = new Map(existingHts.map((h) => [h.id, h]));

      for (const item of preview.htsToUpsert) {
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
              createdAt: now,
              updatedAt: now,
            };
            impStore.put(found);
            impByName.set(key, found);
          }
          impId = found.id;
        }
        const prev = item.existingId ? htsById.get(item.existingId) : undefined;
        htsStore.put({
          ...item.data,
          id: prev?.id || crypto.randomUUID(),
          importerId: impId,
          createdAt: prev?.createdAt || now,
          updatedAt: now,
        });
        if (prev) updated++;
        else created++;
      }
      tx.objectStore(STORES.audit).put(
        makeAudit("IMPORT", "system", "hts", `Imported HTS: ${created} created, ${updated} updated`, actor),
      );
      await txComplete(tx);
    }

    return { created, updated };
  }

  async restoreBackup(
    payload: BackupPayloadV2 | BackupPayloadV1,
    mode: RestoreMode,
    actor = "Local Broker",
  ): Promise<{ accounts: number; importers: number; hts: number; sourceVersion: number }> {
    const db = this.requireDb();
    const normalized = normalizeBackupPayload(payload);
    const tx = db.transaction([STORES.accounts, STORES.importers, STORES.hts, STORES.audit], "readwrite");

    if (mode === "replace") {
      tx.objectStore(STORES.accounts).clear();
      tx.objectStore(STORES.importers).clear();
      tx.objectStore(STORES.hts).clear();
      if (normalized.audit.length > 0) {
        tx.objectStore(STORES.audit).clear();
      }
    }

    for (const a of normalized.accounts) tx.objectStore(STORES.accounts).put(a);
    for (const i of normalized.importers) tx.objectStore(STORES.importers).put(i);
    for (const h of normalized.hts) tx.objectStore(STORES.hts).put(h);
    for (const e of normalized.audit) tx.objectStore(STORES.audit).put(e);

    tx.objectStore(STORES.audit).put(
      makeAudit(
        "RESTORE",
        "system",
        `v${normalized.sourceVersion}`,
        `Restored v${normalized.sourceVersion} backup (${mode}): ${normalized.accounts.length} accounts, ${normalized.importers.length} importers, ${normalized.hts.length} HTS`,
        actor,
      ),
    );
    await txComplete(tx);

    return {
      accounts: normalized.accounts.length,
      importers: normalized.importers.length,
      hts: normalized.hts.length,
      sourceVersion: normalized.sourceVersion,
    };
  }

  async wipeAll(actor = "Local Broker"): Promise<void> {
    const db = this.requireDb();
    const tx = db.transaction(
      [STORES.accounts, STORES.importers, STORES.hts, STORES.meta, STORES.audit],
      "readwrite",
    );
    tx.objectStore(STORES.accounts).clear();
    tx.objectStore(STORES.importers).clear();
    tx.objectStore(STORES.hts).clear();
    tx.objectStore(STORES.meta).delete("entry_draft");
    tx.objectStore(STORES.meta).delete("cbp_fee_override");
    tx.objectStore(STORES.audit).put(
      makeAudit("WIPE", "system", "all", "Wiped all local workspace data and overrides", actor),
    );
    await txComplete(tx);
  }

  async seedDemo(actor = "Local Broker"): Promise<{ added: boolean }> {
    const db = this.requireDb();
    const existing = await this.getAll<Account>(STORES.accounts);
    if (existing.some((a) => a.accountName === "Pacific Freight Forwarding")) {
      return { added: false };
    }
    const demo = buildDemoSeedData();
    const tx = db.transaction([STORES.accounts, STORES.importers, STORES.hts, STORES.audit], "readwrite");
    for (const a of demo.accounts) tx.objectStore(STORES.accounts).put(a);
    for (const i of demo.importers) tx.objectStore(STORES.importers).put(i);
    for (const h of demo.hts) tx.objectStore(STORES.hts).put(h);
    tx.objectStore(STORES.audit).put(
      makeAudit(
        "IMPORT",
        "system",
        "demo",
        `Loaded demo dataset (${demo.accounts.length} accounts, ${demo.importers.length} importers, ${demo.hts.length} HTS)`,
        actor,
      ),
    );
    await txComplete(tx);
    return { added: true };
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
    const tx = db.transaction([STORES.meta, STORES.audit], "readwrite");
    if (override) {
      tx.objectStore(STORES.meta).put({ key: "cbp_fee_override", value: override });
    } else {
      tx.objectStore(STORES.meta).delete("cbp_fee_override");
    }
    tx.objectStore(STORES.audit).put(
      makeAudit(
        "UPDATE",
        "system",
        "cbp_fees",
        override
          ? `Saved custom CBP fee override (MPF $${override.mpfMin}–$${override.mpfMax}, HMF ${(override.hmfRate * 100).toFixed(3)}%)`
          : "Reset CBP MPF/HMF schedule to built-in effective FY table",
        actor,
      ),
    );
    await txComplete(tx);
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }
}

export const defaultRepository = new IndexedDbRepository();
