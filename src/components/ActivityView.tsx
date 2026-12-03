import { Download, History, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { toCsv } from "../domain/parsers";
import type { AuditAction, AuditEntry } from "../domain/types";

export function ActivityView({ audit }: { audit: AuditEntry[] }) {
  const [query, setQuery] = useState("");
  const [actionFilter, setActionFilter] = useState<AuditAction | "ALL">("ALL");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return audit.filter((e) => {
      if (actionFilter !== "ALL" && e.action !== actionFilter) return false;
      if (!q) return true;
      return `${e.actor} ${e.action} ${e.entityType} ${e.summary} ${e.timestamp}`
        .toLowerCase()
        .includes(q);
    });
  }, [audit, query, actionFilter]);

  const exportCsv = () => {
    const csv = toCsv(
      ["Timestamp", "Actor", "Action", "Entity Type", "Entity ID", "Summary"],
      filtered.map((e) => [e.timestamp, e.actor, e.action, e.entityType, e.entityId, e.summary]),
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `brokerage-activity-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="toolbar">
        <div className="search-wrap" style={{ maxWidth: 360 }}>
          <Search size={14} />
          <input
            className="search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter activity by actor, record, or action…"
          />
        </div>
        <select
          className="input"
          style={{ maxWidth: 180 }}
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value as AuditAction | "ALL")}
        >
          <option value="ALL">All Actions</option>
          <option value="CREATE">CREATE</option>
          <option value="UPDATE">UPDATE</option>
          <option value="DELETE">DELETE</option>
          <option value="UNDO">UNDO</option>
          <option value="IMPORT">IMPORT</option>
          <option value="RESTORE">RESTORE</option>
          <option value="WIPE">WIPE</option>
        </select>
        <span className="muted">
          Showing {filtered.length} of {audit.length} recorded {audit.length === 1 ? "event" : "events"} (19 CFR Part 163 trail)
        </span>
        <div className="spacer" />
        <button type="button" className="btn btn-ghost btn-sm" onClick={exportCsv} disabled={!filtered.length}>
          <Download size={14} /> Export CSV
        </button>
      </div>

      <div className="card card-flush">
        <div className="card-header" style={{ padding: "12px 14px", marginBottom: 0 }}>
          <h3>
            <History size={13} style={{ verticalAlign: "middle", marginRight: 5 }} />
            Activity &amp; Audit Trail
          </h3>
        </div>
        {filtered.length === 0 ? (
          <div className="empty">No matching activity events.</div>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Who</th>
                  <th>Action</th>
                  <th>Area</th>
                  <th>Change Summary</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry) => (
                  <tr key={entry.id}>
                    <td className="mono muted" style={{ whiteSpace: "nowrap" }}>
                      {entry.timestamp.replace("T", " ").slice(0, 19)}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{entry.actor}</td>
                    <td>
                      <span
                        className={`pill ${
                          entry.action === "DELETE" || entry.action === "WIPE"
                            ? "bad"
                            : entry.action === "CREATE" || entry.action === "UNDO"
                              ? "ok"
                              : "blue"
                        }`}
                      >
                        {entry.action}
                      </span>
                    </td>
                    <td>
                      <span className="pill none">{entry.entityType}</span>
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
