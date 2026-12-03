import { Database, Download, FileUp, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
  previewImport,
  type DuplicateStrategy,
  type ImportPreview,
  type ImportTarget,
} from "../domain/parsers";
import type { RolePermissions } from "../domain/permissions";
import type {
  Account,
  AuditEntry,
  BackupPayloadV1,
  BackupPayloadV2,
  HtsRecord,
  Importer,
} from "../domain/types";
import type { RestoreMode } from "../storage/repository";

export function DataHubView({
  accounts,
  importers,
  hts,
  audit,
  permissions,
  onCommitImport,
  onRestoreBackup,
  onSeedDemo,
  onWipeAll,
  onNotify,
}: {
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  audit: AuditEntry[];
  permissions: RolePermissions;
  onCommitImport: (preview: ImportPreview) => Promise<{ created: number; updated: number }>;
  onRestoreBackup: (
    payload: BackupPayloadV2 | BackupPayloadV1,
    mode: RestoreMode,
  ) => Promise<{ accounts: number; importers: number; hts: number; sourceVersion: number }>;
  onSeedDemo: () => Promise<void>;
  onWipeAll: () => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [target, setTarget] = useState<ImportTarget>("accounts");
  const [rawText, setRawText] = useState("");
  const [multiHts, setMultiHts] = useState(true);
  const [dupStrategy, setDupStrategy] = useState<DuplicateStrategy>("skip");
  const [restoreMode, setRestoreMode] = useState<RestoreMode>("merge");
  const [importing, setImporting] = useState(false);
  const [wipeModalOpen, setWipeModalOpen] = useState(false);
  const [wipeInput, setWipeInput] = useState("");

  const csvFileRef = useRef<HTMLInputElement>(null);
  const jsonFileRef = useRef<HTMLInputElement>(null);

  const preview = useMemo<ImportPreview | null>(() => {
    if (!rawText.trim()) return null;
    return previewImport(
      rawText,
      target,
      { accounts, importers, hts },
      { multiHtsColumns: multiHts, duplicateStrategy: dupStrategy },
    );
  }, [rawText, target, accounts, importers, hts, multiHts, dupStrategy]);

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawText(text);
    e.target.value = "";
  };

  const handleCommit = async () => {
    if (!preview || preview.error) return;
    setImporting(true);
    try {
      const res = await onCommitImport(preview);
      setRawText("");
      onNotify(
        `Imported ${target}: ${res.created} new, ${res.updated} updated${
          preview.duplicateCount ? `, ${preview.duplicateCount} duplicate(s) skipped` : ""
        }.`,
      );
    } finally {
      setImporting(false);
    }
  };

  const handleExportJson = () => {
    const payload: BackupPayloadV2 = {
      _meta: { app: "brokerage_desk", version: 2, exported: new Date().toISOString() },
      accounts,
      importers,
      hts,
      audit,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `brokerage-desk-v2-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify("Exported full v2 JSON backup with UUID relationships & audit trail.");
  };

  const handleJsonUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = await onRestoreBackup(parsed, restoreMode);
      onNotify(
        `Restored v${res.sourceVersion} backup (${restoreMode}): ${res.accounts} accounts, ${res.importers} importers, ${res.hts} HTS lines.`,
      );
    } catch (err) {
      onNotify(`Restore failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      e.target.value = "";
    }
  };

  const confirmWipe = async () => {
    if (wipeInput.trim() !== "WIPE") return;
    setWipeModalOpen(false);
    setWipeInput("");
    await onWipeAll();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Unified Smart Import (Excel Paste + CSV Upload + Dry-Run Preview) */}
      <div className="card">
        <div className="card-header">
          <h3>Smart Import — Paste from Excel (TSV) or Upload CSV with Dry-Run Preview</h3>
          <div>
            <input
              ref={csvFileRef}
              type="file"
              accept=".csv,.tsv,text/csv,text/tab-separated-values"
              style={{ display: "none" }}
              onChange={handleCsvUpload}
            />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => csvFileRef.current?.click()}>
              <FileUp size={14} /> Load CSV / TSV File
            </button>
          </div>
        </div>
        <p className="hint" style={{ marginTop: 0 }}>
          Auto-detects tabs (Excel copy/paste) or commas (CSV), preserves multi-line quoted cells, prevents column
          collisions, skips rows already on file by default, and previews every create/update/duplicate before saving.
        </p>

        <div className="toolbar">
          <select
            className="input"
            style={{ maxWidth: 280 }}
            value={target}
            onChange={(e) => setTarget(e.target.value as ImportTarget)}
          >
            <option value="accounts">Target: ACCOUNTS (Forwarders / Direct)</option>
            <option value="importers">Target: POA IMPORTERS (Consignees)</option>
            <option value="hts">Target: HTS CLASSIFICATION PRECEDENT</option>
          </select>

          <select
            className="input"
            style={{ maxWidth: 280 }}
            value={dupStrategy}
            onChange={(e) => setDupStrategy(e.target.value as DuplicateStrategy)}
          >
            <option value="skip">Duplicates: Skip rows already on file</option>
            <option value="upsert">Duplicates: Update existing (Upsert)</option>
          </select>

          {target === "hts" && (
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
              <input type="checkbox" checked={multiHts} onChange={(e) => setMultiHts(e.target.checked)} />
              One row per HTS column (uncheck to keep richest 10-digit code)
            </label>
          )}
        </div>

        <textarea
          className="input mono"
          style={{ minHeight: 135 }}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder="Paste cells from Excel (Ctrl+V) or click Load CSV / TSV File above… Header row required."
        />

        {preview && (
          <div style={{ marginTop: 12 }}>
            {preview.error ? (
              <div className="banner bad">
                <div>
                  <strong>{preview.error}</strong>
                  {preview.headers.length > 0 && (
                    <div className="hint mono" style={{ marginTop: 4 }}>
                      Headers seen: {preview.headers.slice(0, 14).join(" | ")}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="banner info">
                <div style={{ width: "100%" }}>
                  <strong>
                    Dry-Run Preview: {preview.createCount} new · {preview.updateCount} updated ·{" "}
                    {preview.duplicateCount} duplicate{preview.duplicateCount === 1 ? "" : "s"}
                    {preview.skipCount > 0 ? ` · ${preview.skipCount} blank skipped` : ""}
                  </strong>
                  <div className="hint" style={{ marginTop: 4 }}>
                    Matched fields: <code className="mono">{preview.matchedFields.join(", ") || "none"}</code>
                  </div>
                  {preview.warnings.length > 0 && (
                    <div className="hint" style={{ marginTop: 4, color: "var(--warn)" }}>
                      {preview.warnings.slice(0, 5).join(" · ")}
                      {preview.warnings.length > 5 ? ` (+${preview.warnings.length - 5} more)` : ""}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="toolbar" style={{ marginTop: 10, marginBottom: 0 }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={
              !permissions.canImport ||
              !preview ||
              Boolean(preview.error) ||
              importing ||
              preview.createCount + preview.updateCount === 0
            }
            title={!permissions.canImport ? "Viewers have read-only access" : undefined}
            onClick={handleCommit}
          >
            {importing ? "Importing…" : `Commit Import (${(preview?.createCount || 0) + (preview?.updateCount || 0)} rows)`}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => setRawText("")} disabled={!rawText}>
            Clear
          </button>
        </div>
      </div>

      {/* Backup, Restore & Workspace Management */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3>
              <Database size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
              Backup &amp; Restore (v1 &amp; v2 Compatible)
            </h3>
          </div>
          <p className="hint" style={{ marginTop: 0 }}>
            All records use immutable UUIDs so backups preserve 100% of Account ↔ Consignee ↔ HTS links and Activity history.
            Legacy Brokerage Desk v1 JSON exports are automatically remapped cleanly on restore.
          </p>
          <div className="toolbar" style={{ marginBottom: 10 }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
              <input
                type="radio"
                name="restoreMode"
                checked={restoreMode === "merge"}
                onChange={() => setRestoreMode("merge")}
              />
              Merge with existing data
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
              <input
                type="radio"
                name="restoreMode"
                checked={restoreMode === "replace"}
                onChange={() => setRestoreMode("replace")}
              />
              Replace all local data
            </label>
          </div>
          <div className="toolbar" style={{ marginBottom: 0 }}>
            <button type="button" className="btn btn-primary" onClick={handleExportJson}>
              <Download size={14} /> Export JSON Backup
            </button>
            <input
              ref={jsonFileRef}
              type="file"
              accept=".json,application/json"
              style={{ display: "none" }}
              onChange={handleJsonUpload}
            />
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!permissions.canImport || (restoreMode === "replace" && !permissions.canWipe)}
              title={
                !permissions.canImport
                  ? "Viewers cannot restore backups"
                  : restoreMode === "replace" && !permissions.canWipe
                    ? "Only Owners and Editors can replace all workspace data"
                    : undefined
              }
              onClick={() => jsonFileRef.current?.click()}
            >
              <RotateCcw size={14} /> Restore JSON
            </button>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Demo Dataset &amp; Danger Zone</h3>
          </div>
          <p className="hint" style={{ marginTop: 0 }}>
            Loads 2 accounts (with contacts &amp; fee schedules), 3 POA importers (with signed dates, standing doc reqs,
            and an expiring POA alert), and 4 HTS precedent lines. Re-clicking skips if already loaded.
          </p>
          <div className="toolbar" style={{ marginBottom: 0 }}>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!permissions.canImport}
              title={!permissions.canImport ? "Viewers have read-only access" : undefined}
              onClick={onSeedDemo}
            >
              <Sparkles size={14} /> Load Demo Dataset
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={!permissions.canWipe}
              title={!permissions.canWipe ? "Only Workspace Owners and Editors can wipe the database" : undefined}
              onClick={() => {
                setWipeInput("");
                setWipeModalOpen(true);
              }}
            >
              <Trash2 size={14} /> Wipe Everything
            </button>
          </div>
          {!permissions.canWipe && (
            <div className="hint" style={{ marginTop: 8 }}>
              Only Workspace Owners and Editors can wipe the database.
            </div>
          )}
        </div>
      </div>

      {/* Type WIPE safety modal */}
      {wipeModalOpen && (
        <div
          className="mask"
          onClick={() => setWipeModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Confirm database wipe"
        >
          <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Wipe All Local Data</h2>
            </div>
            <div className="banner bad">
              <div>
                This permanently deletes all Accounts, POA Importers, HTS Precedent, active entry drafts, and custom CBP fee overrides. Export a JSON backup first.
              </div>
            </div>
            <div className="field">
              <label>
                Type <span className="mono">WIPE</span> to confirm
              </label>
              <input
                className="input mono"
                autoFocus
                value={wipeInput}
                onChange={(e) => setWipeInput(e.target.value)}
                placeholder="WIPE"
              />
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setWipeModalOpen(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={wipeInput.trim() !== "WIPE"}
                onClick={confirmWipe}
              >
                Permanently Wipe Database
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
