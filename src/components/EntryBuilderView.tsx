import { useAutoAnimate } from "@formkit/auto-animate/react";
import NumberFlow from "@number-flow/react";
import {
  AlertCircle,
  BookmarkPlus,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileSpreadsheet,
  Plus,
  Tags,
  Trash2,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { resolveCbpFeeSchedule, toLocalIsoDate, type CbpFeeOverride } from "../domain/cbpFees";
import { exportNetChbCsv, parseInvoiceAndMatchPrecedent } from "../domain/parsers";
import {
  buildPreEntryChecklist,
  estimateBrokerageBilling,
  estimateEntryDuties,
  formatHts,
  inferDefaultAdditionalDutyPct,
  validateEntryWorksheet,
} from "../domain/tariffs";
import {
  DEFAULT_FEE_RULES,
  type Account,
  type EntryLine,
  type EntryWorksheet,
  type HtsRecord,
  type Importer,
  type TransportMode,
} from "../domain/types";
import { FlagPicker, FlagPills } from "./FlagPills";

function downloadText(filename: string, content: string, mime = "text/csv;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function EntryBuilderView({
  worksheet,
  onChange,
  accounts,
  importers,
  hts,
  feeOverride,
  canEdit = true,
  onSaveLineToPrecedent,
  onNotify,
}: {
  worksheet: EntryWorksheet;
  onChange: (next: EntryWorksheet) => void;
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  feeOverride: CbpFeeOverride | null;
  canEdit?: boolean;
  onSaveLineToPrecedent: (line: EntryLine, importerId: string | null, netchbRefNo: string) => Promise<void>;
  onNotify: (msg: string) => void;
}) {
  const [invoicePaste, setInvoicePaste] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [precedentPick, setPrecedentPick] = useState("");
  const [editingFlagsLineId, setEditingFlagsLineId] = useState<string | null>(null);
  const [exportFlash, setExportFlash] = useState(false);
  const [linesBodyRef] = useAutoAnimate<HTMLTableSectionElement>();
  const [checklistRef] = useAutoAnimate<HTMLDivElement>();

  // Reset checklist checkmarks when switching consignees so old checks don't bleed across entries
  useEffect(() => {
    setCheckedIds({});
  }, [worksheet.importerId]);

  const selectedImporter = useMemo(
    () => importers.find((i) => i.id === worksheet.importerId),
    [importers, worksheet.importerId],
  );

  const selectedAccount = useMemo(() => {
    if (worksheet.accountId) return accounts.find((a) => a.id === worksheet.accountId);
    if (selectedImporter?.accountIds[0]) {
      return accounts.find((a) => a.id === selectedImporter.accountIds[0]);
    }
    return undefined;
  }, [accounts, worksheet.accountId, selectedImporter]);

  const importerPrecedent = useMemo(
    () => (worksheet.importerId ? hts.filter((h) => h.importerId === worksheet.importerId) : hts),
    [hts, worksheet.importerId],
  );

  // Resolve effective CBP FY schedule specifically for this entry's entryDate
  const feeSchedule = useMemo(
    () => resolveCbpFeeSchedule(worksheet.entryDate || toLocalIsoDate(), feeOverride),
    [worksheet.entryDate, feeOverride],
  );

  const duties = useMemo(() => estimateEntryDuties(worksheet, feeSchedule), [worksheet, feeSchedule]);
  const billing = useMemo(
    () =>
      estimateBrokerageBilling(
        selectedAccount?.feeRules || DEFAULT_FEE_RULES,
        worksheet,
        duties.totalCbpEstimated,
      ),
    [selectedAccount, worksheet, duties.totalCbpEstimated],
  );

  const issues = useMemo(() => validateEntryWorksheet(worksheet), [worksheet]);
  const headerIssues = issues.filter((i) => i.lineNo === 0);
  const checklist = useMemo(
    () => buildPreEntryChecklist(selectedImporter, selectedAccount, worksheet.lines),
    [selectedImporter, selectedAccount, worksheet.lines],
  );

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warnCount = issues.filter((i) => i.severity === "warn").length;

  const updateField = <K extends keyof EntryWorksheet>(key: K, val: EntryWorksheet[K]) => {
    onChange({ ...worksheet, [key]: val, updatedAt: new Date().toISOString() });
  };

  const handleSelectImporter = (importerId: string) => {
    const imp = importers.find((i) => i.id === importerId);
    onChange({
      ...worksheet,
      importerId: importerId || null,
      // Explicitly reset accountId to this importer's primary account (or null if unlinked) to prevent misbilling
      accountId: imp?.accountIds[0] || null,
      portOfEntry: imp?.defaultPort || worksheet.portOfEntry,
      updatedAt: new Date().toISOString(),
    });
  };

  const addBlankLine = () => {
    const nextLine: EntryLine = {
      id: crypto.randomUUID(),
      lineNo: worksheet.lines.length + 1,
      invoiceNo: worksheet.lines[worksheet.lines.length - 1]?.invoiceNo || "INV-1",
      sku: "",
      htsCode: "",
      secondaryHts: "",
      description: "",
      enteredValue: 0,
      countryOfOrigin: "",
      manufacturerId: "",
      quantity1: 0,
      uom1: "NO",
      quantity2: 0,
      uom2: "",
      grossWeightKg: 0,
      specialProgram: "",
      dutyRate: "",
      additionalDutyPct: 0,
      adcvdCaseNo: "",
      flags: [],
      matchedHtsId: null,
      notes: "",
    };
    updateField("lines", [...worksheet.lines, nextLine]);
  };

  const addFromPrecedent = (htsId: string) => {
    const rec = hts.find((h) => h.id === htsId);
    if (!rec) return;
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
    updateField("lines", [...worksheet.lines, nextLine]);
    setPrecedentPick("");
  };

  const updateLine = (id: string, patch: Partial<EntryLine>) => {
    updateField(
      "lines",
      worksheet.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    );
  };

  const removeLine = (id: string) => {
    const remaining = worksheet.lines
      .filter((l) => l.id !== id)
      .map((l, idx) => ({ ...l, lineNo: idx + 1 }));
    updateField("lines", remaining);
  };

  const handleInvoicePaste = () => {
    const res = parseInvoiceAndMatchPrecedent(
      invoicePaste,
      importerPrecedent,
      worksheet.lines.length + 1,
    );
    if (res.error) {
      onNotify(res.error);
      return;
    }
    updateField("lines", [...worksheet.lines, ...res.lines]);
    setInvoicePaste("");
    setShowPaste(false);
    onNotify(`Added ${res.lines.length} invoice lines (${res.matchedCount} matched HTS precedent).`);
  };

  const handleExportCsv = () => {
    if (worksheet.lines.length === 0) {
      onNotify("Add at least one entry line before exporting.");
      return;
    }
    const csv = exportNetChbCsv(worksheet, selectedImporter);
    const ref = (worksheet.netchbRefNo || selectedImporter?.consigneeName || "entry")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .slice(0, 32);
    downloadText(`netchb-${ref}-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    setExportFlash(true);
    setTimeout(() => setExportFlash(false), 260);
    onNotify("Exported NetCHB ABI-aligned line-item CSV.");
  };

  const handleCopySummary = async () => {
    const summaryLines = [
      `NETCHB ENTRY SUMMARY — ${worksheet.netchbRefNo || "(Unassigned Ref)"}`,
      `Consignee: ${selectedImporter?.consigneeName || "—"} (EIN: ${selectedImporter?.importerNo || "—"})`,
      `Account: ${selectedAccount?.accountName || "—"} | Entry Date: ${worksheet.entryDate || toLocalIsoDate()} | Port: ${worksheet.portOfEntry || "—"} | Type: ${worksheet.entryType} | Mode: ${worksheet.transportMode}`,
      `Lines: ${worksheet.lines.length} | Entered Value: $${duties.totalEnteredValue.toFixed(2)}`,
      `Est. CBP (${feeSchedule.citation}): $${duties.totalCbpEstimated.toFixed(2)} (Base $${duties.baseDuty.toFixed(2)}, Addl $${duties.additionalDuty.toFixed(2)}, MPF $${duties.mpf.toFixed(2)}, HMF $${duties.hmf.toFixed(2)})`,
      `Est. Brokerage Fees: $${billing.totalBrokerageFees.toFixed(2)}`,
      ...(checklist.length
        ? ["", "PRE-ENTRY CHECKLIST:", ...checklist.map((c) => `- [${checkedIds[c.id] ? "x" : " "}] ${c.text}`)]
        : []),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(summaryLines);
      onNotify("Copied entry & billing summary to clipboard.");
    } catch {
      onNotify("Clipboard blocked — export CSV instead.");
    }
  };

  const editingFlagsLine = editingFlagsLineId
    ? worksheet.lines.find((l) => l.id === editingFlagsLineId)
    : undefined;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Header Controls Card */}
      <div className="card">
        <div className="card-header">
          <h3>NetCHB Entry Worksheet Header</h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowPaste((v) => !v)}>
              <FileSpreadsheet size={14} /> {showPaste ? "Hide Invoice Paste" : "Paste Commercial Invoice"}
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopySummary}>
              <ClipboardCopy size={14} /> Copy Desk Summary
            </button>
            <button
              type="button"
              className={`btn btn-primary btn-sm ${exportFlash ? "impact-flash" : ""}`}
              onClick={handleExportCsv}
            >
              <Download size={14} /> Export NetCHB ABI CSV
            </button>
          </div>
        </div>

        <div className="grid-3">
          <div className="field">
            <label>Consignee / Importer</label>
            <select
              className="input"
              value={worksheet.importerId || ""}
              onChange={(e) => handleSelectImporter(e.target.value)}
            >
              <option value="">— select consignee —</option>
              {importers.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.consigneeName} {i.importerNo ? `(${i.importerNo})` : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Billing Account / Forwarder</label>
            <select
              className="input"
              value={worksheet.accountId || ""}
              onChange={(e) => updateField("accountId", e.target.value || null)}
            >
              <option value="">— none —</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.accountName} ({a.accountType === "FF" ? "FF" : "Direct"})
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>NetCHB Reference #</label>
            <input
              className="input mono"
              value={worksheet.netchbRefNo}
              onChange={(e) => updateField("netchbRefNo", e.target.value)}
              placeholder="e.g., NCB-88412"
            />
          </div>
          <div className="field">
            <label>Entry Type</label>
            <select
              className="input"
              value={worksheet.entryType}
              onChange={(e) => updateField("entryType", e.target.value)}
            >
              <option value="01">01 — Consumption (Formal)</option>
              <option value="03">03 — Consumption AD/CVD</option>
              <option value="11">11 — Informal (≤ $2,500)</option>
              <option value="23">23 — Temporary Importation (TIB — Duty/MPF Exempt)</option>
            </select>
          </div>
          <div className="field">
            <label>Entry / Import Date (drives CBP FY MPF)</label>
            <input
              type="date"
              className="input"
              value={worksheet.entryDate || toLocalIsoDate()}
              onChange={(e) => updateField("entryDate", e.target.value)}
            />
          </div>
          <div className="field">
            <label>Port of Entry &amp; Mode</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input mono"
                style={{ width: 96 }}
                value={worksheet.portOfEntry}
                onChange={(e) => updateField("portOfEntry", e.target.value)}
                placeholder="2704"
              />
              <select
                className="input"
                value={worksheet.transportMode}
                onChange={(e) => updateField("transportMode", e.target.value as TransportMode)}
              >
                <option value="OCEAN">OCEAN (HMF 0.125%)</option>
                <option value="AIR">AIR (No HMF)</option>
                <option value="TRUCK">TRUCK (No HMF)</option>
                <option value="RAIL">RAIL (No HMF)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="toolbar" style={{ marginTop: 12, marginBottom: 0 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={worksheet.includeIsf}
              onChange={(e) => updateField("includeIsf", e.target.checked)}
            />
            Bill ISF Filing
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={worksheet.includeDisbursement}
              onChange={(e) => updateField("includeDisbursement", e.target.checked)}
            />
            Bill Duty Disbursement
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={worksheet.includeMessenger}
              onChange={(e) => updateField("includeMessenger", e.target.checked)}
            />
            Bill Messenger / Docs
          </label>
          <div className="spacer" />
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={worksheet.lines.length === 0}
            onClick={() => {
              updateField("lines", []);
              setCheckedIds({});
            }}
          >
            Clear Lines
          </button>
        </div>
      </div>

      {/* Header-level Validation Errors (e.g. Type 11 > $2,500 or AD/CVD without Type 03) */}
      {headerIssues.length > 0 && (
        <div className={`banner ${headerIssues.some((i) => i.severity === "error") ? "bad" : "warn"}`}>
          <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>
            <strong>Entry Header Validation:</strong>
            <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
              {headerIssues.map((i, idx) => (
                <li key={idx}>{i.message}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Optional Commercial Invoice Paste Helper (Progressive Disclosure) */}
      <AnimatePresence>
      {showPaste && (
        <motion.div
          className="card"
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="card-header">
            <h3>Paste Commercial Invoice Lines (Excel TSV or CSV)</h3>
          </div>
          <p className="hint" style={{ marginTop: 0 }}>
            Include a header row (e.g., <code className="mono">Invoice, SKU, Description, Qty, UOM, Value, COO, Weight</code>).
            Lines are automatically matched against the consignee’s HTS Precedent by SKU or description.
          </p>
          <textarea
            className="input mono"
            style={{ minHeight: 110 }}
            value={invoicePaste}
            onChange={(e) => setInvoicePaste(e.target.value)}
            placeholder={"Invoice\tSKU\tDescription\tQty\tValue\tWeight\nINV-2026-1\tCH-HEX-10ZP\tSteel hex bolts 10mm\t500\t4200\t520"}
          />
          <div className="toolbar" style={{ marginTop: 10, marginBottom: 0 }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={handleInvoicePaste}>
              Match Precedent &amp; Add Lines
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInvoicePaste("")}>
              Clear
            </button>
          </div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* Optional Stale CBP Fee Warning */}
      {feeSchedule.isStale && feeSchedule.staleReason && (
        <div className="banner warn">
          <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>
            <strong>CBP Fee Schedule Notice:</strong> {feeSchedule.staleReason}
          </div>
        </div>
      )}

      {/* Live Metrics (NumberFlow rolling currency counters) */}
      <div className="stat-row">
        <div className="stat-box">
          <div className="stat-label">Entered Value</div>
          <div className="stat-val num">
            <NumberFlow value={duties.totalEnteredValue} format={{ style: "currency", currency: "USD" }} />
          </div>
        </div>
        <div className="stat-box">
          <div className="stat-label">Est. Base + Addl Duty</div>
          <div className="stat-val num">
            <NumberFlow
              value={duties.baseDuty + duties.additionalDuty}
              format={{ style: "currency", currency: "USD" }}
            />
          </div>
          <div className="hint">Supports %, ¢/kg, $/unit, SPI &amp; TIB</div>
        </div>
        <div className="stat-box">
          <div className="stat-label">MPF + HMF</div>
          <div className="stat-val num">
            <NumberFlow value={duties.mpf + duties.hmf} format={{ style: "currency", currency: "USD" }} />
          </div>
          <div className="hint" title={feeSchedule.citation}>
            MPF ${duties.mpf.toFixed(2)} · HMF ${duties.hmf.toFixed(2)} ({feeSchedule.isCustomOverride ? "Custom" : `FY${feeSchedule.fiscalYear}`})
          </div>
        </div>
        <div className="stat-box">
          <div className="stat-label">Total Est. CBP</div>
          <div className="stat-val num" style={{ color: "var(--accent)" }}>
            <NumberFlow value={duties.totalCbpEstimated} format={{ style: "currency", currency: "USD" }} />
          </div>
          <div className="hint">{feeSchedule.citation}</div>
        </div>
        <div className="stat-box">
          <div className="stat-label">Est. Brokerage Fees</div>
          <div className="stat-val num" style={{ color: "var(--ok)" }}>
            <NumberFlow value={billing.totalBrokerageFees} format={{ style: "currency", currency: "USD" }} />
          </div>
        </div>
        <div className="stat-box">
          <div className="stat-label">NetCHB Pre-Check</div>
          <div className="stat-val" style={{ fontSize: 15, marginTop: 4 }}>
            {worksheet.lines.length === 0 ? (
              <span className="muted">No lines</span>
            ) : errorCount > 0 ? (
              <span style={{ color: "var(--bad)" }}>
                {errorCount} {errorCount === 1 ? "error" : "errors"} · {warnCount} warn
              </span>
            ) : warnCount > 0 ? (
              <span style={{ color: "var(--warn)" }}>
                {warnCount} {warnCount === 1 ? "warning" : "warnings"}
              </span>
            ) : (
              <span style={{ color: "var(--ok)" }}>
                <CheckCircle2 size={15} style={{ verticalAlign: "middle", marginRight: 4 }} />
                Ready
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Line Items Grid */}
      <div className="card card-flush">
        <div className="card-header" style={{ padding: "12px 14px", marginBottom: 0 }}>
          <h3>Entry Line Items ({worksheet.lines.length})</h3>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <select
              className="input input-sm"
              style={{ width: 280 }}
              value={precedentPick}
              onChange={(e) => {
                setPrecedentPick(e.target.value);
                if (e.target.value) addFromPrecedent(e.target.value);
              }}
            >
              <option value="">+ Add from HTS Precedent…</option>
              {importerPrecedent.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.htsCode} {h.sku ? `[${h.sku}]` : ""} — {h.itemDesc.slice(0, 42)}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-primary btn-sm" onClick={addBlankLine}>
              <Plus size={14} /> Blank Line
            </button>
          </div>
        </div>

        {worksheet.lines.length === 0 ? (
          <div className="empty">
            No entry lines yet. Pick an HTS line from precedent, paste a commercial invoice, or click <b>Blank Line</b>.
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Inv / SKU</th>
                  <th>10-Digit HTS / Ch.99</th>
                  <th>Commercial Description</th>
                  <th>COO / MID / SPI</th>
                  <th>Value / GW</th>
                  <th>Qty1+UOM1 / Qty2+UOM2</th>
                  <th>Duty / Addl %</th>
                  <th>Flags / ADCVD</th>
                  <th></th>
                </tr>
              </thead>
              <tbody ref={linesBodyRef}>
                {worksheet.lines.map((l) => {
                  const lineIssues = issues.filter((i) => i.lineNo === l.lineNo);
                  const dutyWarns = duties.dutyWarnings.filter((w) => w.lineNo === l.lineNo);
                  return (
                    <tr key={l.id}>
                      <td className="mono">{l.lineNo}</td>
                      <td style={{ minWidth: 110 }}>
                        <input
                          className="input input-sm mono"
                          value={l.invoiceNo}
                          onChange={(e) => updateLine(l.id, { invoiceNo: e.target.value })}
                          placeholder="INV-1"
                        />
                        <input
                          className="input input-sm mono"
                          style={{ marginTop: 4 }}
                          value={l.sku}
                          onChange={(e) => updateLine(l.id, { sku: e.target.value })}
                          placeholder="SKU"
                        />
                      </td>
                      <td style={{ minWidth: 130 }}>
                        <input
                          className="input input-sm mono"
                          value={l.htsCode}
                          onChange={(e) => updateLine(l.id, { htsCode: e.target.value })}
                          onBlur={(e) => updateLine(l.id, { htsCode: formatHts(e.target.value) })}
                          placeholder="7318.15.2065"
                        />
                        <input
                          className="input input-sm mono"
                          style={{ marginTop: 4 }}
                          value={l.secondaryHts}
                          onChange={(e) => updateLine(l.id, { secondaryHts: e.target.value })}
                          placeholder="Ch.99 (; sep)"
                        />
                      </td>
                      <td style={{ minWidth: 200 }}>
                        <input
                          className="input input-sm"
                          value={l.description}
                          onChange={(e) => updateLine(l.id, { description: e.target.value })}
                          placeholder="Specific commercial description"
                        />
                        {(lineIssues.length > 0 || dutyWarns.length > 0) && (
                          <div style={{ marginTop: 4 }}>
                            {lineIssues.map((iss, i) => (
                              <div
                                key={`iss-${i}`}
                                style={{
                                  fontSize: 11,
                                  color: iss.severity === "error" ? "var(--bad)" : "var(--warn)",
                                }}
                              >
                                • {iss.message}
                              </div>
                            ))}
                            {dutyWarns.map((w, i) => (
                              <div key={`dw-${i}`} style={{ fontSize: 11, color: "var(--warn)" }}>
                                • {w.message}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ minWidth: 162 }}>
                        <div style={{ display: "flex", gap: 4 }}>
                          <input
                            className="input input-sm mono"
                            style={{ width: 54 }}
                            value={l.countryOfOrigin}
                            maxLength={2}
                            onChange={(e) =>
                              updateLine(l.id, { countryOfOrigin: e.target.value.toUpperCase() })
                            }
                            placeholder="COO"
                          />
                          <input
                            className="input input-sm mono"
                            value={l.specialProgram}
                            onChange={(e) =>
                              updateLine(l.id, { specialProgram: e.target.value.toUpperCase() })
                            }
                            placeholder="SPI"
                            title="Special Program Indicator (e.g. S for USMCA, KR, AU)"
                          />
                        </div>
                        <input
                          className="input input-sm mono"
                          style={{ marginTop: 4 }}
                          value={l.manufacturerId}
                          onChange={(e) =>
                            updateLine(l.id, { manufacturerId: e.target.value.toUpperCase() })
                          }
                          placeholder="MID (15 chars)"
                        />
                      </td>
                      <td style={{ minWidth: 92 }}>
                        <input
                          type="number"
                          step="0.01"
                          className="input input-sm mono"
                          value={l.enteredValue || ""}
                          onChange={(e) =>
                            updateLine(l.id, { enteredValue: Number(e.target.value) || 0 })
                          }
                          placeholder="Value $"
                        />
                        <input
                          type="number"
                          step="0.1"
                          className="input input-sm mono"
                          style={{ marginTop: 4 }}
                          value={l.grossWeightKg || ""}
                          onChange={(e) =>
                            updateLine(l.id, { grossWeightKg: Number(e.target.value) || 0 })
                          }
                          placeholder="GW kg"
                        />
                      </td>
                      <td style={{ minWidth: 135 }}>
                        <div style={{ display: "flex", gap: 4 }}>
                          <input
                            type="number"
                            className="input input-sm mono"
                            value={l.quantity1 || ""}
                            onChange={(e) =>
                              updateLine(l.id, { quantity1: Number(e.target.value) || 0 })
                            }
                            placeholder="Qty1"
                          />
                          <input
                            className="input input-sm mono"
                            style={{ width: 56 }}
                            value={l.uom1}
                            onChange={(e) => updateLine(l.id, { uom1: e.target.value.toUpperCase() })}
                            placeholder="UOM1"
                          />
                        </div>
                        <div style={{ display: "flex", gap: 4, marginTop: 4 }}>
                          <input
                            type="number"
                            className="input input-sm mono"
                            value={l.quantity2 || ""}
                            onChange={(e) =>
                              updateLine(l.id, { quantity2: Number(e.target.value) || 0 })
                            }
                            placeholder="Qty2"
                          />
                          <input
                            className="input input-sm mono"
                            style={{ width: 56 }}
                            value={l.uom2}
                            onChange={(e) => updateLine(l.id, { uom2: e.target.value.toUpperCase() })}
                            placeholder="UOM2"
                          />
                        </div>
                      </td>
                      <td style={{ minWidth: 90 }}>
                        <input
                          className="input input-sm mono"
                          value={l.dutyRate}
                          onChange={(e) => updateLine(l.id, { dutyRate: e.target.value })}
                          placeholder="2.5%"
                        />
                        <input
                          type="number"
                          step="0.5"
                          className="input input-sm mono"
                          style={{ marginTop: 4 }}
                          value={l.additionalDutyPct || ""}
                          onChange={(e) =>
                            updateLine(l.id, { additionalDutyPct: Number(e.target.value) || 0 })
                          }
                          placeholder="Addl %"
                        />
                      </td>
                      <td style={{ minWidth: 120 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                          <FlagPills flags={l.flags} />
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ padding: "2px 6px" }}
                            title="Edit tariff & PGA flags for this line"
                            onClick={() => setEditingFlagsLineId(l.id)}
                          >
                            <Tags size={11} />
                          </button>
                        </div>
                        {l.flags.includes("ADCVD") && (
                          <input
                            className="input input-sm mono"
                            style={{ marginTop: 4 }}
                            value={l.adcvdCaseNo || ""}
                            onChange={(e) => updateLine(l.id, { adcvdCaseNo: e.target.value })}
                            placeholder="AD/CVD Case #"
                          />
                        )}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {canEdit && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            title="Save this line to Consignee's HTS Precedent library"
                            style={{ marginRight: 4 }}
                            onClick={() =>
                              onSaveLineToPrecedent(l, worksheet.importerId, worksheet.netchbRefNo)
                            }
                          >
                            <BookmarkPlus size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          title="Remove line"
                          onClick={() => removeLine(l.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Inline Line Flag Editor Modal */}
      {editingFlagsLine && (
        <div
          className="mask"
          onClick={() => setEditingFlagsLineId(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Edit line flags"
        >
          <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>
                Line #{editingFlagsLine.lineNo} Flags ({editingFlagsLine.htsCode || "HTS"})
              </h2>
            </div>
            <FlagPicker
              value={editingFlagsLine.flags}
              onChange={(nextFlags) =>
                updateLine(editingFlagsLine.id, {
                  flags: nextFlags,
                  additionalDutyPct: inferDefaultAdditionalDutyPct(
                    nextFlags,
                    editingFlagsLine.countryOfOrigin,
                  ),
                })
              }
            />
            <div className="modal-footer">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setEditingFlagsLineId(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Panels: Checklist & Fee Breakdown */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3>Pre-Entry Compliance &amp; Filing Checklist</h3>
            <span className="hint">{checklist.length} items</span>
          </div>
          {checklist.length === 0 ? (
            <div className="muted" style={{ fontSize: 12.5 }}>
              Select a consignee and add HTS lines to auto-generate compliance &amp; billing checks.
            </div>
          ) : (
            <div ref={checklistRef}>
            {checklist.map((item) => {
              const checked = Boolean(checkedIds[item.id]);
              return (
                <label
                  key={item.id}
                  className={`checklist-item ${item.severity} ${checked ? "checked" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setCheckedIds((prev) => ({ ...prev, [item.id]: e.target.checked }))
                    }
                    style={{ marginTop: 2 }}
                  />
                  <span>{item.text}</span>
                </label>
              );
            })}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Billing Estimate ({selectedAccount?.accountName || "No Account Selected"})</h3>
          </div>
          {billing.items.length === 0 ? (
            <div className="muted" style={{ fontSize: 12.5 }}>
              <AlertCircle size={14} style={{ verticalAlign: "middle", marginRight: 4 }} />
              No structured fee rules set on this account yet. Edit the account to configure base entry,
              extra line, ISF, PGA, and disbursement fees.
            </div>
          ) : (
            <>
              <table>
                <tbody>
                  {billing.items.map((item, idx) => (
                    <tr key={idx}>
                      <td>{item.label}</td>
                      <td className="mono" style={{ textAlign: "right" }}>
                        ${item.amount.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td>
                      <strong>Total Estimated Brokerage Fees</strong>
                    </td>
                    <td className="mono" style={{ textAlign: "right", color: "var(--ok)" }}>
                      <strong>${billing.totalBrokerageFees.toFixed(2)}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>
              {selectedAccount?.billingRules && (
                <div className="hint" style={{ marginTop: 10 }}>
                  Rule: {selectedAccount.billingRules}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
