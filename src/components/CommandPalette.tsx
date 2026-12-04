import { Search } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { normalizeHts } from "../domain/tariffs";
import type { Account, HtsRecord, Importer } from "../domain/types";

export interface PaletteHit {
  id: string;
  kind: "importer" | "account" | "hts";
  title: string;
  subtitle: string;
  badge: string;
}

export function CommandPalette({
  open,
  onClose,
  accounts,
  importers,
  hts,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  onSelect: (hit: PaletteHit) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const hits = useMemo<PaletteHit[]>(() => {
    const q = query.trim().toLowerCase();
    const qDigits = normalizeHts(q);
    const impHits: PaletteHit[] = [];
    const acctHits: PaletteHit[] = [];
    const htsHits: PaletteHit[] = [];

    for (const imp of importers) {
      const hay = `${imp.consigneeName} ${imp.importerNo} ${imp.poaRefNo}`.toLowerCase();
      if (!q || hay.includes(q)) {
        const acctNames = imp.accountIds
          .map((aid) => accounts.find((a) => a.id === aid)?.accountName)
          .filter(Boolean)
          .join(", ");
        impHits.push({
          id: imp.id,
          kind: "importer",
          title: imp.consigneeName,
          subtitle: [imp.importerNo, acctNames || "Unlinked"].filter(Boolean).join(" · "),
          badge: "Consignee",
        });
      }
    }

    for (const acct of accounts) {
      const hay = `${acct.accountName} ${acct.accountRefNo} ${acct.billingEmail}`.toLowerCase();
      if (!q || hay.includes(q)) {
        acctHits.push({
          id: acct.id,
          kind: "account",
          title: acct.accountName,
          subtitle: [acct.accountRefNo, acct.accountType === "FF" ? "Forwarder" : "Direct"].filter(Boolean).join(" · "),
          badge: "Account",
        });
      }
    }

    for (const h of hts) {
      const imp = importers.find((i) => i.id === h.importerId);
      const hay = `${h.htsCode} ${h.htsNorm} ${h.sku} ${h.itemDesc} ${h.netchbRefNo} ${imp?.consigneeName || ""}`.toLowerCase();
      if (!q || hay.includes(q) || (qDigits.length >= 4 && h.htsNorm.includes(qDigits))) {
        htsHits.push({
          id: h.id,
          kind: "hts",
          title: `${h.htsCode}${h.sku ? ` · ${h.sku}` : ""}`,
          subtitle: `${h.itemDesc || "No description"}${imp ? ` (${imp.consigneeName})` : ""}`,
          badge: "HTS",
        });
      }
    }

    // Balance categories (up to 8 each, filling remainder if a category is short) so HTS matches are never crowded out
    const out: PaletteHit[] = [
      ...impHits.slice(0, 8),
      ...acctHits.slice(0, 8),
      ...htsHits.slice(0, 8),
    ];
    if (out.length < 24) {
      const extras = [...impHits.slice(8), ...acctHits.slice(8), ...htsHits.slice(8)];
      out.push(...extras.slice(0, 24 - out.length));
    }
    return out;
  }, [query, accounts, importers, hts]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="mask"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.14 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Quick command lookup"
        >
          <motion.div
            className="modal modal-sm"
            style={{ padding: 0, overflow: "hidden" }}
            initial={{ opacity: 0, scale: 0.97, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -6 }}
            transition={{ duration: 0.17, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
          >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 14px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <Search size={16} className="muted" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIdx((i) => Math.min(hits.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && hits[activeIdx]) {
                onSelect(hits[activeIdx]);
                onClose();
              }
            }}
            placeholder="Jump to consignee, EIN, forwarder, SKU, 10-digit HTS, or NetCHB ref…"
            style={{
              flex: 1,
              background: "transparent",
              border: 0,
              outline: "none",
              fontSize: 14,
            }}
          />
          <span className="hint">ESC</span>
        </div>
        <div style={{ maxHeight: 360, overflow: "auto" }}>
          {hits.length === 0 ? (
            <div className="empty">No matching accounts, consignees, or HTS lines.</div>
          ) : (
            hits.map((hit, idx) => (
              <button
                key={`${hit.kind}-${hit.id}`}
                type="button"
                className={`combo-item ${idx === activeIdx ? "active" : ""}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onSelect(hit);
                  onClose();
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }} className={hit.kind === "hts" ? "mono" : undefined}>
                    {hit.title}
                  </div>
                  <div className="hint" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {hit.subtitle}
                  </div>
                </div>
                <span className={`pill ${hit.kind === "hts" ? "purple" : hit.kind === "importer" ? "ok" : "blue"}`}>
                  {hit.badge}
                </span>
              </button>
            ))
          )}
        </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
