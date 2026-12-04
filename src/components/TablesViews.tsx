import { Check, Copy, Download, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toCsv } from "../domain/parsers";
import { evaluateDateExpiry, isFullHts10, normalizeHts } from "../domain/tariffs";
import type { Account, HtsRecord, Importer } from "../domain/types";
import { FlagPills } from "./FlagPills";

const PAGE_SIZE = 50;

function downloadCsv(name: string, csv: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function PaginationBar({
  total,
  page,
  onPage,
}: {
  total: number;
  page: number;
  onPage: (p: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (total <= PAGE_SIZE) return null;
  const start = page * PAGE_SIZE + 1;
  const end = Math.min(total, (page + 1) * PAGE_SIZE);
  return (
    <div className="pagination">
      <span>
        Showing {start}–{end} of {total}
      </span>
      <div style={{ display: "flex", gap: 6 }}>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={page === 0}
          onClick={() => onPage(page - 1)}
        >
          Prev
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={page + 1 >= totalPages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}

export function AccountsView({
  accounts,
  importers,
  filter,
  canEdit = true,
  onNew,
  onEdit,
  onDelete,
}: {
  accounts: Account[];
  importers: Importer[];
  filter: string;
  canEdit?: boolean;
  onNew: () => void;
  onEdit: (acct: Account) => void;
  onDelete: (acct: Account) => void;
}) {
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [filter]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter((a) =>
      `${a.accountName} ${a.accountRefNo} ${a.billingEmail} ${a.billingRules} ${a.feesSchedule}`
        .toLowerCase()
        .includes(q),
    );
  }, [accounts, filter]);

  const rows = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const exportCsv = () => {
    const csv = toCsv(
      ["Account Name", "Type", "Ref#", "Folder", "Billing Email", "ACH/PMS", "Important Flags", "Billing Rules", "Fees Schedule", "Contacts", "Notes"],
      filtered.map((a) => [
        a.accountName,
        a.accountType,
        a.accountRefNo,
        a.folderInfo,
        a.billingEmail,
        a.achPms ? "YES" : "NO",
        a.importantFlags.join("; "),
        a.billingRules,
        a.feesSchedule,
        (a.contacts || []).map((c) => `${c.name} <${c.email}>`).join("; "),
        a.generalNotes,
      ]),
    );
    downloadCsv(`brokerage-accounts-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  return (
    <div>
      <div className="toolbar">
        {canEdit && (
          <button type="button" className="btn btn-primary" onClick={onNew}>
            <Plus size={15} /> New Account
          </button>
        )}
        <span className="muted">Freight forwarders and direct clients — billing rules &amp; fee schedules live here once.</span>
        <div className="spacer" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={!filtered.length}>
          <Download size={14} /> {filter.trim() ? `Export Filtered (${filtered.length})` : "Export CSV"}
        </button>
      </div>

      <div className="card card-flush">
        {rows.length === 0 ? (
          <div className="empty">No matching accounts. Click “New Account” or load demo data on Import / Export.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Type</th>
                  <th>POA Consignees</th>
                  <th>Alerts</th>
                  <th>Billing / Fees</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const linkedCount = importers.filter((i) => i.accountIds.includes(a.id)).length;
                  return (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.accountName}</strong>
                        <div className="muted mono">{a.accountRefNo || "—"}</div>
                      </td>
                      <td>
                        <span className={`pill ${a.accountType === "FF" ? "blue" : "ok"}`}>
                          {a.accountType === "FF" ? "Forwarder" : "Direct Client"}
                        </span>
                        {a.achPms && <span className="pill teal">ACH/PMS</span>}
                      </td>
                      <td className="num">{linkedCount}</td>
                      <td>
                        {a.importantFlags.length ? (
                          <span className="pill bad" title={a.importantFlags.join(" · ")}>
                            {a.importantFlags.length} flag{a.importantFlags.length > 1 ? "s" : ""}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="muted" style={{ maxWidth: 340 }}>
                        {a.feeRules.baseEntryFee > 0 && (
                          <div className="mono" style={{ color: "var(--text)" }}>
                            Entry ${a.feeRules.baseEntryFee} · ISF ${a.feeRules.isfFee} · PGA ${a.feeRules.pgaFee}
                          </div>
                        )}
                        <div style={{ fontSize: 12 }}>
                          {(a.feesSchedule || a.billingRules || "—").slice(0, 72)}
                        </div>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ marginRight: 6 }}
                              onClick={() => onEdit(a)}
                            >
                              <Pencil size={13} /> Edit
                            </button>
                            <button type="button" className="btn btn-danger btn-sm" onClick={() => onDelete(a)}>
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar total={filtered.length} page={page} onPage={setPage} />
      </div>
    </div>
  );
}

export function ImportersView({
  accounts,
  importers,
  hts,
  filter,
  canEdit = true,
  onNew,
  onEdit,
  onDelete,
  onOpenLookup,
}: {
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  filter: string;
  canEdit?: boolean;
  onNew: () => void;
  onEdit: (imp: Importer) => void;
  onDelete: (imp: Importer) => void;
  onOpenLookup: (importerId: string) => void;
}) {
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [filter]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return importers;
    return importers.filter((i) => {
      const accts = i.accountIds
        .map((id) => accounts.find((a) => a.id === id)?.accountName || "")
        .join(" ");
      return `${i.consigneeName} ${i.importerNo} ${i.poaRefNo} ${i.importerNotes} ${accts}`
        .toLowerCase()
        .includes(q);
    });
  }, [importers, accounts, filter]);

  const rows = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const exportCsv = () => {
    const csv = toCsv(
      [
        "Consignee",
        "EIN/IOR",
        "Channel",
        "Managed By",
        "POA Status",
        "POA Signed",
        "POA Ref",
        "POA Expiry",
        "Bond Type",
        "Bond #",
        "Default Port",
        "Standing Docs",
        "Flags",
        "Notes",
      ],
      filtered.map((i) => [
        i.consigneeName,
        i.importerNo,
        i.poaChannel,
        i.accountIds.map((id) => accounts.find((a) => a.id === id)?.accountName).filter(Boolean).join("; "),
        i.poaStatus,
        i.poaSignedDate,
        i.poaRefNo,
        i.poaExpiry,
        i.bondType,
        i.bondNo,
        i.defaultPort,
        (i.standingDocRequirements || []).join("; "),
        i.importantFlags.join("; "),
        i.importerNotes,
      ]),
    );
    downloadCsv(`brokerage-importers-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  return (
    <div>
      <div className="toolbar">
        {canEdit && (
          <button type="button" className="btn btn-primary" onClick={onNew}>
            <Plus size={15} /> New POA Importer
          </button>
        )}
        <span className="muted">Consignees with POA &amp; Bond profiles. Supports linking multiple forwarders.</span>
        <div className="spacer" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={!filtered.length}>
          <Download size={14} /> {filter.trim() ? `Export Filtered (${filtered.length})` : "Export CSV"}
        </button>
      </div>

      <div className="card card-flush">
        {rows.length === 0 ? (
          <div className="empty">No matching POA importers.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Consignee / EIN</th>
                  <th>Channel &amp; Accounts</th>
                  <th>POA Status</th>
                  <th>Bond</th>
                  <th>HTS Lines</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => {
                  const linkedAccts = i.accountIds
                    .map((id) => accounts.find((a) => a.id === id)?.accountName)
                    .filter(Boolean);
                  const htsCount = hts.filter((h) => h.importerId === i.id).length;
                  const poaExp = evaluateDateExpiry(i.poaExpiry, 60);
                  return (
                    <tr key={i.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => onOpenLookup(i.id)}
                          style={{
                            background: "none",
                            border: 0,
                            padding: 0,
                            color: "var(--accent)",
                            fontWeight: 650,
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                        >
                          {i.consigneeName}
                        </button>
                        <div className="muted mono">{i.importerNo || "No EIN/IOR"}</div>
                      </td>
                      <td>
                        <span className={`pill ${i.poaChannel === "DIRECT" ? "ok" : "blue"}`}>
                          {i.poaChannel === "DIRECT" ? "Direct" : "Through FF"}
                        </span>
                        <div style={{ fontSize: 12, marginTop: 2 }}>
                          {linkedAccts.length ? linkedAccts.join(", ") : <span className="pill warn">Unlinked</span>}
                        </div>
                      </td>
                      <td>
                        <span className={`pill ${i.poaStatus === "ACTIVE" && poaExp.status !== "EXPIRED" ? "ok" : "bad"}`}>
                          {poaExp.status === "EXPIRED" ? "EXPIRED" : i.poaStatus}
                        </span>
                        {poaExp.status === "EXPIRING_SOON" && (
                          <span className="pill warn">{poaExp.daysRemaining}d left</span>
                        )}
                        <div className="hint mono">
                          {i.poaSignedDate ? `Signed ${i.poaSignedDate} · ` : ""}
                          {i.poaExpiry ? `Exp ${i.poaExpiry}` : i.poaRefNo || "—"}
                        </div>
                      </td>
                      <td>
                        <span className={`pill ${i.bondType === "CONTINUOUS" ? "teal" : i.bondType === "SINGLE" ? "warn" : "bad"}`}>
                          {i.bondType}
                        </span>
                        <div className="hint mono">{i.bondNo || "—"}</div>
                      </td>
                      <td className="num">{htsCount}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ marginRight: 6 }}
                              onClick={() => onEdit(i)}
                            >
                              <Pencil size={13} /> Edit
                            </button>
                            <button type="button" className="btn btn-danger btn-sm" onClick={() => onDelete(i)}>
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar total={filtered.length} page={page} onPage={setPage} />
      </div>
    </div>
  );
}

export function HtsReferenceView({
  importers,
  hts,
  filter,
  canEdit = true,
  onNew,
  onEdit,
  onDelete,
  onAddToEntry,
  onCopyHts,
}: {
  importers: Importer[];
  hts: HtsRecord[];
  filter: string;
  canEdit?: boolean;
  onNew: () => void;
  onEdit: (rec: HtsRecord) => void;
  onDelete: (rec: HtsRecord) => void;
  onAddToEntry: (rec: HtsRecord, imp?: Importer) => void;
  onCopyHts: (code: string) => void;
}) {
  const [page, setPage] = useState(0);
  const [copiedId, setCopiedId] = useState("");
  useEffect(() => setPage(0), [filter]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const qDigits = normalizeHts(q);
    if (!q) return hts;
    return hts.filter((h) => {
      const imp = importers.find((i) => i.id === h.importerId);
      const hay = [
        h.htsCode,
        h.htsNorm,
        h.secondaryHts,
        h.sku,
        h.itemDesc,
        h.countryOfOrigin,
        h.manufacturerId,
        h.netchbRefNo,
        h.flags.join(" "),
        h.itemNotes,
        imp?.consigneeName || "",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q) || (qDigits.length >= 4 && h.htsNorm.includes(qDigits));
    });
  }, [hts, importers, filter]);

  const rows = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const exportCsv = () => {
    const csv = toCsv(
      ["Consignee", "SKU", "HTS Code", "Secondary Ch.99", "Description", "COO", "MID", "SPI", "Duty Rate", "Flags", "AD/CVD Case", "Unit1", "Unit2", "NetCHB Ref", "CROSS Ruling", "Notes"],
      filtered.map((h) => [
        importers.find((i) => i.id === h.importerId)?.consigneeName || "",
        h.sku,
        h.htsCode,
        h.secondaryHts,
        h.itemDesc,
        h.countryOfOrigin,
        h.manufacturerId,
        h.specialProgram,
        h.dutyRate,
        h.flags.join("; "),
        h.adcvdCaseNo,
        h.unit1,
        h.unit2,
        h.netchbRefNo,
        h.rulingRef,
        h.itemNotes,
      ]),
    );
    downloadCsv(`brokerage-hts-reference-${new Date().toISOString().slice(0, 10)}.csv`, csv);
  };

  const handleCopy = (id: string, code: string) => {
    onCopyHts(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? "" : prev)), 1500);
  };

  return (
    <div>
      <div className="toolbar">
        {canEdit && (
          <button type="button" className="btn btn-primary" onClick={onNew}>
            <Plus size={15} /> New HTS Line
          </button>
        )}
        <span className="muted">Classification precedent library (click any HTS code to copy).</span>
        <div className="spacer" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={!filtered.length}>
          <Download size={14} /> {filter.trim() ? `Export Filtered (${filtered.length})` : "Export CSV"}
        </button>
      </div>

      <div className="card card-flush">
        {rows.length === 0 ? (
          <div className="empty">No matching HTS precedent lines.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>HTS / Ch.99</th>
                  <th>Consignee / SKU</th>
                  <th>Description</th>
                  <th>COO / MID</th>
                  <th>Duty</th>
                  <th>Tariff &amp; PGA Flags</th>
                  <th>UOM</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((h) => {
                  const imp = importers.find((i) => i.id === h.importerId);
                  return (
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
                        {!isFullHts10(h.htsCode) && <span className="pill warn">Not 10d</span>}
                        {h.secondaryHts && <div className="hint">+ {h.secondaryHts}</div>}
                      </td>
                      <td>
                        <div>{imp ? imp.consigneeName : <span className="muted">—</span>}</div>
                        <div className="hint mono">{[h.sku, h.netchbRefNo].filter(Boolean).join(" · ") || "—"}</div>
                      </td>
                      <td style={{ maxWidth: 280 }}>
                        {h.itemDesc || "—"}
                        {h.rulingRef && <div className="hint mono">Ruling: {h.rulingRef}</div>}
                      </td>
                      <td className="mono">
                        {h.countryOfOrigin || "—"}
                        {h.manufacturerId && <div className="hint">{h.manufacturerId}</div>}
                      </td>
                      <td className="mono">{h.dutyRate || "—"}</td>
                      <td>
                        <FlagPills flags={h.flags} />
                      </td>
                      <td className="mono">{[h.unit1, h.unit2].filter(Boolean).join(" / ") || "—"}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ marginRight: 4 }}
                          onClick={() => onAddToEntry(h, imp)}
                          title="Add to NetCHB Entry Builder"
                        >
                          + Entry
                        </button>
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ marginRight: 4 }}
                              onClick={() => onEdit(h)}
                            >
                              Edit
                            </button>
                            <button type="button" className="btn btn-danger btn-sm" onClick={() => onDelete(h)}>
                              <Trash2 size={13} />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <PaginationBar total={filtered.length} page={page} onPage={setPage} />
      </div>
    </div>
  );
}
