import { useAutoAnimate } from "@formkit/auto-animate/react";
import {
  AlertTriangle,
  Check,
  Copy,
  FileCheck2,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  UserRound,
} from "lucide-react";
import { useMemo, useState } from "react";
import type { ResolvedCbpFeeSchedule } from "../domain/cbpFees";
import { evaluateDateExpiry } from "../domain/tariffs";
import type { Account, HtsRecord, Importer } from "../domain/types";
import { FlagPills } from "./FlagPills";

export function LookupView({
  accounts,
  importers,
  hts,
  feeSchedule,
  canEdit = true,
  selectedImporterId,
  onSelectImporter,
  onEditAccount,
  onEditImporter,
  onEditHts,
  onNewHtsForImporter,
  onStartEntry,
  onAddHtsToEntry,
  onCopyHts,
  onOpenTools,
  onOpenImport,
  onNewImporter,
}: {
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  feeSchedule: ResolvedCbpFeeSchedule;
  canEdit?: boolean;
  selectedImporterId: string;
  onSelectImporter: (id: string) => void;
  onEditAccount: (acct: Account) => void;
  onEditImporter: (imp: Importer) => void;
  onEditHts: (rec: HtsRecord) => void;
  onNewHtsForImporter: (importerId: string) => void;
  onStartEntry: (importer: Importer, primaryAccount?: Account) => void;
  onAddHtsToEntry: (htsRec: HtsRecord, importer: Importer) => void;
  onCopyHts: (code: string) => void;
  onOpenTools: () => void;
  onOpenImport?: () => void;
  onNewImporter?: () => void;
}) {
  const [pickerText, setPickerText] = useState("");
  const [openList, setOpenList] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const [copiedId, setCopiedId] = useState("");
  const [attentionBodyRef] = useAutoAnimate<HTMLTableSectionElement>();

  const selectedImporter = useMemo(
    () => importers.find((i) => i.id === selectedImporterId),
    [importers, selectedImporterId],
  );

  // Home-screen "Needs Attention" queue (expired POAs, POAs expiring <=60d, expired/expiring Bonds, stale CBP fees)
  const needsAttention = useMemo(() => {
    const items: Array<{
      id: string;
      severity: "bad" | "warn";
      badge: string;
      title: string;
      detail: string;
      importer?: Importer;
      onAction: () => void;
      actionLabel: string;
    }> = [];

    if (feeSchedule.isStale && feeSchedule.staleReason) {
      items.push({
        id: "stale-fees",
        severity: "warn",
        badge: "CBP Fees",
        title: `FY${feeSchedule.fiscalYear} MPF Schedule Outdated`,
        detail: feeSchedule.staleReason,
        onAction: onOpenTools,
        actionLabel: "Update",
      });
    }

    for (const imp of importers) {
      const poaExp = evaluateDateExpiry(imp.poaExpiry, 60);
      if (imp.poaStatus !== "ACTIVE" || poaExp.status === "EXPIRED") {
        items.push({
          id: `poa-exp-${imp.id}`,
          severity: "bad",
          badge: "POA Expired",
          title: imp.consigneeName,
          detail:
            poaExp.status === "EXPIRED"
              ? `POA expired ${Math.abs(poaExp.daysRemaining || 0)} day(s) ago (${imp.poaExpiry})`
              : `POA status is ${imp.poaStatus}`,
          importer: imp,
          onAction: () => onSelectImporter(imp.id),
          actionLabel: "Open",
        });
      } else if (poaExp.status === "EXPIRING_SOON") {
        items.push({
          id: `poa-soon-${imp.id}`,
          severity: "warn",
          badge: "POA ≤ 60d",
          title: imp.consigneeName,
          detail: `POA expires in ${poaExp.daysRemaining} day(s) (${imp.poaExpiry})`,
          importer: imp,
          onAction: () => onSelectImporter(imp.id),
          actionLabel: "Open",
        });
      }

      if (imp.bondType === "CONTINUOUS") {
        const bondExp = evaluateDateExpiry(imp.bondExpiry, 60);
        if (bondExp.status === "EXPIRED" || bondExp.status === "EXPIRING_SOON") {
          items.push({
            id: `bond-${imp.id}`,
            severity: bondExp.status === "EXPIRED" ? "bad" : "warn",
            badge: bondExp.status === "EXPIRED" ? "Bond Expired" : "Bond ≤ 60d",
            title: imp.consigneeName,
            detail:
              bondExp.status === "EXPIRED"
                ? `Continuous Bond expired on ${imp.bondExpiry}`
                : `Continuous Bond expires in ${bondExp.daysRemaining} day(s) (${imp.bondExpiry})`,
            importer: imp,
            onAction: () => onSelectImporter(imp.id),
            actionLabel: "Open",
          });
        }
      }
    }
    return items;
  }, [importers, feeSchedule, onSelectImporter, onOpenTools]);

  const filteredImporters = useMemo(() => {
    const q = pickerText.trim().toLowerCase();
    if (!q) return importers;
    return importers.filter((i) => {
      const acctNames = i.accountIds
        .map((id) => accounts.find((a) => a.id === id)?.accountName || "")
        .join(" ");
      return `${i.consigneeName} ${i.importerNo} ${acctNames}`.toLowerCase().includes(q);
    });
  }, [importers, accounts, pickerText]);

  const linkedAccounts = useMemo(() => {
    if (!selectedImporter) return [];
    return selectedImporter.accountIds
      .map((id) => accounts.find((a) => a.id === id))
      .filter((a): a is Account => Boolean(a));
  }, [selectedImporter, accounts]);

  const primaryAccount = linkedAccounts[0];

  const precedent = useMemo(() => {
    if (!selectedImporter) return [];
    return hts.filter((h) => h.importerId === selectedImporter.id);
  }, [hts, selectedImporter]);

  const poaExp = useMemo(
    () => (selectedImporter ? evaluateDateExpiry(selectedImporter.poaExpiry, 60) : null),
    [selectedImporter],
  );

  const allAlerts = useMemo(() => {
    if (!selectedImporter) return [];
    const list: Array<{ tone: "bad" | "warn"; text: string }> = [];
    for (const a of linkedAccounts) {
      for (const f of a.importantFlags) {
        list.push({ tone: "bad", text: `[${a.accountName}] ${f}` });
      }
    }
    for (const f of selectedImporter.importantFlags) {
      list.push({ tone: "bad", text: `[Consignee] ${f}` });
    }
    if (selectedImporter.poaStatus !== "ACTIVE") {
      list.push({ tone: "bad", text: `POA Status is ${selectedImporter.poaStatus}` });
    }
    if (poaExp?.status === "EXPIRED") {
      list.push({ tone: "bad", text: `POA EXPIRED on ${selectedImporter.poaExpiry}` });
    } else if (poaExp?.status === "EXPIRING_SOON") {
      list.push({
        tone: "warn",
        text: `POA expires in ${poaExp.daysRemaining} day(s) (${selectedImporter.poaExpiry})`,
      });
    }
    if (selectedImporter.bondType === "NONE") {
      list.push({ tone: "warn", text: "No Continuous Bond on file — Single Transaction Bond required" });
    } else if (selectedImporter.bondType === "CONTINUOUS") {
      const bondExp = evaluateDateExpiry(selectedImporter.bondExpiry, 60);
      if (bondExp.status === "EXPIRED") {
        list.push({ tone: "bad", text: `Continuous Bond EXPIRED on ${selectedImporter.bondExpiry}` });
      } else if (bondExp.status === "EXPIRING_SOON") {
        list.push({
          tone: "warn",
          text: `Continuous Bond expires in ${bondExp.daysRemaining} day(s) (${selectedImporter.bondExpiry})`,
        });
      }
    }
    return list;
  }, [selectedImporter, linkedAccounts, poaExp]);

  const handleCopy = (id: string, code: string) => {
    onCopyHts(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? "" : prev)), 1500);
  };

  return (
    <div>
      <div className="toolbar">
        <div className="combo">
          <label htmlFor="consignee-picker" className="sr-only">
            Select a consignee by name, EIN, or forwarder
          </label>
          <div style={{ position: "relative" }}>
            <Search
              size={15}
              className="muted"
              style={{ position: "absolute", left: 10, top: 10, pointerEvents: "none" }}
            />
            <input
              id="consignee-picker"
              className="input"
              style={{ paddingLeft: 32 }}
              value={openList ? pickerText : selectedImporter ? selectedImporter.consigneeName : pickerText}
              onFocus={() => {
                setPickerText("");
                setActiveIdx(0);
                setOpenList(true);
              }}
              onBlur={() => setTimeout(() => setOpenList(false), 180)}
              onChange={(e) => {
                setPickerText(e.target.value);
                setActiveIdx(0);
                setOpenList(true);
              }}
              onKeyDown={(e) => {
                if (!openList) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActiveIdx((i) => Math.min(filteredImporters.length - 1, i + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActiveIdx((i) => Math.max(0, i - 1));
                } else if (e.key === "Enter" && filteredImporters[activeIdx]) {
                  e.preventDefault();
                  onSelectImporter(filteredImporters[activeIdx].id);
                  setPickerText("");
                  setOpenList(false);
                } else if (e.key === "Escape") {
                  setOpenList(false);
                }
              }}
              placeholder="Search & pick a consignee by name, EIN, or forwarder…"
            />
          </div>
          {openList && (
            <div className="combo-list">
              {filteredImporters.length === 0 ? (
                <div className="empty" style={{ padding: 14 }}>
                  No matching consignees
                </div>
              ) : (
                filteredImporters.map((imp, idx) => {
                  const accts = imp.accountIds
                    .map((id) => accounts.find((a) => a.id === id)?.accountName)
                    .filter(Boolean)
                    .join(", ");
                  const count = hts.filter((h) => h.importerId === imp.id).length;
                  return (
                    <button
                      key={imp.id}
                      type="button"
                      className={`combo-item ${idx === activeIdx || imp.id === selectedImporterId ? "active" : ""}`}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onMouseDown={() => {
                        onSelectImporter(imp.id);
                        setPickerText("");
                        setOpenList(false);
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600 }}>{imp.consigneeName}</div>
                        <div className="hint">
                          {[imp.importerNo, accts || "Unlinked"].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                      <span className="pill none">{count} HTS</span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {selectedImporter ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onStartEntry(selectedImporter, primaryAccount)}
            >
              <FileSpreadsheet size={15} /> Start NetCHB Entry
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => onEditImporter(selectedImporter)}
                >
                  <Pencil size={14} /> Edit Consignee
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => onNewHtsForImporter(selectedImporter.id)}
                >
                  <Plus size={14} /> Add HTS Line
                </button>
              </>
            )}
          </>
        ) : (
          <span className="muted">Pick a consignee (or press Ctrl+K) to open flags, billing, POA/Bond, and HTS precedent.</span>
        )}
      </div>

      {/* Home Screen "Needs Attention" Panel (visible on Home when no consignee selected, or compactly when items exist) */}
      {!selectedImporter && (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          {needsAttention.length > 0 && (
            <div className="card card-flush">
              <div className="card-header" style={{ padding: "12px 14px", marginBottom: 0 }}>
                <h3>
                  <AlertTriangle size={13} style={{ verticalAlign: "middle", marginRight: 5, color: "var(--warn)" }} />
                  Needs Attention — {needsAttention.length} {needsAttention.length === 1 ? "item" : "items"}
                </h3>
                <span className="hint">Expired &amp; expiring within 60 days</span>
              </div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Alert</th>
                      <th>Consignee / Area</th>
                      <th>Detail</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody ref={attentionBodyRef}>
                    {needsAttention.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <span className={`pill ${item.severity}`}>{item.badge}</span>
                        </td>
                        <td>
                          <strong>{item.title}</strong>
                        </td>
                        <td className="muted">{item.detail}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={item.onAction}>
                            {item.actionLabel}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="card empty">
            {importers.length === 0 ? (
              <div>
                <div>No consignees on file yet. Import your spreadsheet or load synthetic demo rows to explore.</div>
                <div className="empty-actions">
                  {onOpenImport && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={onOpenImport}>
                      Open Import / Demo Data
                    </button>
                  )}
                  {canEdit && onNewImporter && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={onNewImporter}>
                      <Plus size={13} /> New POA Importer
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                Select a consignee above (or press <span className="mono">Ctrl+K</span>) to open their brokerage dossier.
                {needsAttention.length === 0 && (
                  <div className="hint" style={{ marginTop: 6 }}>
                    0 expiry alerts across {importers.length} {importers.length === 1 ? "consignee" : "consignees"} checked (60-day POA &amp; bond window).
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {selectedImporter && (
        <>
          {allAlerts.length > 0 && (
            <div className={`banner ${allAlerts.some((a) => a.tone === "bad") ? "bad" : "warn"}`}>
              <ShieldAlert size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                <b>DESK ALERTS &amp; COMPLIANCE FLAGS</b>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                  {allAlerts.map((a, idx) => (
                    <li key={idx}>{a.text}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <div className="grid-cards">
            <div className="card">
              <div className="card-header">
                <h3>Account / Forwarders</h3>
                {primaryAccount && canEdit && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onEditAccount(primaryAccount)}
                  >
                    Edit
                  </button>
                )}
              </div>
              {linkedAccounts.length === 0 ? (
                <div className="muted" style={{ fontSize: 12.5 }}>
                  <AlertTriangle size={14} style={{ verticalAlign: "middle", marginRight: 4 }} />
                  Unlinked consignee — edit consignee to link a Forwarder or Direct Account.
                </div>
              ) : (
                linkedAccounts.map((acct, idx) => (
                  <div
                    key={acct.id}
                    style={{
                      paddingTop: idx > 0 ? 8 : 0,
                      marginTop: idx > 0 ? 8 : 0,
                      borderTop: idx > 0 ? "1px solid var(--border)" : "none",
                    }}
                  >
                    <div className="kv">
                      <b>{idx === 0 ? "Primary" : `Alt #${idx + 1}`}</b>
                      <span>
                        <strong>{acct.accountName}</strong>{" "}
                        <span className={`pill ${acct.accountType === "FF" ? "blue" : "ok"}`}>
                          {acct.accountType === "FF" ? "FF" : "Direct"}
                        </span>
                      </span>
                    </div>
                    <div className="kv">
                      <b>Ref #</b>
                      <span className="mono">{acct.accountRefNo || "—"}</span>
                    </div>
                    <div className="kv">
                      <b>Folder</b>
                      <span className="mono">{acct.folderInfo || "—"}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="card">
              <div className="card-header">
                <h3>Billing &amp; Fees</h3>
                {primaryAccount?.achPms && <span className="pill ok">ACH / PMS</span>}
              </div>
              {linkedAccounts.length === 0 ? (
                <div className="muted">—</div>
              ) : (
                linkedAccounts.map((acct, idx) => (
                  <div
                    key={acct.id}
                    style={{
                      paddingTop: idx > 0 ? 8 : 0,
                      marginTop: idx > 0 ? 8 : 0,
                      borderTop: idx > 0 ? "1px solid var(--border)" : "none",
                    }}
                  >
                    {linkedAccounts.length > 1 && (
                      <div className="hint" style={{ fontWeight: 600 }}>{acct.accountName}</div>
                    )}
                    <div className="kv">
                      <b>AP Email</b>
                      <span className="mono">{acct.billingEmail || "—"}</span>
                    </div>
                    <div className="kv">
                      <b>Rules</b>
                      <span>{acct.billingRules || "—"}</span>
                    </div>
                    <div className="kv">
                      <b>Fees</b>
                      <span>
                        {acct.feesSchedule ||
                          (acct.feeRules.baseEntryFee
                            ? `Entry $${acct.feeRules.baseEntryFee} (${acct.feeRules.includedLines} lines incl.)`
                            : "—")}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="card">
              <div className="card-header">
                <h3>POA &amp; Bond</h3>
                <span
                  className={`pill ${
                    selectedImporter.poaStatus === "ACTIVE" && poaExp?.status !== "EXPIRED"
                      ? poaExp?.status === "EXPIRING_SOON"
                        ? "warn"
                        : "ok"
                      : "bad"
                  }`}
                >
                  {poaExp?.status === "EXPIRED" ? "EXPIRED" : selectedImporter.poaStatus}
                </span>
              </div>
              <div className="kv">
                <b>IOR / EIN</b>
                <span className="mono">{selectedImporter.importerNo || "—"}</span>
              </div>
              <div className="kv">
                <b>POA Signed</b>
                <span className="mono">{selectedImporter.poaSignedDate || "—"}</span>
              </div>
              <div className="kv">
                <b>POA Ref</b>
                <span className="mono">
                  {selectedImporter.poaRefNo || "—"}
                  {selectedImporter.poaExpiry ? ` (exp ${selectedImporter.poaExpiry})` : ""}
                </span>
              </div>
              <div className="kv">
                <b>Bond</b>
                <span className="mono">
                  {selectedImporter.bondType}
                  {selectedImporter.bondNo ? ` · #${selectedImporter.bondNo}` : ""}
                  {selectedImporter.bondSuretyCode ? ` (Surety ${selectedImporter.bondSuretyCode})` : ""}
                </span>
              </div>
              <div className="kv">
                <b>Default Port</b>
                <span className="mono">{selectedImporter.defaultPort || "—"}</span>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h3>Standing Docs, Contacts &amp; Notes</h3>
              </div>
              {(selectedImporter.standingDocRequirements || []).length > 0 && (
                <div style={{ marginBottom: 8 }}>
                  <div className="hint" style={{ fontWeight: 600, marginBottom: 4 }}>
                    <FileCheck2 size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                    STANDING DOC REQUIREMENTS
                  </div>
                  {selectedImporter.standingDocRequirements.map((d, i) => (
                    <span key={i} className="pill teal pill-wrap">{d}</span>
                  ))}
                </div>
              )}
              {(selectedImporter.contacts || []).length > 0 && (
                <div style={{ marginBottom: 8 }}>
                  <div className="hint" style={{ fontWeight: 600, marginBottom: 4 }}>
                    <UserRound size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                    CONTACTS
                  </div>
                  {selectedImporter.contacts.map((c, i) => (
                    <div key={i} style={{ fontSize: 12, marginBottom: 3 }}>
                      <strong>{c.name}</strong>
                      {c.role ? <span className="muted"> ({c.role})</span> : null}
                      {c.email || c.phone ? (
                        <div className="mono muted" style={{ fontSize: 11 }}>
                          {[c.email, c.phone].filter(Boolean).join(" · ")}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
              <div className="kv">
                <b>Consignee</b>
                <span>{selectedImporter.importerNotes || "—"}</span>
              </div>
              <div className="kv" style={{ marginTop: 6 }}>
                <b>Account</b>
                <span>{primaryAccount?.generalNotes || "—"}</span>
              </div>
            </div>
          </div>

          <div className="card card-flush">
            <div className="card-header" style={{ padding: "12px 14px", marginBottom: 0 }}>
              <h3>
                Classification Precedent — {precedent.length} line{precedent.length === 1 ? "" : "s"}
                <span className="hint" style={{ textTransform: "none", marginLeft: 8, fontWeight: 400 }}>
                  (click any HTS code to copy)
                </span>
              </h3>
              {canEdit && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onNewHtsForImporter(selectedImporter.id)}
                >
                  <Plus size={13} /> New HTS Line
                </button>
              )}
            </div>
            {precedent.length === 0 ? (
              <div className="empty">No HTS classification precedent for this consignee yet.</div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>HTS / Ch. 99</th>
                      <th>SKU</th>
                      <th>Description</th>
                      <th>COO / MID</th>
                      <th>Duty</th>
                      <th>Flags</th>
                      <th>UOM</th>
                      <th>NetCHB Ref</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {precedent.map((h) => (
                      <tr key={h.id}>
                        <td className="mono">
                          <button
                            type="button"
                            className={`copy-code-btn mono ${copiedId === h.id ? "impact-flash" : ""}`}
                            title="Click to copy HTS code"
                            onClick={() => handleCopy(h.id, h.htsCode)}
                          >
                            <strong>{h.htsCode}</strong>
                            {copiedId === h.id ? <Check size={12} style={{ color: "var(--ok)" }} /> : <Copy size={11} className="muted" />}
                          </button>
                          {h.secondaryHts && (
                            <div className="muted" style={{ fontSize: 11 }}>
                              + {h.secondaryHts}
                            </div>
                          )}
                        </td>
                        <td className="mono">{h.sku || "—"}</td>
                        <td>
                          {h.itemDesc || "—"}
                          {h.itemNotes && (
                            <div className="hint" style={{ marginTop: 2 }}>
                              {h.itemNotes}
                            </div>
                          )}
                        </td>
                        <td className="mono">
                          {h.countryOfOrigin || "—"}
                          {h.manufacturerId && (
                            <div className="muted" style={{ fontSize: 11 }}>
                              {h.manufacturerId}
                            </div>
                          )}
                        </td>
                        <td className="mono">{h.dutyRate || "—"}</td>
                        <td>
                          <FlagPills flags={h.flags} />
                        </td>
                        <td className="mono">{[h.unit1, h.unit2].filter(Boolean).join(" / ") || "—"}</td>
                        <td className="mono muted">{h.netchbRefNo || "—"}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ marginRight: 4 }}
                            onClick={() => onAddHtsToEntry(h, selectedImporter)}
                            title="Add this line to the NetCHB Entry Builder"
                          >
                            + Entry
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => onEditHts(h)}
                            >
                              Edit
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
