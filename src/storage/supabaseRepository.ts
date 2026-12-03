import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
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

/* ========================== Row Mappers ========================== */
function accountFromRow(r: Record<string, unknown>): Account {
  return {
    id: String(r.id),
    accountName: String(r.account_name || ""),
    accountType: r.account_type === "DIRECT_CLIENT" ? "DIRECT_CLIENT" : "FF",
    accountRefNo: String(r.account_ref_no || ""),
    folderInfo: String(r.folder_info || ""),
    importantFlags: Array.isArray(r.important_flags) ? (r.important_flags as string[]) : [],
    billingEmail: String(r.billing_email || ""),
    achPms: Boolean(r.ach_pms),
    billingRules: String(r.billing_rules || ""),
    feesSchedule: String(r.fees_schedule || ""),
    feeRules: { ...DEFAULT_FEE_RULES, ...((r.fee_rules as Record<string, unknown>) || {}) },
    contacts: Array.isArray(r.contacts) ? (r.contacts as Account["contacts"]) : [],
    generalNotes: String(r.general_notes || ""),
    createdAt: String(r.created_at || ""),
    updatedAt: String(r.updated_at || ""),
  };
}

function accountToRow(a: Account, workspaceId: string) {
  return {
    id: a.id,
    workspace_id: workspaceId,
    account_name: a.accountName,
    account_type: a.accountType,
    account_ref_no: a.accountRefNo,
    folder_info: a.folderInfo,
    important_flags: a.importantFlags,
    billing_email: a.billingEmail,
    ach_pms: a.achPms,
    billing_rules: a.billingRules,
    fees_schedule: a.feesSchedule,
    fee_rules: a.feeRules,
    contacts: a.contacts,
    general_notes: a.generalNotes,
    created_at: a.createdAt,
    updated_at: a.updatedAt,
  };
}

function importerFromRow(r: Record<string, unknown>): Importer {
  return {
    id: String(r.id),
    consigneeName: String(r.consignee_name || ""),
    poaChannel: r.poa_channel === "DIRECT" ? "DIRECT" : "THROUGH_FF",
    accountIds: Array.isArray(r.account_ids) ? (r.account_ids as string[]) : [],
    importerNo: String(r.importer_no || ""),
    poaStatus: (r.poa_status as Importer["poaStatus"]) || "ACTIVE",
    poaRefNo: String(r.poa_ref_no || ""),
    poaSignedDate: String(r.poa_signed_date || ""),
    poaExpiry: String(r.poa_expiry || ""),
    poaSigner: String(r.poa_signer || ""),
    bondType: (r.bond_type as Importer["bondType"]) || "CONTINUOUS",
    bondNo: String(r.bond_no || ""),
    bondSuretyCode: String(r.bond_surety_code || ""),
    bondExpiry: String(r.bond_expiry || ""),
    defaultPort: String(r.default_port || ""),
    contacts: Array.isArray(r.contacts) ? (r.contacts as Importer["contacts"]) : [],
    standingDocRequirements: Array.isArray(r.standing_doc_requirements)
      ? (r.standing_doc_requirements as string[])
      : [],
    importantFlags: Array.isArray(r.important_flags) ? (r.important_flags as string[]) : [],
    importerNotes: String(r.importer_notes || ""),
    createdAt: String(r.created_at || ""),
    updatedAt: String(r.updated_at || ""),
  };
}

function importerToRow(i: Importer, workspaceId: string) {
  return {
    id: i.id,
    workspace_id: workspaceId,
    consignee_name: i.consigneeName,
    poa_channel: i.poaChannel,
    account_ids: i.accountIds,
    importer_no: i.importerNo,
    poa_status: i.poaStatus,
    poa_ref_no: i.poaRefNo,
    poa_signed_date: i.poaSignedDate,
    poa_expiry: i.poaExpiry,
    poa_signer: i.poaSigner,
    bond_type: i.bondType,
    bond_no: i.bondNo,
    bond_surety_code: i.bondSuretyCode,
    bond_expiry: i.bondExpiry,
    default_port: i.defaultPort,
    contacts: i.contacts,
    standing_doc_requirements: i.standingDocRequirements,
    important_flags: i.importantFlags,
    importer_notes: i.importerNotes,
    created_at: i.createdAt,
    updated_at: i.updatedAt,
  };
}

function htsFromRow(r: Record<string, unknown>): HtsRecord {
  const code = String(r.hts_code || "");
  return {
    id: String(r.id),
    importerId: r.importer_id ? String(r.importer_id) : null,
    sku: String(r.sku || ""),
    netchbRefNo: String(r.netchb_ref_no || ""),
    htsCode: code,
    htsNorm: String(r.hts_norm || normalizeHts(code)),
    secondaryHts: String(r.secondary_hts || ""),
    itemDesc: String(r.item_desc || ""),
    countryOfOrigin: String(r.country_of_origin || ""),
    manufacturerId: String(r.manufacturer_id || ""),
    specialProgram: String(r.special_program || ""),
    dutyRate: String(r.duty_rate || ""),
    flags: Array.isArray(r.flags) ? (r.flags as string[]) : [],
    adcvdCaseNo: String(r.adcvd_case_no || ""),
    unit1: String(r.unit1 || ""),
    unit2: String(r.unit2 || ""),
    rulingRef: String(r.ruling_ref || ""),
    verifiedBy: String(r.verified_by || ""),
    verifiedAt: String(r.verified_at || ""),
    itemNotes: String(r.item_notes || ""),
    createdAt: String(r.created_at || ""),
    updatedAt: String(r.updated_at || ""),
  };
}

function htsToRow(h: HtsRecord, workspaceId: string) {
  return {
    id: h.id,
    workspace_id: workspaceId,
    importer_id: h.importerId,
    sku: h.sku,
    netchb_ref_no: h.netchbRefNo,
    hts_code: h.htsCode,
    hts_norm: h.htsNorm,
    secondary_hts: h.secondaryHts,
    item_desc: h.itemDesc,
    country_of_origin: h.countryOfOrigin,
    manufacturer_id: h.manufacturerId,
    special_program: h.specialProgram,
    duty_rate: h.dutyRate,
    flags: h.flags,
    adcvd_case_no: h.adcvdCaseNo,
    unit1: h.unit1,
    unit2: h.unit2,
    ruling_ref: h.rulingRef,
    verified_by: h.verifiedBy,
    verified_at: h.verifiedAt,
    item_notes: h.itemNotes,
    created_at: h.createdAt,
    updated_at: h.updatedAt,
  };
}

function auditFromRow(r: Record<string, unknown>): AuditEntry {
  return {
    id: String(r.id),
    timestamp: String(r.timestamp || ""),
    actor: String(r.actor || "Broker"),
    action: (r.action as AuditAction) || "UPDATE",
    entityType: (r.entity_type as EntityKind) || "system",
    entityId: String(r.entity_id || ""),
    summary: String(r.summary || ""),
  };
}

export class SupabaseRepository implements BrokerageRepository {
  private client: SupabaseClient;
  private workspaceId: string;
  private defaultActor: string;

  constructor(client: SupabaseClient, workspaceId: string, defaultActor = "Broker") {
    this.client = client;
    this.workspaceId = workspaceId;
    this.defaultActor = defaultActor;
  }

  async init(): Promise<{ migratedFromV1: boolean }> {
    return { migratedFromV1: false };
  }

  /** Subscribes to live Postgres Realtime edits for this workspace */
  subscribe(onChange: () => void): () => void {
    const channel: RealtimeChannel = this.client
      .channel(`workspace:${this.workspaceId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "accounts", filter: `workspace_id=eq.${this.workspaceId}` },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "importers", filter: `workspace_id=eq.${this.workspaceId}` },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "hts_records", filter: `workspace_id=eq.${this.workspaceId}` },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "audit_log", filter: `workspace_id=eq.${this.workspaceId}` },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "workspace_meta", filter: `workspace_id=eq.${this.workspaceId}` },
        onChange,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "workspace_members", filter: `workspace_id=eq.${this.workspaceId}` },
        onChange,
      )
      .subscribe();

    return () => {
      this.client.removeChannel(channel);
    };
  }

  private async logAudit(
    action: AuditAction,
    entityType: EntityKind,
    entityId: string,
    summary: string,
    actor?: string,
  ): Promise<void> {
    await this.client.from("audit_log").insert({
      id: crypto.randomUUID(),
      workspace_id: this.workspaceId,
      timestamp: new Date().toISOString(),
      actor: actor || this.defaultActor,
      action,
      entity_type: entityType,
      entity_id: entityId,
      summary,
    });
  }

  async loadSnapshot(): Promise<WorkspaceSnapshot> {
    const [aRes, iRes, hRes, auRes] = await Promise.all([
      this.client.from("accounts").select("*").eq("workspace_id", this.workspaceId).order("account_name"),
      this.client.from("importers").select("*").eq("workspace_id", this.workspaceId).order("consignee_name"),
      this.client.from("hts_records").select("*").eq("workspace_id", this.workspaceId).order("updated_at", { ascending: false }),
      this.client
        .from("audit_log")
        .select("*")
        .eq("workspace_id", this.workspaceId)
        .order("timestamp", { ascending: false })
        .limit(1000),
    ]);

    if (aRes.error) throw new Error(aRes.error.message);
    if (iRes.error) throw new Error(iRes.error.message);
    if (hRes.error) throw new Error(hRes.error.message);
    if (auRes.error) throw new Error(auRes.error.message);

    return {
      accounts: (aRes.data || []).map(accountFromRow),
      importers: (iRes.data || []).map(importerFromRow),
      hts: (hRes.data || []).map(htsFromRow),
      audit: (auRes.data || []).map(auditFromRow),
    };
  }

  async saveAccount(
    input: Omit<Account, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor?: string,
  ): Promise<Account> {
    const now = new Date().toISOString();
    let existing: Account | null = null;
    if (input.id) {
      const { data } = await this.client
        .from("accounts")
        .select("*")
        .eq("workspace_id", this.workspaceId)
        .eq("id", input.id)
        .maybeSingle();
      if (data) existing = accountFromRow(data);
    }

    const record: Account = {
      ...input,
      id: existing?.id || input.id || crypto.randomUUID(),
      feeRules: { ...DEFAULT_FEE_RULES, ...(input.feeRules || {}) },
      contacts: Array.isArray(input.contacts) ? input.contacts : existing?.contacts || [],
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const { error } = await this.client
      .from("accounts")
      .upsert(accountToRow(record, this.workspaceId));
    if (error) throw new Error(error.message);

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
    actor?: string,
  ): Promise<DeleteUndoToken | null> {
    const { data: targetRow } = await this.client
      .from("accounts")
      .select("*")
      .eq("workspace_id", this.workspaceId)
      .eq("id", id)
      .maybeSingle();
    if (!targetRow) return null;
    const target = accountFromRow(targetRow);

    const { data: impRows } = await this.client
      .from("importers")
      .select("*")
      .eq("workspace_id", this.workspaceId);
    const allImporters = (impRows || []).map(importerFromRow);
    const affected = allImporters.filter((i) => i.accountIds.includes(id));
    const previousImporters = affected.map((i) => ({ ...i, accountIds: [...i.accountIds] }));

    const now = new Date().toISOString();
    if (affected.length > 0) {
      const updates = affected.map((imp) => {
        const nextIds = imp.accountIds.filter((aid) => aid !== id);
        if (opts.reassignToAccountId && !nextIds.includes(opts.reassignToAccountId)) {
          nextIds.unshift(opts.reassignToAccountId);
        }
        return importerToRow({ ...imp, accountIds: nextIds, updatedAt: now }, this.workspaceId);
      });
      const { error: uErr } = await this.client.from("importers").upsert(updates);
      if (uErr) throw new Error(uErr.message);
    }

    const { error } = await this.client
      .from("accounts")
      .delete()
      .eq("workspace_id", this.workspaceId)
      .eq("id", id);
    if (error) throw new Error(error.message);

    await this.logAudit(
      "DELETE",
      "account",
      id,
      `Deleted account "${target.accountName}" (${affected.length} consignee links cleaned)`,
      actor,
    );
    return { kind: "account", account: target, previousImporters };
  }

  async saveImporter(
    input: Omit<Importer, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor?: string,
  ): Promise<Importer> {
    const now = new Date().toISOString();
    let existing: Importer | null = null;
    if (input.id) {
      const { data } = await this.client
        .from("importers")
        .select("*")
        .eq("workspace_id", this.workspaceId)
        .eq("id", input.id)
        .maybeSingle();
      if (data) existing = importerFromRow(data);
    }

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

    const { error } = await this.client
      .from("importers")
      .upsert(importerToRow(record, this.workspaceId));
    if (error) throw new Error(error.message);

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
    actor?: string,
  ): Promise<DeleteUndoToken | null> {
    const { data: targetRow } = await this.client
      .from("importers")
      .select("*")
      .eq("workspace_id", this.workspaceId)
      .eq("id", id)
      .maybeSingle();
    if (!targetRow) return null;
    const target = importerFromRow(targetRow);

    const { data: htsRows } = await this.client
      .from("hts_records")
      .select("*")
      .eq("workspace_id", this.workspaceId)
      .eq("importer_id", id);
    const linkedHts = (htsRows || []).map(htsFromRow);
    const previousHts = linkedHts.map((h) => ({ ...h }));

    if (opts.cascadeHts && linkedHts.length > 0) {
      const { error: hErr } = await this.client
        .from("hts_records")
        .delete()
        .eq("workspace_id", this.workspaceId)
        .eq("importer_id", id);
      if (hErr) throw new Error(hErr.message);
    }

    const { error } = await this.client
      .from("importers")
      .delete()
      .eq("workspace_id", this.workspaceId)
      .eq("id", id);
    if (error) throw new Error(error.message);

    await this.logAudit(
      "DELETE",
      "importer",
      id,
      `Deleted consignee "${target.consigneeName}" (${linkedHts.length} HTS lines ${opts.cascadeHts ? "deleted" : "unlinked"})`,
      actor,
    );
    return { kind: "importer", importer: target, previousHts };
  }

  async saveHts(
    input: Omit<HtsRecord, "id" | "createdAt" | "updatedAt"> & { id?: string },
    actor?: string,
  ): Promise<HtsRecord> {
    const now = new Date().toISOString();
    let existing: HtsRecord | null = null;
    if (input.id) {
      const { data } = await this.client
        .from("hts_records")
        .select("*")
        .eq("workspace_id", this.workspaceId)
        .eq("id", input.id)
        .maybeSingle();
      if (data) existing = htsFromRow(data);
    }

    const record: HtsRecord = {
      ...input,
      id: existing?.id || input.id || crypto.randomUUID(),
      htsCode: formatHts(input.htsCode),
      htsNorm: normalizeHts(input.htsCode),
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };

    const { error } = await this.client
      .from("hts_records")
      .upsert(htsToRow(record, this.workspaceId));
    if (error) throw new Error(error.message);

    await this.logAudit(
      existing ? "UPDATE" : "CREATE",
      "hts",
      record.id,
      `${existing ? "Updated" : "Created"} HTS ${record.htsCode}${record.sku ? ` (${record.sku})` : ""}`,
      actor,
    );
    return record;
  }

  async deleteHts(id: string, actor?: string): Promise<DeleteUndoToken | null> {
    const { data: targetRow } = await this.client
      .from("hts_records")
      .select("*")
      .eq("workspace_id", this.workspaceId)
      .eq("id", id)
      .maybeSingle();
    if (!targetRow) return null;
    const target = htsFromRow(targetRow);

    const { error } = await this.client
      .from("hts_records")
      .delete()
      .eq("workspace_id", this.workspaceId)
      .eq("id", id);
    if (error) throw new Error(error.message);

    await this.logAudit("DELETE", "hts", id, `Deleted HTS line ${target.htsCode}`, actor);
    return { kind: "hts", hts: target };
  }

  async undoDelete(token: DeleteUndoToken, actor?: string): Promise<void> {
    if (token.kind === "account") {
      const { error } = await this.client
        .from("accounts")
        .upsert(accountToRow(token.account, this.workspaceId));
      if (error) throw new Error(error.message);
      if (token.previousImporters.length > 0) {
        const { error: iErr } = await this.client
          .from("importers")
          .upsert(token.previousImporters.map((i) => importerToRow(i, this.workspaceId)));
        if (iErr) throw new Error(iErr.message);
      }
      await this.logAudit(
        "UNDO",
        "account",
        token.account.id,
        `Restored deleted account "${token.account.accountName}"`,
        actor,
      );
    } else if (token.kind === "importer") {
      const { error } = await this.client
        .from("importers")
        .upsert(importerToRow(token.importer, this.workspaceId));
      if (error) throw new Error(error.message);
      if (token.previousHts.length > 0) {
        const { error: hErr } = await this.client
          .from("hts_records")
          .upsert(token.previousHts.map((h) => htsToRow(h, this.workspaceId)));
        if (hErr) throw new Error(hErr.message);
      }
      await this.logAudit(
        "UNDO",
        "importer",
        token.importer.id,
        `Restored deleted consignee "${token.importer.consigneeName}"`,
        actor,
      );
    } else {
      const { error } = await this.client
        .from("hts_records")
        .upsert(htsToRow(token.hts, this.workspaceId));
      if (error) throw new Error(error.message);
      await this.logAudit("UNDO", "hts", token.hts.id, `Restored deleted HTS ${token.hts.htsCode}`, actor);
    }
  }

  async commitImport(
    preview: ImportPreview,
    actor?: string,
  ): Promise<{ created: number; updated: number }> {
    const now = new Date().toISOString();
    let created = 0;
    let updated = 0;

    if (preview.target === "accounts" && preview.accountsToUpsert.length > 0) {
      const rows = preview.accountsToUpsert.map((item) => {
        if (item.existingId) updated++;
        else created++;
        return accountToRow(
          { ...item.data, id: item.existingId || crypto.randomUUID(), createdAt: now, updatedAt: now },
          this.workspaceId,
        );
      });
      const { error } = await this.client.from("accounts").upsert(rows);
      if (error) throw new Error(error.message);
    } else if (preview.target === "importers" && preview.importersToUpsert.length > 0) {
      const rows = preview.importersToUpsert.map((item) => {
        if (item.existingId) updated++;
        else created++;
        return importerToRow(
          { ...item.data, id: item.existingId || crypto.randomUUID(), createdAt: now, updatedAt: now },
          this.workspaceId,
        );
      });
      const { error } = await this.client.from("importers").upsert(rows);
      if (error) throw new Error(error.message);
    } else if (preview.target === "hts" && preview.htsToUpsert.length > 0) {
      const { data: impRows } = await this.client
        .from("importers")
        .select("*")
        .eq("workspace_id", this.workspaceId);
      const impByName = new Map(
        (impRows || []).map((r) => [String(r.consignee_name || "").toLowerCase(), importerFromRow(r)]),
      );

      const newImporters: Importer[] = [];
      const htsRows = [];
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
            impByName.set(key, found);
            newImporters.push(found);
          }
          impId = found.id;
        }
        if (item.existingId) updated++;
        else created++;
        htsRows.push(
          htsToRow(
            {
              ...item.data,
              id: item.existingId || crypto.randomUUID(),
              importerId: impId,
              createdAt: now,
              updatedAt: now,
            },
            this.workspaceId,
          ),
        );
      }

      if (newImporters.length > 0) {
        const { error: iErr } = await this.client
          .from("importers")
          .upsert(newImporters.map((i) => importerToRow(i, this.workspaceId)));
        if (iErr) throw new Error(iErr.message);
      }
      const { error: hErr } = await this.client.from("hts_records").upsert(htsRows);
      if (hErr) throw new Error(hErr.message);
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
    actor?: string,
  ): Promise<{ accounts: number; importers: number; hts: number; sourceVersion: number }> {
    const normalized = normalizeBackupPayload(payload);
    if (mode === "replace") {
      await this.wipeAll(actor);
    }
    if (normalized.accounts.length > 0) {
      const { error } = await this.client
        .from("accounts")
        .upsert(normalized.accounts.map((a) => accountToRow(a, this.workspaceId)));
      if (error) throw new Error(error.message);
    }
    if (normalized.importers.length > 0) {
      const { error } = await this.client
        .from("importers")
        .upsert(normalized.importers.map((i) => importerToRow(i, this.workspaceId)));
      if (error) throw new Error(error.message);
    }
    if (normalized.hts.length > 0) {
      const { error } = await this.client
        .from("hts_records")
        .upsert(normalized.hts.map((h) => htsToRow(h, this.workspaceId)));
      if (error) throw new Error(error.message);
    }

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

  async wipeAll(actor?: string): Promise<void> {
    const { error } = await this.client.rpc("wipe_workspace", {
      p_workspace_id: this.workspaceId,
      p_actor: actor || this.defaultActor,
    });
    if (error) throw new Error(error.message);
  }

  async seedDemo(actor?: string): Promise<{ added: boolean }> {
    const { data: existing } = await this.client
      .from("accounts")
      .select("account_name")
      .eq("workspace_id", this.workspaceId)
      .eq("account_name", "Pacific Freight Forwarding")
      .limit(1);
    if (existing && existing.length > 0) return { added: false };

    const demo = buildDemoSeedData();
    const { error: aErr } = await this.client
      .from("accounts")
      .upsert(demo.accounts.map((a) => accountToRow(a, this.workspaceId)));
    if (aErr) throw new Error(aErr.message);

    const { error: iErr } = await this.client
      .from("importers")
      .upsert(demo.importers.map((i) => importerToRow(i, this.workspaceId)));
    if (iErr) throw new Error(iErr.message);

    const { error: hErr } = await this.client
      .from("hts_records")
      .upsert(demo.hts.map((h) => htsToRow(h, this.workspaceId)));
    if (hErr) throw new Error(hErr.message);

    await this.logAudit(
      "IMPORT",
      "system",
      "demo",
      `Loaded demo dataset (${demo.accounts.length} accounts, ${demo.importers.length} importers, ${demo.hts.length} HTS)`,
      actor,
    );
    return { added: true };
  }

  async loadEntryDraft(): Promise<EntryWorksheet | null> {
    const { data } = await this.client
      .from("workspace_meta")
      .select("value")
      .eq("workspace_id", this.workspaceId)
      .eq("key", "entry_draft")
      .maybeSingle();
    return (data?.value as EntryWorksheet) || null;
  }

  async saveEntryDraft(draft: EntryWorksheet): Promise<void> {
    await this.client.from("workspace_meta").upsert({
      workspace_id: this.workspaceId,
      key: "entry_draft",
      value: draft,
      updated_at: new Date().toISOString(),
    });
  }

  async loadCbpFeeOverride(): Promise<CbpFeeOverride | null> {
    const { data } = await this.client
      .from("workspace_meta")
      .select("value")
      .eq("workspace_id", this.workspaceId)
      .eq("key", "cbp_fee_override")
      .maybeSingle();
    return (data?.value as CbpFeeOverride) || null;
  }

  async saveCbpFeeOverride(override: CbpFeeOverride | null, actor?: string): Promise<void> {
    if (override) {
      const { error } = await this.client.from("workspace_meta").upsert({
        workspace_id: this.workspaceId,
        key: "cbp_fee_override",
        value: override,
        updated_at: new Date().toISOString(),
      });
      if (error) throw new Error(error.message);
    } else {
      const { error } = await this.client
        .from("workspace_meta")
        .delete()
        .eq("workspace_id", this.workspaceId)
        .eq("key", "cbp_fee_override");
      if (error) throw new Error(error.message);
    }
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
}
