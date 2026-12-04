import NumberFlow from "@number-flow/react";
import type { User } from "@supabase/supabase-js";
import {
  Anchor,
  BookOpen,
  Building2,
  Cloud,
  Database,
  Eye,
  FileSpreadsheet,
  HardDrive,
  History,
  Moon,
  RotateCcw,
  Search,
  Share2,
  Sun,
  Users,
  Wrench,
} from "lucide-react";
import { AnimatePresence, motion, MotionConfig } from "motion/react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CommandPalette, type PaletteHit } from "./components/CommandPalette";
import { LookupView } from "./components/LookupView";
import { RecordModal, type ModalState } from "./components/RecordModal";
import { AccountsView, HtsReferenceView, ImportersView } from "./components/TablesViews";

const ActivityView = lazy(() => import("./components/ActivityView").then((m) => ({ default: m.ActivityView })));
const DataHubView = lazy(() => import("./components/DataHubView").then((m) => ({ default: m.DataHubView })));
const EntryBuilderView = lazy(() =>
  import("./components/EntryBuilderView").then((m) => ({ default: m.EntryBuilderView })),
);
const ShareModal = lazy(() => import("./components/ShareModal").then((m) => ({ default: m.ShareModal })));
const ToolsView = lazy(() => import("./components/ToolsView").then((m) => ({ default: m.ToolsView })));
import { resolveCbpFeeSchedule, toLocalIsoDate, type CbpFeeOverride } from "./domain/cbpFees";
import { getRolePermissions, ROLE_LABELS, type WorkspaceRole } from "./domain/permissions";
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
import type { BrokerageRepository, DeleteUndoToken } from "./storage/repository";
import {
  getActorLabel,
  getSupabaseClient,
  isSupabaseConfigured,
  listUserWorkspaces,
  type WorkspaceSummary,
} from "./storage/supabaseClient";
import { SupabaseRepository } from "./storage/supabaseRepository";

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
  const [shareOpen, setShareOpen] = useState(false);
  const [deletePrompt, setDeletePrompt] = useState<DeletePrompt>(null);
  const [reassignAcctId, setReassignAcctId] = useState("");
  const [cascadeDeleteHts, setCascadeDeleteHts] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [toastPaused, setToastPaused] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">(() =>
    localStorage.getItem("bd_theme") === "light" ? "light" : "dark",
  );

  // Cloud / Shared Workspace state
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [storageMode, setStorageMode] = useState<"local" | "cloud">("local");
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceSummary | null>(null);
  const activeRepoRef = useRef<BrokerageRepository>(defaultRepository);

  const actor = useMemo(
    () => (storageMode === "cloud" ? getActorLabel(cloudUser) : "Local Broker"),
    [storageMode, cloudUser],
  );
  const activeRole: WorkspaceRole = storageMode === "cloud" ? activeWorkspace?.role || "viewer" : "owner";
  const permissions = useMemo(() => getRolePermissions(activeRole), [activeRole]);

  const notify = useCallback((message: string, undoToken?: DeleteUndoToken) => {
    setToastPaused(false);
    setToast({ message, undoToken });
  }, []);

  // Coyote time: pausing Undo toast timer while broker hovers to click Undo
  useEffect(() => {
    if (!toast || toastPaused) return;
    const ms = toast.undoToken ? 10000 : 3800;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast, toastPaused]);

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
    const snap = await activeRepoRef.current.loadSnapshot();
    setSnapshot(snap);
  }, []);

  const loadDraftAndOverride = useCallback(async () => {
    const [draft, savedOverride] = await Promise.all([
      activeRepoRef.current.loadEntryDraft(),
      activeRepoRef.current.loadCbpFeeOverride(),
    ]);
    if (draft) {
      setWorksheet({
        ...createBlankWorksheet(),
        ...draft,
        entryDate: draft.entryDate || toLocalIsoDate(),
        lines: (draft.lines || []).map((l) => ({ ...l, adcvdCaseNo: l.adcvdCaseNo || "" })),
      });
    } else {
      setWorksheet(createBlankWorksheet());
    }
    setFeeOverride(savedOverride);
  }, []);

  const refreshCloudWorkspaces = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.auth.getUser();
    const u = data.user || null;
    setCloudUser(u);
    if (!u) {
      setWorkspaces([]);
      setActiveWorkspace(null);
      setStorageMode("local");
      return;
    }
    try {
      const list = await listUserWorkspaces(supabase);
      setWorkspaces(list);
      const savedWsId = localStorage.getItem("bd_cloud_ws_id");
      const preferred = list.find((w) => w.id === savedWsId) || list[0] || null;
      if (preferred) {
        setActiveWorkspace(preferred);
        setStorageMode("cloud");
      }
    } catch (err) {
      notify(`Cloud workspaces error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [supabase, notify]);

  // Initial local boot + optional Supabase auth session restore
  useEffect(() => {
    (async () => {
      try {
        const { migratedFromV1 } = await defaultRepository.init();
        activeRepoRef.current = defaultRepository;
        await refresh();
        await loadDraftAndOverride();
        setReady(true);
        if (migratedFromV1) {
          notify("Automatically migrated existing Brokerage Desk v1 data with all links intact.");
        }
        if (supabase) {
          await refreshCloudWorkspaces();
        }
      } catch (err) {
        setInitError(String(err));
      }
    })();
  }, [refresh, loadDraftAndOverride, supabase, refreshCloudWorkspaces, notify]);

  // Watch Supabase Auth changes
  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setCloudUser(session?.user || null);
      if (session?.user) {
        refreshCloudWorkspaces();
      } else {
        setWorkspaces([]);
        setActiveWorkspace(null);
        setStorageMode("local");
      }
    });
    return () => data.subscription.unsubscribe();
  }, [supabase, refreshCloudWorkspaces]);

  // Swap active repository and attach live Supabase Realtime subscription when in cloud mode
  useEffect(() => {
    if (!ready) return;
    if (storageMode === "cloud" && supabase && activeWorkspace) {
      const cloudRepo = new SupabaseRepository(supabase, activeWorkspace.id, actor);
      activeRepoRef.current = cloudRepo;
      localStorage.setItem("bd_cloud_ws_id", activeWorkspace.id);
      let unsub: (() => void) | undefined;
      (async () => {
        try {
          await refresh();
          await loadDraftAndOverride();
          unsub = cloudRepo.subscribe(() => {
            refresh().catch(() => {});
            activeRepoRef.current.loadCbpFeeOverride().then(setFeeOverride).catch(() => {});
          });
        } catch (err) {
          notify(`Could not load shared workspace: ${err instanceof Error ? err.message : String(err)}`);
        }
      })();
      return () => {
        unsub?.();
      };
    } else {
      activeRepoRef.current = defaultRepository;
      refresh().catch(() => {});
      loadDraftAndOverride().catch(() => {});
    }
  }, [ready, storageMode, supabase, activeWorkspace, actor, refresh, loadDraftAndOverride, notify]);

  const handleWorksheetChange = useCallback(
    (next: EntryWorksheet) => {
      setWorksheet(next);
      if (permissions.canEdit) {
        activeRepoRef.current.saveEntryDraft(next).catch(() => {});
      }
    },
    [permissions.canEdit],
  );

  const feeSchedule = useMemo(() => resolveCbpFeeSchedule(new Date(), feeOverride), [feeOverride]);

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
    if (!permissions.canEdit) return;
    if (!line.htsCode.trim()) {
      notify("Enter an HTS code before saving to precedent.");
      return;
    }
    await activeRepoRef.current.saveHts(
      {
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
      },
      actor,
    );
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
      if (acct && permissions.canEdit) setModal({ kind: "account", record: acct });
    } else {
      const rec = snapshot.hts.find((h) => h.id === hit.id);
      setTab("hts");
      if (rec && permissions.canEdit) setModal({ kind: "hts", record: rec });
    }
  };

  const executeDelete = async () => {
    if (!deletePrompt || !permissions.canDelete) return;
    let token: DeleteUndoToken | null = null;
    let label = "";

    if (deletePrompt.kind === "account") {
      token = await activeRepoRef.current.deleteAccount(
        deletePrompt.record.id,
        { reassignToAccountId: reassignAcctId || null },
        actor,
      );
      label = `Deleted account "${deletePrompt.record.accountName}".`;
    } else if (deletePrompt.kind === "importer") {
      token = await activeRepoRef.current.deleteImporter(
        deletePrompt.record.id,
        { cascadeHts: cascadeDeleteHts },
        actor,
      );
      if (selectedImporterId === deletePrompt.record.id) setSelectedImporterId("");
      label = `Deleted consignee "${deletePrompt.record.consigneeName}".`;
    } else {
      token = await activeRepoRef.current.deleteHts(deletePrompt.record.id, actor);
      label = `Deleted HTS ${deletePrompt.record.htsCode}.`;
    }

    setDeletePrompt(null);
    setReassignAcctId("");
    setCascadeDeleteHts(false);
    await refresh();
    notify(label, token || undefined);
  };

  const handleUndoDelete = async () => {
    if (!toast?.undoToken || !permissions.canEdit) return;
    const tok = toast.undoToken;
    setToast(null);
    await activeRepoRef.current.undoDelete(tok, actor);
    await refresh();
    notify("Restored deleted record and links.");
  };

  const handleUploadLocalToCloud = async () => {
    if (storageMode !== "cloud" || !permissions.canImport) return;
    const localSnap = await defaultRepository.loadSnapshot();
    const res = await activeRepoRef.current.restoreBackup(
      {
        _meta: { app: "brokerage_desk", version: 2, exported: new Date().toISOString() },
        accounts: localSnap.accounts,
        importers: localSnap.importers,
        hts: localSnap.hts,
      },
      "merge",
      actor,
    );
    await refresh();
    notify(
      `Uploaded local data to shared workspace (${res.accounts} accounts, ${res.importers} importers, ${res.hts} HTS).`,
    );
  };

  const navItems: Array<{ id: TabId; label: string; icon: React.ReactNode; badge?: React.ReactNode }> = [
    { id: "lookup", label: "Lookup", icon: <Search size={14} /> },
    {
      id: "entry",
      label: "NetCHB Entry",
      icon: <FileSpreadsheet size={14} />,
      badge:
        worksheet.lines.length > 0 ? (
          <span className="pill blue" style={{ margin: 0 }}>
            {worksheet.lines.length}
          </span>
        ) : undefined,
    },
    { id: "accounts", label: "Accounts", icon: <Building2 size={14} /> },
    { id: "importers", label: "POA Importers", icon: <Users size={14} /> },
    { id: "hts", label: "HTS Reference", icon: <BookOpen size={14} /> },
    {
      id: "tools",
      label: "Broker Tools",
      icon: <Wrench size={14} />,
      badge: hygieneCount > 0 ? <span className="tab-badge">{hygieneCount}</span> : undefined,
    },
    { id: "activity", label: "Activity", icon: <History size={14} /> },
    { id: "data", label: "Import / Export", icon: <Database size={14} /> },
  ];

  return (
    <MotionConfig reducedMotion="user">
    <div>
      <header className="topbar">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark">
              <Anchor size={16} />
            </div>
            <div>
              <h1>Brokerage Desk</h1>
              <span className="brand-sub">NETCHB CUSTOMS HELPER · V2</span>
            </div>
          </div>

          <span className="tag mono">
            <NumberFlow value={snapshot.accounts.length} /> accts ·{" "}
            <NumberFlow value={snapshot.importers.length} /> importers ·{" "}
            <NumberFlow value={snapshot.hts.length} /> HTS
          </span>

          <div className="search-wrap">
            <label htmlFor="global-filter" className="sr-only">
              Filter accounts, consignees, EIN, SKU, or HTS
            </label>
            <Search size={15} />
            <input
              id="global-filter"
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
              className={`btn btn-sm ${storageMode === "cloud" ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setShareOpen(true)}
              title="Share workspace, manage Viewer/Contributor/Editor roles, or connect Supabase live sync"
            >
              {storageMode === "cloud" ? <Cloud size={14} /> : isSupabaseConfigured ? <Share2 size={14} /> : <HardDrive size={14} />}
              {storageMode === "cloud" && activeWorkspace
                ? `${activeWorkspace.name} · ${ROLE_LABELS[activeRole]}`
                : "Share"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              title="Toggle light / dark theme"
            >
              {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </div>
      </header>

      <nav className="tabs" aria-label="Workspace navigation">
        <div className="tabs-inner">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`tab-btn ${tab === item.id ? "active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.icon} {item.label}
              {item.badge}
              {tab === item.id && (
                <motion.span
                  layoutId="active-tab-bar"
                  className="tab-indicator"
                  transition={{ type: "spring", stiffness: 520, damping: 38 }}
                />
              )}
            </button>
          ))}
        </div>
      </nav>

      <main id="main-content" className="main">
        {!permissions.canEdit && (
          <div className="banner info">
            <Eye size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>
              <strong>Read-Only Access (Viewer):</strong> You can search, inspect consignees, copy HTS codes, view Activity, and export NetCHB CSVs, but cannot modify or delete shared workspace records.
            </div>
          </div>
        )}

        {initError ? (
          <div className="banner bad">
            <div>
              <strong>Storage unavailable</strong>
              <div>{initError}</div>
            </div>
          </div>
        ) : !ready ? (
          <div aria-label="Loading workspace" aria-busy="true">
            <div className="skeleton-grid">
              <div className="skeleton-box" />
              <div className="skeleton-box" />
              <div className="skeleton-box" />
              <div className="skeleton-box" />
            </div>
            <div className="skeleton-table" />
          </div>
        ) : (
          <AnimatePresence mode="wait">
          <motion.section
            key={tab}
            aria-label={`Brokerage Desk — ${tab}`}
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -3 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          >
            <Suspense
              fallback={
                <div className="skeleton-table" aria-label="Loading view" aria-busy="true" />
              }
            >
            {tab === "lookup" && (
              <LookupView
                accounts={snapshot.accounts}
                importers={snapshot.importers}
                hts={snapshot.hts}
                feeSchedule={feeSchedule}
                canEdit={permissions.canEdit}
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
                onOpenImport={() => setTab("data")}
                onNewImporter={() => setModal({ kind: "importer" })}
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
                canEdit={permissions.canEdit}
                onSaveLineToPrecedent={handleSaveLineToPrecedent}
                onNotify={notify}
              />
            )}

            {tab === "accounts" && (
              <AccountsView
                accounts={snapshot.accounts}
                importers={snapshot.importers}
                filter={debouncedSearch}
                canEdit={permissions.canEdit}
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
                canEdit={permissions.canEdit}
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
                canEdit={permissions.canEdit}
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
                canEdit={permissions.canEdit}
                canEditCbpFees={permissions.canEditCbpFees}
                onSaveFeeOverride={async (next) => {
                  await activeRepoRef.current.saveCbpFeeOverride(next, actor);
                  setFeeOverride(next);
                  await refresh();
                }}
                onApplyUsitcDriftUpdate={async (record, live) => {
                  await activeRepoRef.current.saveHts(
                    {
                      ...record,
                      dutyRate: live.general || record.dutyRate,
                      unit1: live.units[0] ? live.units[0].replace(".", "").toUpperCase() : record.unit1,
                      unit2: live.units[1] ? live.units[1].replace(".", "").toUpperCase() : "",
                      verifiedAt: new Date().toISOString().slice(0, 10),
                    },
                    actor,
                  );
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
                permissions={permissions}
                onCommitImport={async (preview) => {
                  const res = await activeRepoRef.current.commitImport(preview, actor);
                  await refresh();
                  return res;
                }}
                onRestoreBackup={async (payload, mode) => {
                  const res = await activeRepoRef.current.restoreBackup(payload, mode, actor);
                  await refresh();
                  return res;
                }}
                onSeedDemo={async () => {
                  const res = await activeRepoRef.current.seedDemo(actor);
                  await refresh();
                  notify(
                    res.added
                      ? "Loaded demo accounts, POA importers, and HTS precedent."
                      : "Demo dataset is already loaded (skipped duplicates).",
                  );
                }}
                onWipeAll={async () => {
                  if (!permissions.canWipe) return;
                  await activeRepoRef.current.wipeAll(actor);
                  setSelectedImporterId("");
                  setWorksheet(createBlankWorksheet());
                  setFeeOverride(null);
                  await refresh();
                  notify("Workspace database and overrides wiped.");
                }}
                onNotify={notify}
              />
            )}
            </Suspense>
          </motion.section>
          </AnimatePresence>
        )}
      </main>

      <RecordModal
        modal={modal}
        accounts={snapshot.accounts}
        importers={snapshot.importers}
        onClose={() => setModal(null)}
        onSaveAccount={async (data) => {
          await activeRepoRef.current.saveAccount(data, actor);
          await refresh();
          notify(`Saved account "${data.accountName}".`);
        }}
        onSaveImporter={async (data) => {
          const saved = await activeRepoRef.current.saveImporter(data, actor);
          await refresh();
          if (!selectedImporterId) setSelectedImporterId(saved.id);
          notify(`Saved consignee "${data.consigneeName}".`);
        }}
        onSaveHts={async (data, newConsigneeName) => {
          let importerId = data.importerId;
          if (newConsigneeName) {
            const createdImp = await activeRepoRef.current.saveImporter(
              {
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
              },
              actor,
            );
            importerId = createdImp.id;
          }
          await activeRepoRef.current.saveHts({ ...data, importerId }, actor);
          await refresh();
          notify(`Saved HTS ${formatHts(data.htsCode)}.`);
        }}
      />

      {shareOpen && (
        <Suspense fallback={null}>
          <ShareModal
            open={shareOpen}
            onClose={() => setShareOpen(false)}
            client={supabase}
            user={cloudUser}
            mode={storageMode}
            workspaces={workspaces}
            activeWorkspace={activeWorkspace}
            onSelectWorkspace={(ws) => {
              setActiveWorkspace(ws);
              setStorageMode("cloud");
              setSelectedImporterId("");
              notify(`Switched to shared workspace "${ws.name}" (${ROLE_LABELS[ws.role]}).`);
            }}
            onUseLocal={() => {
              setStorageMode("local");
              setSelectedImporterId("");
              setShareOpen(false);
            }}
            onRefreshWorkspaces={refreshCloudWorkspaces}
            onUploadLocalToCloud={handleUploadLocalToCloud}
            onNotify={notify}
          />
        </Suspense>
      )}

      {/* Safe relational delete modal */}
      <AnimatePresence>
      {deletePrompt && (
        <motion.div
          className="mask"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={() => setDeletePrompt(null)}
          role="dialog"
          aria-modal="true"
        >
          <motion.div
            className="modal modal-sm"
            initial={{ opacity: 0, scale: 0.96, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -4 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
          >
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
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        accounts={snapshot.accounts}
        importers={snapshot.importers}
        hts={snapshot.hts}
        onSelect={handlePaletteSelect}
      />

      <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.message}
          className="toast"
          role="status"
          initial={{ opacity: 0, y: 14, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.97 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          onMouseEnter={() => setToastPaused(true)}
          onMouseLeave={() => setToastPaused(false)}
          style={{ ["--toast-ms" as string]: `${toast.undoToken ? 10000 : 3800}ms` }}
        >
          <span>{toast.message}</span>
          {toast.undoToken && permissions.canEdit && (
            <button type="button" className="btn btn-primary btn-sm" onClick={handleUndoDelete}>
              <RotateCcw size={12} /> Undo
            </button>
          )}
          <span className="toast-progress" aria-hidden="true" />
        </motion.div>
      )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
