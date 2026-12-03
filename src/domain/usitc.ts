import { isFullHts10, normalizeHts } from "./tariffs";
import type { HtsRecord } from "./types";

export interface UsitcHtsItem {
  htsno: string;
  description: string;
  units: string[];
  general: string;
  special: string;
  other: string;
  indent: number;
  additionalDuties: string;
}

export interface UsitcReleaseInfo {
  name: string;
  title: string;
  description: string;
  status: string;
  releaseStart: string;
}

interface RawUsitcNode {
  htsno?: string;
  description?: string;
  units?: string[];
  general?: string;
  special?: string;
  other?: string;
  indent?: string | number;
  additionalDuties?: string;
  addiitionalDuties?: string;
}

interface RawReleaseNode {
  name?: string;
  title?: string;
  description?: string;
  status?: string;
  releaseStart?: string;
}

/**
 * Resolves the USITC API base URL:
 * - In local Vite dev (`npm run dev`), routes through `/api/usitc` proxy to avoid browser CORS blocks.
 * - In production, uses `VITE_USITC_PROXY_URL` if configured, otherwise attempts direct USITC REST endpoint.
 */
function getUsitcBaseUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | boolean> }).env;
  if (env?.VITE_USITC_PROXY_URL && typeof env.VITE_USITC_PROXY_URL === "string") {
    return env.VITE_USITC_PROXY_URL.replace(/\/$/, "");
  }
  if (env?.DEV) {
    return "/api/usitc";
  }
  return "https://hts.usitc.gov/reststop";
}

export async function searchUsitcHts(keyword: string, signal?: AbortSignal): Promise<UsitcHtsItem[]> {
  const q = keyword.trim();
  if (!q) return [];
  const url = `${getUsitcBaseUrl()}/search?keyword=${encodeURIComponent(q)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`USITC API returned HTTP ${res.status}`);
  }
  const raw: RawUsitcNode[] = await res.json();
  if (!Array.isArray(raw)) return [];

  const qDigits = normalizeHts(q);
  const items: UsitcHtsItem[] = raw
    .filter((r) => r && (r.htsno || r.description))
    .map((r) => ({
      htsno: (r.htsno || "").trim(),
      description: (r.description || "").replace(/<[^>]+>/g, "").trim(),
      units: Array.isArray(r.units) ? r.units.filter(Boolean) : [],
      general: (r.general || "").trim(),
      special: (r.special || "").trim(),
      other: (r.other || "").trim(),
      indent: Number(r.indent) || 0,
      additionalDuties: (r.additionalDuties || r.addiitionalDuties || "").trim(),
    }));

  if (qDigits.length >= 4) {
    items.sort((a, b) => {
      const aNorm = normalizeHts(a.htsno);
      const bNorm = normalizeHts(b.htsno);
      const aStarts = aNorm.startsWith(qDigits) ? 0 : 1;
      const bStarts = bNorm.startsWith(qDigits) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return aNorm.localeCompare(bNorm);
    });
  }
  return items.slice(0, 40);
}

/** Fetches the active HTSUS revision release metadata from USITC */
export async function fetchCurrentUsitcRelease(signal?: AbortSignal): Promise<UsitcReleaseInfo | null> {
  const res = await fetch(`${getUsitcBaseUrl()}/releaseList`, { signal });
  if (!res.ok) throw new Error(`USITC releaseList returned HTTP ${res.status}`);
  const list: RawReleaseNode[] = await res.json();
  if (!Array.isArray(list) || list.length === 0) return null;
  const active =
    list.find((r) => String(r.status || "").toLowerCase() === "current") || list[0];
  return {
    name: active.name || "",
    title: active.title || active.name || "Unknown Release",
    description: active.description || "",
    status: active.status || "",
    releaseStart: active.releaseStart || "",
  };
}

export type DriftStatus = "EXACT_MATCH" | "RATE_OR_UOM_CHANGED" | "NOT_FOUND";

export interface HtsDriftResult {
  record: HtsRecord;
  status: DriftStatus;
  liveItem?: UsitcHtsItem;
  changes: string[];
}

function normRate(s: string): string {
  return (s || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normUnit(s: string): string {
  return (s || "").replace(/\./g, "").trim().toUpperCase();
}

export async function auditPrecedentAgainstUsitc(
  records: HtsRecord[],
  onProgress?: (checked: number, total: number) => void,
  fetcher: (q: string) => Promise<UsitcHtsItem[]> = searchUsitcHts,
): Promise<HtsDriftResult[]> {
  const eligible = records.filter((r) => isFullHts10(r.htsCode));
  const uniqueNorms = Array.from(new Set(eligible.map((r) => r.htsNorm)));
  const cache = new Map<string, UsitcHtsItem | undefined>();

  for (let i = 0; i < uniqueNorms.length; i++) {
    const norm = uniqueNorms[i];
    const items = await fetcher(norm);
    const exact = items.find((item) => normalizeHts(item.htsno) === norm);
    cache.set(norm, exact);
    onProgress?.(i + 1, uniqueNorms.length);
  }

  const results: HtsDriftResult[] = [];
  for (const record of eligible) {
    const live = cache.get(record.htsNorm);
    if (!live) {
      results.push({
        record,
        status: "NOT_FOUND",
        changes: ["10-digit HTS code not found in active USITC schedule (may be retired/superseded)."],
      });
      continue;
    }

    const changes: string[] = [];
    if (live.general && normRate(live.general) !== normRate(record.dutyRate)) {
      changes.push(`Duty rate: saved "${record.dutyRate || "blank"}" → USITC "${live.general}"`);
    }
    const liveU1 = normUnit(live.units[0] || "");
    const liveU2 = normUnit(live.units[1] || "");
    if (liveU1 && normUnit(record.unit1) !== liveU1) {
      changes.push(`Unit 1: saved "${record.unit1 || "blank"}" → USITC "${liveU1}"`);
    }
    if (normUnit(record.unit2) !== liveU2) {
      changes.push(`Unit 2: saved "${record.unit2 || "blank"}" → USITC "${liveU2 || "none"}"`);
    }

    results.push({
      record,
      status: changes.length > 0 ? "RATE_OR_UOM_CHANGED" : "EXACT_MATCH",
      liveItem: live,
      changes,
    });
  }
  return results;
}
