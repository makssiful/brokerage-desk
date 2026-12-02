import { AlertTriangle, FileSpreadsheet, Pencil, Plus, Search, ShieldAlert } from "lucide-react";
import { useMemo, useState } from "react";
import { evaluateDateExpiry } from "../domain/tariffs";
import type { Account, HtsRecord, Importer } from "../domain/types";
import { FlagPills } from "./FlagPills";

export function LookupView({
  accounts,
  importers,
  hts,
  selectedImporterId,
  onSelectImporter,
  onEditAccount,
  onEditImporter,
  onEditHts,
  onNewHtsForImporter,
  onStartEntry,
  onAddHtsToEntry,
}: {
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  selectedImporterId: string;
  onSelectImporter: (id: string) => void;
  onEditAccount: (acct: Account) => void;
  onEditImporter: (imp: Importer) => void;
  onEditHts: (rec: HtsRecord) => void;
  onNewHtsForImporter: (importerId: string) => void;
  onStartEntry: (importer: Importer, primaryAccount?: Account) => void;
  onAddHtsToEntry: (htsRec: HtsRecord, importer: Importer) => void;
}) {
  const [pickerText, setPickerText] = useState("");
  const [openList, setOpenList] = useState(false);

  const selectedImporter = useMemo(
    () => importers.find((i) => i.id === selectedImporterId),
    [importers, selectedImporterId],
  );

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
    const poaExp = evaluateDateExpiry(selectedImporter.poaExpiry);
    if (poaExp.status === "EXPIRED") {
      list.push({ tone: "bad", text: `POA EXPIRED on ${selectedImporter.poaExpiry}` });
    } else if (poaExp.status === "EXPIRING_SOON") {
      list.push({
        tone: "warn",
        text: `POA expires in ${poaExp.daysRemaining} days (${selectedImporter.poaExpiry})`,
      });
    }
    if (selectedImporter.bondType === "NONE") {
      list.push({ tone: "warn", text: "No Continuous Bond on file — Single Transaction Bond required" });
    } else if (selectedImporter.bondType === "CONTINUOUS") {
      const bondExp = evaluateDateExpiry(selectedImporter.bondExpiry);
      if (bondExp.status === "EXPIRED") {
        list.push({ tone: "bad", text: `Continuous Bond EXPIRED on ${selectedImporter.bondExpiry}` });
      } else if (bondExp.status === "EXPIRING_SOON") {
        list.push({
          tone: "warn",
          text: `Continuous Bond expires in ${bondExp.daysRemaining} days (${selectedImporter.bondExpiry})`,
        });
      }
    }
    return list;
  }, [selectedImporter, linkedAccounts]);

  return (
    <div>
      <div className="toolbar">
        <div className="combo">
          <div style={{ position: "relative" }}>
            <Search
              size={15}
              className="muted"
              style={{ position: "absolute", left: 10, top: 10, pointerEvents: "none" }}
            />
            <input
              className="input"
              style={{ paddingLeft: 32 }}
              value={openList ? pickerText : selectedImporter ? selectedImporter.consigneeName : pickerText}
              onFocus={() => {
                setPickerText("");
                setOpenList(true);
              }}
              onBlur={() => setTimeout(() => setOpenList(false), 160)}
              onChange={(e) => {
                setPickerText(e.target.value);
                setOpenList(true);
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
                filteredImporters.map((imp) => {
                  const accts = imp.accountIds
                    .map((id) => accounts.find((a) => a.id === id)?.accountName)
                    .filter(Boolean)
                    .join(", ");
                  const count = hts.filter((h) => h.importerId === imp.id).length;
                  return (
                    <button
                      key={imp.id}
                      type="button"
                      className={`combo-item ${imp.id === selectedImporterId ? "active" : ""}`}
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
        ) : (
          <span className="muted">Pick a consignee to see compliance alerts, billing rules, POA/Bond status, and HTS precedent.</span>
        )}
      </div>

      {!selectedImporter && (
        <div className="card empty">
          {importers.length === 0 ? (
            <>No consignees yet. Load demo rows on the <b>Import / Export</b> tab or add a POA importer.</>
          ) : (
            <>Select a consignee above (or press <span className="mono">Ctrl+K</span>) to open their brokerage dossier.</>
          )}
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
                {primaryAccount && (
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
              <div className="kv">
                <b>AP Email</b>
                <span className="mono">{primaryAccount?.billingEmail || "—"}</span>
              </div>
              <div className="kv">
                <b>Rules</b>
                <span>{primaryAccount?.billingRules || "—"}</span>
              </div>
              <div className="kv">
                <b>Fees</b>
                <span>
                  {primaryAccount?.feesSchedule ||
                    (primaryAccount?.feeRules.baseEntryFee
                      ? `Entry $${primaryAccount.feeRules.baseEntryFee} (${primaryAccount.feeRules.includedLines} lines incl.)`
                      : "—")}
                </span>
              </div>
            </div>

            <div className="card">
              <div className="card-header">
                <h3>POA &amp; Bond</h3>
                <span className={`pill ${selectedImporter.poaStatus === "ACTIVE" ? "ok" : "bad"}`}>
                  {selectedImporter.poaStatus}
                </span>
              </div>
              <div className="kv">
                <b>IOR / EIN</b>
                <span className="mono">{selectedImporter.importerNo || "—"}</span>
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
                <h3>Desk Notes</h3>
              </div>
              <div className="kv">
                <b>Consignee</b>
                <span>{selectedImporter.importerNotes || "—"}</span>
              </div>
              <div className="kv" style={{ marginTop: 8 }}>
                <b>Account</b>
                <span>{primaryAccount?.generalNotes || "—"}</span>
              </div>
            </div>
          </div>

          <div className="card card-flush">
            <div className="card-header" style={{ padding: "12px 14px", marginBottom: 0 }}>
              <h3>
                Classification Precedent — {precedent.length} line{precedent.length === 1 ? "" : "s"}
              </h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNewHtsForImporter(selectedImporter.id)}
              >
                <Plus size={13} /> New HTS Line
              </button>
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
                          <strong>{h.htsCode}</strong>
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
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => onEditHts(h)}
                          >
                            Edit
                          </button>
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
