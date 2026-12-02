import { normalizeHts } from "./tariffs";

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

interface RawUsitcNode {
  htsno?: string;
  description?: string;
  units?: string[];
  general?: string;
  special?: string;
  other?: string;
  indent?: string | number;
  additionalDuties?: string;
  addiitionalDuties?: string; // known typo in live USITC JSON
}

export async function searchUsitcHts(keyword: string, signal?: AbortSignal): Promise<UsitcHtsItem[]> {
  const q = keyword.trim();
  if (!q) return [];
  const url = `https://hts.usitc.gov/reststop/search?keyword=${encodeURIComponent(q)}`;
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

  // If user searched by digits, prioritize exact/prefix HTS matches first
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
