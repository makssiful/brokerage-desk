import type { CbpFeeOverride } from "../domain/cbpFees";
import type { ImportPreview } from "../domain/parsers";
import type {
  Account,
  BackupPayloadV1,
  BackupPayloadV2,
  EntryWorksheet,
  HtsRecord,
  Importer,
  WorkspaceSnapshot,
} from "../domain/types";

export interface DeleteAccountOptions {
  reassignToAccountId?: string | null;
}

export interface DeleteImporterOptions {
  cascadeHts?: boolean;
}

export type RestoreMode = "merge" | "replace";

/**
 * Storage abstraction so Brokerage Desk runs local-first in IndexedDB for a single broker today,
 * and can swap to a Postgres/Supabase/FastAPI multi-user adapter later without rewriting UI or domain code.
 */
export interface BrokerageRepository {
  init(): Promise<{ migratedFromV1: boolean }>;
  loadSnapshot(): Promise<WorkspaceSnapshot>;

  saveAccount(
    input: Omit<Account, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor?: string,
  ): Promise<Account>;
  deleteAccount(id: string, opts?: DeleteAccountOptions, actor?: string): Promise<void>;

  saveImporter(
    input: Omit<Importer, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor?: string,
  ): Promise<Importer>;
  deleteImporter(id: string, opts?: DeleteImporterOptions, actor?: string): Promise<void>;

  saveHts(
    input: Omit<HtsRecord, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor?: string,
  ): Promise<HtsRecord>;
  deleteHts(id: string, actor?: string): Promise<void>;

  commitImport(preview: ImportPreview, actor?: string): Promise<{ created: number; updated: number }>;
  restoreBackup(
    payload: BackupPayloadV2 | BackupPayloadV1,
    mode: RestoreMode,
    actor?: string,
  ): Promise<{ accounts: number; importers: number; hts: number; sourceVersion: number }>;
  wipeAll(actor?: string): Promise<void>;
  seedDemo(actor?: string): Promise<void>;

  loadEntryDraft(): Promise<EntryWorksheet | null>;
  saveEntryDraft(draft: EntryWorksheet): Promise<void>;

  loadCbpFeeOverride(): Promise<CbpFeeOverride | null>;
  saveCbpFeeOverride(override: CbpFeeOverride | null, actor?: string): Promise<void>;
}
