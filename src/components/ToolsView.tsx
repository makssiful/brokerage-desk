import {
  AlertTriangle,
  ClipboardCopy,
  ExternalLink,
  Factory,
  History,
  Plus,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useMemo, useState } from "react";
import { generateCbpMid, isValidMidFormat } from "../domain/mid";
import { evaluateDateExpiry, formatHts, isFullHts10 } from "../domain/tariffs";
import type { Account, AuditEntry, HtsRecord, Importer } from "../domain/types";
import { searchUsitcHts, type UsitcHtsItem } from "../domain/usitc";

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
  }, [importers, hts, onEditImporter, onEditHts]);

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
        `Could not reach hts.usitc.gov directly (${err instanceof Error ? err.message : "network/CORS"}). You can open the official USITC HTS search in a new tab below.`,
      );
      setUsitcResults([]);
    } finally {
      setUsitcLoading(false);
    }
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
      <div className="grid-2">
        {/* Live USITC HTS Lookup */}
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

        {/* CBP MID Generator */}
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
            All POAs, bonds, account links, and 10-digit HTS codes look clean.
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
