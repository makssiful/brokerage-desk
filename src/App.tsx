import {
  Anchor,
  BookOpen,
  Building2,
  Database,
  FileSpreadsheet,
  History,
  Moon,
  RotateCcw,
  Search,
  Sun,
  Users,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityView } from "./components/ActivityView";
import { CommandPalette, type PaletteHit } from "./components/CommandPalette";
import { DataHubView } from "./components/DataHubView";
import { EntryBuilderView } from "./components/EntryBuilderView";
import { LookupView } from "./components/LookupView";
import { RecordModal, type ModalState } from "./components/RecordModal";
import { AccountsView, HtsReferenceView, ImportersView } from "./components/TablesViews";
import { ToolsView } from "./components/ToolsView";
import { resolveCbpFeeSchedule, toLocalIsoDate, type CbpFeeOverride } from "./domain/cbpFees";
import {
  evaluateDateExpiry,
  formatHts,
  inferDefaultAdditionalDutyPct,
  isFullHts10,
  normalizeHts,
} from "./domain/tariffs";
import type {
  Account,
  EntryLine,
  EntryWorksheet,
  HtsRecord,
  Importer,
  WorkspaceSnapshot,
} from "./domain/types";
import type { UsitcHtsItem } from "./domain/usitc";
import { defaultRepository } from "./storage/indexedDbRepository";
import type { DeleteUndoToken } from "./storage/repository";

type TabId = "lookup" | "entry" | "accounts" | "importers" | "hts" | "tools" | "activity" | "data";

function createBlankWorksheet(): EntryWorksheet {
  return {
    id: crypto.randomUUID(),
    netchbRefNo: "",
    entryType: "01",
    entryDate: toLocalIsoDate(),
    portOfEntry: "",
    transportMode: "OCEAN",
    importerId: null,
    accountId: null,
    includeIsf: true,
    includeDisbursement: false,
    includeMessenger: false,
    lines: [],
    updatedAt: new Date().toISOString(),
  };
}

type DeletePrompt =
  | { kind: "account"; record: Account; linkedCount: number }
  | { kind: "importer"; record: Importer; linkedHtsCount: number }
  | { kind: "hts"; record: HtsRecord }
  | null;

interface ToastState {
  message: string;
  undoToken?: DeleteUndoToken;
}

export function App() {
  const [tab, setTab] = useState<TabId>("lookup");
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot>({
    accounts: [],
    importers: [],
    hts: [],
    audit: [],
  });
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [selectedImporterId, setSelectedImporterId] = useState("");
  const [worksheet, setWorksheet] = useState<EntryWorksheet>(createBlankWorksheet);
  const [feeOverride, setFeeOverride] = useState<CbpFeeOverride | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [deletePrompt, setDeletePrompt] = useState<DeletePrompt>(null);
  const [reassignAcctId, setReassignAcctId] = useState("");
  const [cascadeDeleteHts, setCascadeDeleteHts] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    localStorage.getItem("bd_theme") === "light" ? "light" : "dark",
  );

  const notify = useCallback((message: string, undoToken?: DeleteUndoToken) => {
    setToast({ message, undoToken });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.undoToken ? 10000 : 3800;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("bd_theme", theme);
  }, [theme]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchInput), 140);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const refresh = useCallback(async () => {
    const snap = await defaultRepository.loadSnapshot();
    setSnapshot(snap);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const { migratedFromV1 } = await defaultRepository.init();
        await refresh();
        const [draft, savedOverride] = await Promise.all([
          defaultRepository.loadEntryDraft(),
          defaultRepository.loadCbpFeeOverride(),
        ]);
        if (draft) {
          setWorksheet({
            ...createBlankWorksheet(),
            ...draft,
            entryDate: draft.entryDate || toLocalIsoDate(),
            lines: (draft.lines || []).map((l) => ({ ...l, adcvdCaseNo: l.adcvdCaseNo || "" })),
          });
        }
        if (savedOverride) setFeeOverride(savedOverride);
        setReady(true);
        if (migratedFromV1) {
          notify("Automatically migrated existing Brokerage Desk v1 data with all links intact.");
        }
      } catch (err) {
        setInitError(String(err));
      }
    })();
  }, [refresh, notify]);

  const handleWorksheetChange = useCallback((next: EntryWorksheet) => {
    setWorksheet(next);
    defaultRepository.saveEntryDraft(next).catch(() => {});
  }, []);

  const feeSchedule = useMemo(() => resolveCbpFeeSchedule(new Date(), feeOverride), [feeOverride]);

  // Exact match with ToolsView's Compliance & Data Hygiene Queue count
  const hygieneCount = useMemo(() => {
    let n = feeSchedule.isStale ? 1 : 0;
    for (const imp of snapshot.importers) {
      const poaExp = evaluateDateExpiry(imp.poaExpiry, 60);
      if (imp.poaStatus !== "ACTIVE" || poaExp.status === "EXPIRED" || poaExp.status === "EXPIRING_SOON") n++;
      if (imp.bondType === "CONTINUOUS") {
        const bondExp = evaluateDateExpiry(imp.bondExpiry, 60);
        if (bondExp.status === "EXPIRED" || bondExp.status === "EXPIRING_SOON") n++;
      }
      if (imp.accountIds.length === 0) n++;
    }
    for (const h of snapshot.hts) {
      if (!isFullHts10(h.htsCode) || !h.countryOfOrigin) n++;
    }
    return n;
  }, [snapshot.importers, snapshot.hts, feeSchedule.isStale]);

  const handleCopyHts = useCallback(
    async (code: string) => {
      try {
        await navigator.clipboard.writeText(code);
        notify(`Copied HTS ${code}`);
      } catch {
        notify(`Could not access clipboard for ${code}`);
      }
    },
    [notify],
  );

  const handleStartEntry = (imp: Importer, primaryAccount?: Account) => {
    const next: EntryWorksheet = {
      ...worksheet,
      importerId: imp.id,
      accountId: primaryAccount?.id || imp.accountIds[0] || null,
      portOfEntry: imp.defaultPort || worksheet.portOfEntry,
      updatedAt: new Date().toISOString(),
    };
    handleWorksheetChange(next);
    setTab("entry");
    notify(`Entry worksheet loaded for ${imp.consigneeName}.`);
  };

  const handleAddHtsToEntry = (rec: HtsRecord, imp?: Importer) => {
    const nextLine: EntryLine = {
      id: crypto.randomUUID(),
      lineNo: worksheet.lines.length + 1,
      invoiceNo: worksheet.lines[worksheet.lines.length - 1]?.invoiceNo || "INV-1",
      sku: rec.sku,
      htsCode: rec.htsCode,
      secondaryHts: rec.secondaryHts,
      description: rec.itemDesc,
      enteredValue: 0,
      countryOfOrigin: rec.countryOfOrigin,
      manufacturerId: rec.manufacturerId,
      quantity1: 0,
      uom1: rec.unit1 || "NO",
      quantity2: 0,
      uom2: rec.unit2,
      grossWeightKg: 0,
      specialProgram: rec.specialProgram,
      dutyRate: rec.dutyRate,
      additionalDutyPct: inferDefaultAdditionalDutyPct(rec.flags, rec.countryOfOrigin),
      adcvdCaseNo: rec.adcvdCaseNo || "",
      flags: [...rec.flags],
      matchedHtsId: rec.id,
      notes: rec.itemNotes,
    };
    handleWorksheetChange({
      ...worksheet,
      importerId: worksheet.importerId || imp?.id || rec.importerId || null,
      accountId: worksheet.accountId || imp?.accountIds[0] || null,
      portOfEntry: worksheet.portOfEntry || imp?.defaultPort || "",
      lines: [...worksheet.lines, nextLine],
      updatedAt: new Date().toISOString(),
    });
    notify(`Added ${rec.htsCode} to NetCHB Entry Builder.`);
  };

  const handleAddUsitcToEntry = (item: UsitcHtsItem) => {
    const nextLine: EntryLine = {
      id: crypto.randomUUID(),
      lineNo: worksheet.lines.length + 1,
      invoiceNo: worksheet.lines[worksheet.lines.length - 1]?.invoiceNo || "INV-1",
      sku: "",
      htsCode: formatHts(item.htsno),
      secondaryHts: "",
      description: item.description,
      enteredValue: 0,
      countryOfOrigin: "",
      manufacturerId: "",
      quantity1: 0,
      uom1: (item.units[0] || "NO").replace(".", "").toUpperCase(),
      quantity2: 0,
      uom2: (item.units[1] || "").replace(".", "").toUpperCase(),
      grossWeightKg: 0,
      specialProgram: "",
      dutyRate: item.general,
      additionalDutyPct: 0,
      adcvdCaseNo: "",
      flags: [],
      matchedHtsId: null,
      notes: item.additionalDuties ? `USITC note: ${item.additionalDuties}` : "",
    };
    handleWorksheetChange({
      ...worksheet,
      lines: [...worksheet.lines, nextLine],
      updatedAt: new Date().toISOString(),
    });
    setTab("entry");
    notify(`Added USITC ${formatHts(item.htsno)} to NetCHB Entry Builder.`);
  };

  const handleSaveLineToPrecedent = async (
    line: EntryLine,
    importerId: string | null,
    netchbRefNo: string,
  ) => {
    if (!line.htsCode.trim()) {
      notify("Enter an HTS code before saving to precedent.");
      return;
    }
    await defaultRepository.saveHts({
      importerId,
      sku: line.sku,
      netchbRefNo,
      htsCode: line.htsCode,
      htsNorm: normalizeHts(line.htsCode),
      secondaryHts: line.secondaryHts,
      itemDesc: line.description,
      countryOfOrigin: line.countryOfOrigin,
      manufacturerId: line.manufacturerId,
      specialProgram: line.specialProgram,
      dutyRate: line.dutyRate,
      flags: line.flags,
      adcvdCaseNo: line.adcvdCaseNo || "",
      unit1: line.uom1,
      unit2: line.uom2,
      rulingRef: "",
      verifiedBy: "",
      verifiedAt: "",
      itemNotes: line.notes,
    });
    await refresh();
    notify(`Saved ${formatHts(line.htsCode)} to HTS Precedent library.`);
  };

  const handlePaletteSelect = (hit: PaletteHit) => {
    if (hit.kind === "importer") {
      setSelectedImporterId(hit.id);
      setTab("lookup");
    } else if (hit.kind === "account") {
      const acct = snapshot.accounts.find((a) => a.id === hit.id);
      setTab("accounts");
      if (acct) setModal({ kind: "account", record: acct });
    } else {
      const rec = snapshot.hts.find((h) => h.id === hit.id);
      setTab("hts");
      if (rec) setModal({ kind: "hts", record: rec });
    }
  };

  const executeDelete = async () => {
    if (!deletePrompt) return;
    let token: DeleteUndoToken | null = null;
    let label = "";

    if (deletePrompt.kind === "account") {
      token = await defaultRepository.deleteAccount(deletePrompt.record.id, {
        reassignToAccountId: reassignAcctId || null,
      });
      label = `Deleted account "${deletePrompt.record.accountName}".`;
    } else if (deletePrompt.kind === "importer") {
      token = await defaultRepository.deleteImporter(deletePrompt.record.id, {
        cascadeHts: cascadeDeleteHts,
      });
      if (selectedImporterId === deletePrompt.record.id) setSelectedImporterId("");
      label = `Deleted consignee "${deletePrompt.record.consigneeName}".`;
    } else {
      token = await defaultRepository.deleteHts(deletePrompt.record.id);
      label = `Deleted HTS ${deletePrompt.record.htsCode}.`;
    }

    setDeletePrompt(null);
    setReassignAcctId("");
    setCascadeDeleteHts(false);
    await refresh();
    notify(label, token || undefined);
  };

  const handleUndoDelete = async () => {
    if (!toast?.undoToken) return;
    const tok = toast.undoToken;
    setToast(null);
    await defaultRepository.undoDelete(tok);
    await refresh();
    notify("Restored deleted record and links.");
  };

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Anchor size={16} />
          </div>
          <div>
            <h1>Brokerage Desk</h1>
            <span className="brand-sub">NetCHB Customs Helper · v2</span>
          </div>
        </div>

        <span className="tag mono">
          {snapshot.accounts.length} accts · {snapshot.importers.length} importers · {snapshot.hts.length} HTS
        </span>

        <div className="search-wrap">
          <Search size={15} />
          <input
            className="search-input"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Filter tables (accounts, consignees, EIN, SKU, HTS)…"
          />
          <button
            type="button"
            className="kbd-hint"
            onClick={() => setPaletteOpen(true)}
            title="Open Quick Command Palette"
          >
            Ctrl+K
          </button>
        </div>

        <div className="topbar-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            title="Toggle light / dark theme"
          >
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </header>

      <nav className="tabs" aria-label="Workspace navigation">
        <button type="button" className={`tab-btn ${tab === "lookup" ? "active" : ""}`} onClick={() => setTab("lookup")}>
          <Search size={14} /> Lookup
        </button>
        <button type="button" className={`tab-btn ${tab === "entry" ? "active" : ""}`} onClick={() => setTab("entry")}>
          <FileSpreadsheet size={14} /> NetCHB Entry
          {worksheet.lines.length > 0 && <span className="pill blue" style={{ margin: 0 }}>{worksheet.lines.length}</span>}
        </button>
        <button type="button" className={`tab-btn ${tab === "accounts" ? "active" : ""}`} onClick={() => setTab("accounts")}>
          <Building2 size={14} /> Accounts
        </button>
        <button type="button" className={`tab-btn ${tab === "importers" ? "active" : ""}`} onClick={() => setTab("importers")}>
          <Users size={14} /> POA Importers
        </button>
        <button type="button" className={`tab-btn ${tab === "hts" ? "active" : ""}`} onClick={() => setTab("hts")}>
          <BookOpen size={14} /> HTS Reference
        </button>
        <button type="button" className={`tab-btn ${tab === "tools" ? "active" : ""}`} onClick={() => setTab("tools")}>
          <Wrench size={14} /> Broker Tools
          {hygieneCount > 0 && <span className="tab-badge">{hygieneCount}</span>}
        </button>
        <button type="button" className={`tab-btn ${tab === "activity" ? "active" : ""}`} onClick={() => setTab("activity")}>
          <History size={14} /> Activity
        </button>
        <button type="button" className={`tab-btn ${tab === "data" ? "active" : ""}`} onClick={() => setTab("data")}>
          <Database size={14} /> Import / Export
        </button>
      </nav>

      <main className="main">
        {initError ? (
          <div className="banner bad">
            <div>
              <strong>IndexedDB unavailable</strong>
              <div>{initError}</div>
            </div>
          </div>
        ) : !ready ? (
          <div className="empty">Loading Brokerage Desk…</div>
        ) : (
          <>
            {tab === "lookup" && (
              <LookupView
                accounts={snapshot.accounts}
                importers={snapshot.importers}
                hts={snapshot.hts}
                feeSchedule={feeSchedule}
                selectedImporterId={selectedImporterId}
                onSelectImporter={setSelectedImporterId}
                onEditAccount={(a) => setModal({ kind: "account", record: a })}
                onEditImporter={(i) => setModal({ kind: "importer", record: i })}
                onEditHts={(h) => setModal({ kind: "hts", record: h })}
                onNewHtsForImporter={(id) => setModal({ kind: "hts", presetImporterId: id })}
                onStartEntry={handleStartEntry}
                onAddHtsToEntry={handleAddHtsToEntry}
                onCopyHts={handleCopyHts}
                onOpenTools={() => setTab("tools")}
              />
            )}

            {tab === "entry" && (
              <EntryBuilderView
                worksheet={worksheet}
                onChange={handleWorksheetChange}
                accounts={snapshot.accounts}
                importers={snapshot.importers}
                hts={snapshot.hts}
                feeOverride={feeOverride}
                onSaveLineToPrecedent={handleSaveLineToPrecedent}
                onNotify={notify}
              />
            )}

            {tab === "accounts" && (
              <AccountsView
                accounts={snapshot.accounts}
                importers={snapshot.importers}
                filter={debouncedSearch}
                onNew={() => setModal({ kind: "account" })}
                onEdit={(a) => setModal({ kind: "account", record: a })}
                onDelete={(a) =>
                  setDeletePrompt({
                    kind: "account",
                    record: a,
                    linkedCount: snapshot.importers.filter((i) => i.accountIds.includes(a.id)).length,
                  })
                }
              />
            )}

            {tab === "importers" && (
              <ImportersView
                accounts={snapshot.accounts}
                importers={snapshot.importers}
                hts={snapshot.hts}
                filter={debouncedSearch}
                onNew={() => setModal({ kind: "importer" })}
                onEdit={(i) => setModal({ kind: "importer", record: i })}
                onDelete={(i) =>
                  setDeletePrompt({
                    kind: "importer",
                    record: i,
                    linkedHtsCount: snapshot.hts.filter((h) => h.importerId === i.id).length,
                  })
                }
                onOpenLookup={(id) => {
                  setSelectedImporterId(id);
                  setTab("lookup");
                }}
              />
            )}

            {tab === "hts" && (
              <HtsReferenceView
                importers={snapshot.importers}
                hts={snapshot.hts}
                filter={debouncedSearch}
                onNew={() => setModal({ kind: "hts" })}
                onEdit={(h) => setModal({ kind: "hts", record: h })}
                onDelete={(h) => setDeletePrompt({ kind: "hts", record: h })}
                onAddToEntry={handleAddHtsToEntry}
                onCopyHts={handleCopyHts}
              />
            )}

            {tab === "tools" && (
              <ToolsView
                accounts={snapshot.accounts}
                importers={snapshot.importers}
                hts={snapshot.hts}
                feeSchedule={feeSchedule}
                onSaveFeeOverride={async (next) => {
                  await defaultRepository.saveCbpFeeOverride(next);
                  setFeeOverride(next);
                  await refresh();
                }}
                onApplyUsitcDriftUpdate={async (record, live) => {
                  await defaultRepository.saveHts({
                    ...record,
                    dutyRate: live.general || record.dutyRate,
                    unit1: live.units[0] ? live.units[0].replace(".", "").toUpperCase() : record.unit1,
                    unit2: live.units[1] ? live.units[1].replace(".", "").toUpperCase() : "",
                    verifiedAt: new Date().toISOString().slice(0, 10),
                  });
                  await refresh();
                  notify(`Updated ${record.htsCode} from live USITC (${live.general || "unchanged"}).`);
                }}
                onEditImporter={(i) => setModal({ kind: "importer", record: i })}
                onEditHts={(h) => setModal({ kind: "hts", record: h })}
                onSaveUsitcAsHts={(item) =>
                  setModal({
                    kind: "hts",
                    presetImporterId: selectedImporterId || undefined,
                    presetDraft: {
                      htsCode: formatHts(item.htsno),
                      itemDesc: item.description,
                      dutyRate: item.general,
                      unit1: (item.units[0] || "").replace(".", "").toUpperCase(),
                      unit2: (item.units[1] || "").replace(".", "").toUpperCase(),
                      itemNotes: item.additionalDuties ? `USITC: ${item.additionalDuties}` : "",
                    },
                  })
                }
                onAddUsitcToEntry={handleAddUsitcToEntry}
                onNotify={notify}
              />
            )}

            {tab === "activity" && <ActivityView audit={snapshot.audit} />}

            {tab === "data" && (
              <DataHubView
                accounts={snapshot.accounts}
                importers={snapshot.importers}
                hts={snapshot.hts}
                audit={snapshot.audit}
                onCommitImport={async (preview) => {
                  const res = await defaultRepository.commitImport(preview);
                  await refresh();
                  return res;
                }}
                onRestoreBackup={async (payload, mode) => {
                  const res = await defaultRepository.restoreBackup(payload, mode);
                  await refresh();
                  return res;
                }}
                onSeedDemo={async () => {
                  const res = await defaultRepository.seedDemo();
                  await refresh();
                  notify(
                    res.added
                      ? "Loaded demo accounts, POA importers, and HTS precedent."
                      : "Demo dataset is already loaded (skipped duplicates).",
                  );
                }}
                onWipeAll={async () => {
                  await defaultRepository.wipeAll();
                  setSelectedImporterId("");
                  setWorksheet(createBlankWorksheet());
                  setFeeOverride(null);
                  await refresh();
                  notify("All local workspace data and overrides wiped.");
                }}
                onNotify={notify}
              />
            )}
          </>
        )}
      </main>

      <RecordModal
        modal={modal}
        accounts={snapshot.accounts}
        importers={snapshot.importers}
        onClose={() => setModal(null)}
        onSaveAccount={async (data) => {
          await defaultRepository.saveAccount(data);
          await refresh();
          notify(`Saved account "${data.accountName}".`);
        }}
        onSaveImporter={async (data) => {
          const saved = await defaultRepository.saveImporter(data);
          await refresh();
          if (!selectedImporterId) setSelectedImporterId(saved.id);
          notify(`Saved consignee "${data.consigneeName}".`);
        }}
        onSaveHts={async (data, newConsigneeName) => {
          let importerId = data.importerId;
          if (newConsigneeName) {
            const createdImp = await defaultRepository.saveImporter({
              consigneeName: newConsigneeName,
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
            });
            importerId = createdImp.id;
          }
          await defaultRepository.saveHts({ ...data, importerId });
          await refresh();
          notify(`Saved HTS ${formatHts(data.htsCode)}.`);
        }}
      />

      {/* Safe relational delete modal */}
      {deletePrompt && (
        <div className="mask" onClick={() => setDeletePrompt(null)} role="dialog" aria-modal="true">
          <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>Confirm Delete</h2>
            </div>
            {deletePrompt.kind === "account" && (
              <div>
                <p style={{ marginTop: 0 }}>
                  Delete account <strong>{deletePrompt.record.accountName}</strong>?
                </p>
                {deletePrompt.linkedCount > 0 && (
                  <div className="field" style={{ marginTop: 10 }}>
                    <label>
                      {deletePrompt.linkedCount} linked consignee(s) will lose this account link. Optionally reassign to:
                    </label>
                    <select
                      className="input"
                      value={reassignAcctId}
                      onChange={(e) => setReassignAcctId(e.target.value)}
                    >
                      <option value="">Leave unlinked</option>
                      {snapshot.accounts
                        .filter((a) => a.id !== deletePrompt.record.id)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.accountName}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>
            )}
            {deletePrompt.kind === "importer" && (
              <div>
                <p style={{ marginTop: 0 }}>
                  Delete consignee <strong>{deletePrompt.record.consigneeName}</strong>?
                </p>
                {deletePrompt.linkedHtsCount > 0 && (
                  <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={cascadeDeleteHts}
                      onChange={(e) => setCascadeDeleteHts(e.target.checked)}
                    />
                    Also delete {deletePrompt.linkedHtsCount} linked HTS precedent row(s) (unchecked keeps them unlinked)
                  </label>
                )}
              </div>
            )}
            {deletePrompt.kind === "hts" && (
              <p style={{ marginTop: 0 }}>
                Delete HTS line <strong className="mono">{deletePrompt.record.htsCode}</strong>?
              </p>
            )}
            <div className="hint" style={{ marginTop: 10 }}>
              You can click <b>Undo</b> in the notification bar right after deleting to restore the record and its links.
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-ghost" onClick={() => setDeletePrompt(null)}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={executeDelete}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        accounts={snapshot.accounts}
        importers={snapshot.importers}
        hts={snapshot.hts}
        onSelect={handlePaletteSelect}
      />

      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          {toast.undoToken && (
            <button type="button" className="btn btn-primary btn-sm" onClick={handleUndoDelete}>
              <RotateCcw size={12} /> Undo
            </button>
          )}
        </div>
      )}
    </div>
  );
}
