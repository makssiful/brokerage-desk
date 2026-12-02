import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Factory,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  BUILTIN_CBP_SCHEDULES,
  type CbpFeeOverride,
  type ResolvedCbpFeeSchedule,
} from "../domain/cbpFees";
import { generateCbpMid, isValidMidFormat } from "../domain/mid";
import { evaluateDateExpiry, formatHts, isFullHts10 } from "../domain/tariffs";
import type { Account, AuditEntry, HtsRecord, Importer } from "../domain/types";
import {
  auditPrecedentAgainstUsitc,
  fetchCurrentUsitcRelease,
  searchUsitcHts,
  type HtsDriftResult,
  type UsitcHtsItem,
  type UsitcReleaseInfo,
} from "../domain/usitc";

export interface HygieneItem {
  id: string;
  severity: "bad" | "warn";
  category: string;
  title: string;
  detail: string;
  onFix: () => void;
}

export function ToolsView({
  importers,
  hts,
  audit,
  feeSchedule,
  onSaveFeeOverride,
  onApplyUsitcDriftUpdate,
  onEditImporter,
  onEditHts,
  onSaveUsitcAsHts,
  onAddUsitcToEntry,
  onNotify,
}: {
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  audit: AuditEntry[];
  feeSchedule: ResolvedCbpFeeSchedule;
  onSaveFeeOverride: (override: CbpFeeOverride | null) => Promise<void>;
  onApplyUsitcDriftUpdate: (record: HtsRecord, live: UsitcHtsItem) => Promise<void>;
  onEditImporter: (imp: Importer) => void;
  onEditHts: (rec: HtsRecord) => void;
  onSaveUsitcAsHts: (item: UsitcHtsItem) => void;
  onAddUsitcToEntry: (item: UsitcHtsItem) => void;
  onNotify: (msg: string) => void;
}) {
  // USITC lookup state
  const [usitcQuery, setUsitcQuery] = useState("");
  const [usitcResults, setUsitcResults] = useState<UsitcHtsItem[]>([]);
  const [usitcLoading, setUsitcLoading] = useState(false);
  const [usitcError, setUsitcError] = useState("");

  // USITC Release & Precedent Drift Audit state
  const [releaseInfo, setReleaseInfo] = useState<UsitcReleaseInfo | null>(null);
  const [driftResults, setDriftResults] = useState<HtsDriftResult[] | null>(null);
  const [driftRunning, setDriftRunning] = useState(false);
  const [driftProgress, setDriftProgress] = useState("");
  const [driftError, setDriftError] = useState("");

  // CBP Fee Override editor state
  const [editingFees, setEditingFees] = useState(false);
  const [mpfRatePct, setMpfRatePct] = useState((feeSchedule.mpfRate * 100).toFixed(4));
  const [mpfMin, setMpfMin] = useState(String(feeSchedule.mpfMin));
  const [mpfMax, setMpfMax] = useState(String(feeSchedule.mpfMax));
  const [informalFee, setInformalFee] = useState(String(feeSchedule.informalAutomatedFee));
  const [hmfRatePct, setHmfRatePct] = useState((feeSchedule.hmfRate * 100).toFixed(3));
  const [feeCitation, setFeeCitation] = useState(feeSchedule.citation);

  // MID generator state
  const [midCountry, setMidCountry] = useState("CN");
  const [midCompany, setMidCompany] = useState("");
  const [midStreet, setMidStreet] = useState("");
  const [midCity, setMidCity] = useState("");

  const midResult = useMemo(
    () =>
      generateCbpMid({
        countryCode: midCountry,
        companyName: midCompany,
        streetAddress: midStreet,
        city: midCity,
      }),
    [midCountry, midCompany, midStreet, midCity],
  );

  // Data hygiene alerts
  const hygiene = useMemo<HygieneItem[]>(() => {
    const items: HygieneItem[] = [];
    if (feeSchedule.isStale && feeSchedule.staleReason) {
      items.push({
        id: "cbp-fee-stale",
        severity: "warn",
        category: "CBP Fees",
        title: `FY${feeSchedule.fiscalYear} MPF Schedule Expired`,
        detail: feeSchedule.staleReason,
        onFix: () => setEditingFees(true),
      });
    }

    for (const imp of importers) {
      const poaExp = evaluateDateExpiry(imp.poaExpiry);
      if (imp.poaStatus !== "ACTIVE" || poaExp.status === "EXPIRED") {
        items.push({
          id: `poa-bad-${imp.id}`,
          severity: "bad",
          category: "POA",
          title: imp.consigneeName,
          detail:
            poaExp.status === "EXPIRED"
              ? `POA expired on ${imp.poaExpiry}`
              : `POA status is ${imp.poaStatus}`,
          onFix: () => onEditImporter(imp),
        });
      } else if (poaExp.status === "EXPIRING_SOON") {
        items.push({
          id: `poa-soon-${imp.id}`,
          severity: "warn",
          category: "POA",
          title: imp.consigneeName,
          detail: `POA expires in ${poaExp.daysRemaining} days (${imp.poaExpiry})`,
          onFix: () => onEditImporter(imp),
        });
      }

      if (imp.bondType === "CONTINUOUS") {
        const bondExp = evaluateDateExpiry(imp.bondExpiry);
        if (bondExp.status === "EXPIRED" || bondExp.status === "EXPIRING_SOON") {
          items.push({
            id: `bond-${imp.id}`,
            severity: bondExp.status === "EXPIRED" ? "bad" : "warn",
            category: "Bond",
            title: imp.consigneeName,
            detail:
              bondExp.status === "EXPIRED"
                ? `Continuous Bond expired ${imp.bondExpiry}`
                : `Continuous Bond expires in ${bondExp.daysRemaining} days (${imp.bondExpiry})`,
            onFix: () => onEditImporter(imp),
          });
        }
      }

      if (imp.accountIds.length === 0) {
        items.push({
          id: `unlinked-${imp.id}`,
          severity: "warn",
          category: "Unlinked",
          title: imp.consigneeName,
          detail: "No Forwarder or Direct Account linked (billing rules unavailable on Lookup).",
          onFix: () => onEditImporter(imp),
        });
      }
    }

    for (const h of hts) {
      if (!isFullHts10(h.htsCode)) {
        items.push({
          id: `hts10-${h.id}`,
          severity: "bad",
          category: "HTS",
          title: `${h.htsCode || "(blank)"} ${h.sku ? `(${h.sku})` : ""}`,
          detail: "HTS code is not 10 digits — NetCHB/ABI requires full 10-digit statistical suffix.",
          onFix: () => onEditHts(h),
        });
      } else if (!h.countryOfOrigin) {
        items.push({
          id: `coo-${h.id}`,
          severity: "warn",
          category: "COO",
          title: `${h.htsCode} — ${h.itemDesc.slice(0, 36)}`,
          detail: "Missing Country of Origin (needed for Sec 301 / FTA / Reciprocal duty accuracy).",
          onFix: () => onEditHts(h),
        });
      }
    }
    return items;
  }, [importers, hts, feeSchedule, onEditImporter, onEditHts]);

  const runUsitcSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!usitcQuery.trim()) return;
    setUsitcLoading(true);
    setUsitcError("");
    try {
      const results = await searchUsitcHts(usitcQuery);
      setUsitcResults(results);
      if (results.length === 0) {
        setUsitcError("No matching USITC HTSUS schedule rows returned.");
      }
    } catch (err) {
      setUsitcError(
        `Could not reach hts.usitc.gov directly (${err instanceof Error ? err.message : "network/CORS"}). You can open the official USITC HTS search in a new tab above.`,
      );
      setUsitcResults([]);
    } finally {
      setUsitcLoading(false);
    }
  };

  const runPrecedentDriftAudit = async () => {
    setDriftRunning(true);
    setDriftError("");
    setDriftProgress("Checking active USITC HTSUS release…");
    try {
      const rel = await fetchCurrentUsitcRelease().catch(() => null);
      if (rel) setReleaseInfo(rel);

      const eligibleCount = hts.filter((h) => isFullHts10(h.htsCode)).length;
      if (eligibleCount === 0) {
        setDriftResults([]);
        setDriftProgress("");
        onNotify("No 10-digit HTS precedent rows to audit yet.");
        return;
      }

      const results = await auditPrecedentAgainstUsitc(hts, (done, total) => {
        setDriftProgress(`Auditing unique 10-digit HTS codes (${done}/${total})…`);
      });
      setDriftResults(results);
      const changed = results.filter((r) => r.status !== "EXACT_MATCH").length;
      onNotify(
        changed === 0
          ? `USITC audit complete: all ${results.length} precedent rows match live HTSUS.`
          : `USITC audit found ${changed} row${changed === 1 ? "" : "s"} with rate/UOM drift or retired codes.`,
      );
    } catch (err) {
      setDriftError(
        `Could not reach USITC API (${err instanceof Error ? err.message : "network/CORS"}). Run the monthly GitHub Action rate watcher or check hts.usitc.gov directly.`,
      );
    } finally {
      setDriftRunning(false);
      setDriftProgress("");
    }
  };

  const openFeeEditor = () => {
    setMpfRatePct((feeSchedule.mpfRate * 100).toFixed(4));
    setMpfMin(String(feeSchedule.mpfMin));
    setMpfMax(String(feeSchedule.mpfMax));
    setInformalFee(String(feeSchedule.informalAutomatedFee));
    setHmfRatePct((feeSchedule.hmfRate * 100).toFixed(3));
    setFeeCitation(feeSchedule.citation);
    setEditingFees(true);
  };

  const saveFeeOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveFeeOverride({
      fiscalYearLabel: `FY${feeSchedule.fiscalYear}+ Custom`,
      mpfRate: (Number(mpfRatePct) || 0.3464) / 100,
      mpfMin: Number(mpfMin) || feeSchedule.mpfMin,
      mpfMax: Number(mpfMax) || feeSchedule.mpfMax,
      informalAutomatedFee: Number(informalFee) || feeSchedule.informalAutomatedFee,
      hmfRate: (Number(hmfRatePct) || 0.125) / 100,
      citation: feeCitation.trim() || "Custom Broker Override",
      updatedAt: new Date().toISOString(),
    });
    setEditingFees(false);
    onNotify("Saved custom CBP MPF/HMF fee schedule override.");
  };

  const copyMid = async () => {
    if (!midResult.mid) return;
    try {
      await navigator.clipboard.writeText(midResult.mid);
      onNotify(`Copied MID ${midResult.mid} to clipboard.`);
    } catch {
      onNotify("Could not access clipboard.");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Row 1: USITC Live Lookup + CBP MID Generator */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3>
              <Search size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
              Official USITC HTSUS Lookup
            </h3>
            <a
              href={`https://hts.usitc.gov/?query=${encodeURIComponent(usitcQuery || "7318")}`}
              target="_blank"
              rel="noreferrer"
              className="hint"
              style={{ color: "var(--accent)", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              Open hts.usitc.gov <ExternalLink size={11} />
            </a>
          </div>
          <form onSubmit={runUsitcSearch} style={{ display: "flex", gap: 8, marginBottom: 10 }}>
            <input
              className="input mono"
              value={usitcQuery}
              onChange={(e) => setUsitcQuery(e.target.value)}
              placeholder="Enter 4–10 digit HTS (e.g. 7318.15) or keyword (e.g. hex bolts)…"
            />
            <button type="submit" className="btn btn-primary" disabled={usitcLoading}>
              {usitcLoading ? "Searching…" : "Lookup"}
            </button>
          </form>
          {usitcError && <div className="banner warn">{usitcError}</div>}
          {usitcResults.length > 0 && (
            <div style={{ maxHeight: 310, overflow: "auto", border: "1px solid var(--border)", borderRadius: 8 }}>
              <table>
                <thead>
                  <tr>
                    <th>HTS</th>
                    <th>Description</th>
                    <th>General / Units</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {usitcResults.map((item, idx) => (
                    <tr key={`${item.htsno}-${idx}`}>
                      <td className="mono">
                        <strong>{item.htsno ? formatHts(item.htsno) : "—"}</strong>
                      </td>
                      <td style={{ paddingLeft: 10 + item.indent * 8, fontSize: 12 }}>
                        {item.description}
                      </td>
                      <td className="mono" style={{ fontSize: 11.5 }}>
                        <div>{item.general || "—"}</div>
                        <div className="hint">{item.units.join(" / ")}</div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {item.htsno && (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ marginRight: 4 }}
                              onClick={() => onSaveUsitcAsHts(item)}
                            >
                              <Plus size={12} /> Ref
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => onAddUsitcToEntry(item)}
                            >
                              + Entry
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h3>
              <Factory size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
              CBP Manufacturer ID (MID) Generator
            </h3>
            <span className="hint">19 CFR Part 102</span>
          </div>
          <div className="grid-2">
            <div className="field">
              <label>Country ISO-2</label>
              <input
                className="input mono"
                maxLength={2}
                value={midCountry}
                onChange={(e) => setMidCountry(e.target.value.toUpperCase())}
                placeholder="CN"
              />
            </div>
            <div className="field">
              <label>City</label>
              <input
                className="input"
                value={midCity}
                onChange={(e) => setMidCity(e.target.value)}
                placeholder="Ningbo"
              />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Manufacturer Legal Name</label>
              <input
                className="input"
                value={midCompany}
                onChange={(e) => setMidCompany(e.target.value)}
                placeholder="Ningbo Precision Fasteners Co., Ltd."
              />
            </div>
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label>Street Address (largest number extracted, up to 4 digits)</label>
              <input
                className="input"
                value={midStreet}
                onChange={(e) => setMidStreet(e.target.value)}
                placeholder="8820 Binhai Industrial Road"
              />
            </div>
          </div>

          <div
            style={{
              marginTop: 12,
              padding: "10px 12px",
              borderRadius: 8,
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <div>
              <div className="hint">Computed CBP MID (max 15 chars)</div>
              <div className="mono" style={{ fontSize: 18, fontWeight: 700, letterSpacing: 1 }}>
                {midResult.mid || "—"}
              </div>
              {midResult.mid && (
                <span className={`pill ${isValidMidFormat(midResult.mid) ? "ok" : "warn"}`}>
                  {isValidMidFormat(midResult.mid) ? "Valid Format" : "Incomplete"}
                </span>
              )}
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={copyMid} disabled={!midResult.mid}>
              <ClipboardCopy size={14} /> Copy MID
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: CBP Fee Schedule Manager + USITC Precedent Drift Auditor */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3>
              <CalendarClock size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
              CBP MPF &amp; HMF Schedule (Annual Oct 1 Sync)
            </h3>
            <div style={{ display: "flex", gap: 6 }}>
              {feeSchedule.isCustomOverride && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={async () => {
                    await onSaveFeeOverride(null);
                    setEditingFees(false);
                    onNotify("Reset CBP fee schedule to built-in FY table.");
                  }}
                >
                  <RotateCcw size={12} /> Reset
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={openFeeEditor}>
                {editingFees ? "Editing" : "Override Caps"}
              </button>
            </div>
          </div>

          {feeSchedule.isStale && feeSchedule.staleReason && (
            <div className="banner warn">{feeSchedule.staleReason}</div>
          )}

          {!editingFees ? (
            <>
              <div className="kv">
                <b>Active</b>
                <span>
                  <span className={`pill ${feeSchedule.isCustomOverride ? "purple" : "ok"}`}>
                    {feeSchedule.isCustomOverride ? "Custom Override" : `FY ${feeSchedule.fiscalYear}`}
                  </span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {feeSchedule.effectiveFrom}
                    {feeSchedule.effectiveTo ? ` → ${feeSchedule.effectiveTo}` : ""}
                  </span>
                </span>
              </div>
              <div className="kv">
                <b>Formal MPF</b>
                <span className="mono">
                  {(feeSchedule.mpfRate * 100).toFixed(4)}% · Min ${feeSchedule.mpfMin.toFixed(2)} · Max $
                  {feeSchedule.mpfMax.toFixed(2)}
                </span>
              </div>
              <div className="kv">
                <b>Informal MPF</b>
                <span className="mono">${feeSchedule.informalAutomatedFee.toFixed(2)} (Entry Type 11 automated)</span>
              </div>
              <div className="kv">
                <b>Ocean HMF</b>
                <span className="mono">{(feeSchedule.hmfRate * 100).toFixed(3)}% ad valorem (no cap)</span>
              </div>
              <div className="kv">
                <b>Source</b>
                <span>
                  <a
                    href={feeSchedule.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "var(--accent)", textDecoration: "none" }}
                  >
                    {feeSchedule.citation} <ExternalLink size={11} />
                  </a>
                </span>
              </div>
              <div className="hint" style={{ marginTop: 8 }}>
                Built-in history: {BUILTIN_CBP_SCHEDULES.map((s) => `FY${s.fiscalYear} ($${s.mpfMin}/$${s.mpfMax})`).join(" · ")}.
                Monthly GitHub Action watches Federal Register for new FY COBRA notices.
              </div>
            </>
          ) : (
            <form onSubmit={saveFeeOverride} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="grid-3">
                <div className="field">
                  <label>MPF Rate (%)</label>
                  <input className="input mono" value={mpfRatePct} onChange={(e) => setMpfRatePct(e.target.value)} />
                </div>
                <div className="field">
                  <label>MPF Min ($)</label>
                  <input className="input mono" value={mpfMin} onChange={(e) => setMpfMin(e.target.value)} />
                </div>
                <div className="field">
                  <label>MPF Max ($)</label>
                  <input className="input mono" value={mpfMax} onChange={(e) => setMpfMax(e.target.value)} />
                </div>
                <div className="field">
                  <label>Informal MPF ($)</label>
                  <input className="input mono" value={informalFee} onChange={(e) => setInformalFee(e.target.value)} />
                </div>
                <div className="field">
                  <label>Ocean HMF (%)</label>
                  <input className="input mono" value={hmfRatePct} onChange={(e) => setHmfRatePct(e.target.value)} />
                </div>
                <div className="field">
                  <label>FR Citation</label>
                  <input className="input" value={feeCitation} onChange={(e) => setFeeCitation(e.target.value)} />
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingFees(false)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm">
                  Save Override
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <h3>
              <RefreshCw size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
              USITC Precedent Drift Audit
            </h3>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={driftRunning}
              onClick={runPrecedentDriftAudit}
            >
              <RefreshCw size={13} /> {driftRunning ? "Auditing…" : "Check Saved HTS vs USITC"}
            </button>
          </div>
          <p className="hint" style={{ marginTop: 0 }}>
            Checks every saved 10-digit HTS code in your precedent library against the live USITC HTSUS schedule
            to catch retired codes, general duty rate changes, or statistical UOM updates.
          </p>
          {releaseInfo && (
            <div className="hint" style={{ marginBottom: 8 }}>
              Live USITC Release: <strong className="mono">{releaseInfo.name || releaseInfo.title}</strong>{" "}
              {releaseInfo.releaseStart ? `(effective ${releaseInfo.releaseStart})` : ""}
            </div>
          )}
          {driftProgress && <div className="banner info">{driftProgress}</div>}
          {driftError && <div className="banner warn">{driftError}</div>}

          {driftResults && (
            driftResults.filter((r) => r.status !== "EXACT_MATCH").length === 0 ? (
              <div className="banner ok">
                <CheckCircle2 size={16} />
                <span>All {driftResults.length} audited 10-digit HTS precedent lines match live USITC rates &amp; units.</span>
              </div>
            ) : (
              <div style={{ maxHeight: 240, overflow: "auto", border: "1px solid var(--border)", borderRadius: 8 }}>
                <table>
                  <thead>
                    <tr>
                      <th>HTS</th>
                      <th>Status / Diff</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {driftResults
                      .filter((r) => r.status !== "EXACT_MATCH")
                      .map((r) => (
                        <tr key={r.record.id}>
                          <td className="mono">
                            <strong>{r.record.htsCode}</strong>
                            <div className="hint">{r.record.sku || r.record.itemDesc.slice(0, 24)}</div>
                          </td>
                          <td>
                            <span className={`pill ${r.status === "NOT_FOUND" ? "bad" : "warn"}`}>
                              {r.status === "NOT_FOUND" ? "Not in USITC" : "Drift Detected"}
                            </span>
                            {r.changes.map((c, idx) => (
                              <div key={idx} className="hint" style={{ marginTop: 2 }}>
                                {c}
                              </div>
                            ))}
                          </td>
                          <td style={{ whiteSpace: "nowrap" }}>
                            {r.liveItem ? (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={async () => {
                                  await onApplyUsitcDriftUpdate(r.record, r.liveItem!);
                                  setDriftResults((prev) =>
                                    prev
                                      ? prev.map((x) =>
                                          x.record.id === r.record.id
                                            ? { ...x, status: "EXACT_MATCH", changes: [] }
                                            : x,
                                        )
                                      : prev,
                                  );
                                }}
                              >
                                Apply USITC
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => onEditHts(r.record)}
                              >
                                Review
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
      </div>

      {/* Data Hygiene & Compliance Alerts Queue */}
      <div className="card card-flush">
        <div className="card-header" style={{ padding: "12px 14px", marginBottom: 0 }}>
          <h3>
            <AlertTriangle size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
            Compliance &amp; Data Hygiene Queue ({hygiene.length})
          </h3>
        </div>
        {hygiene.length === 0 ? (
          <div className="empty">
            <ShieldCheck size={18} style={{ verticalAlign: "middle", marginRight: 6, color: "var(--ok)" }} />
            All POAs, bonds, account links, CBP fees, and 10-digit HTS codes look clean.
          </div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Severity</th>
                  <th>Area</th>
                  <th>Record</th>
                  <th>Issue</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {hygiene.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <span className={`pill ${item.severity}`}>
                        {item.severity === "bad" ? "Action Req" : "Review"}
                      </span>
                    </td>
                    <td>
                      <span className="pill none">{item.category}</span>
                    </td>
                    <td>
                      <strong>{item.title}</strong>
                    </td>
                    <td className="muted">{item.detail}</td>
                    <td>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={item.onFix}>
                        Fix
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Audit Trail */}
      <div className="card card-flush">
        <div className="card-header" style={{ padding: "12px 14px", marginBottom: 0 }}>
          <h3>
            <History size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
            Audit Log (19 CFR Part 163 Reasonable Care Trail — last {audit.length}{" "}
            {audit.length === 1 ? "event" : "events"})
          </h3>
        </div>
        {audit.length === 0 ? (
          <div className="empty">No recorded activity yet.</div>
        ) : (
          <div className="table-wrap" style={{ maxHeight: 300, overflow: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Actor</th>
                  <th>Action</th>
                  <th>Summary</th>
                </tr>
              </thead>
              <tbody>
                {audit.slice(0, 60).map((entry) => (
                  <tr key={entry.id}>
                    <td className="mono muted">{entry.timestamp.replace("T", " ").slice(0, 19)}</td>
                    <td>{entry.actor}</td>
                    <td>
                      <span
                        className={`pill ${
                          entry.action === "DELETE" || entry.action === "WIPE"
                            ? "bad"
                            : entry.action === "CREATE"
                              ? "ok"
                              : "blue"
                        }`}
                      >
                        {entry.action}
                      </span>
                    </td>
                    <td>{entry.summary}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
