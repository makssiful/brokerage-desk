import { formatHts, inferDefaultAdditionalDutyPct, normalizeHts, validateImporterNo } from "./tariffs";
import {
  DEFAULT_FEE_RULES,
  type Account,
  type AuditEntry,
  type BackupPayloadV1,
  type BackupPayloadV2,
  type EntryLine,
  type EntryWorksheet,
  type HtsRecord,
  type Importer,
  type PoaStatus,
} from "./types";

/**
 * RFC-4180 compliant parser supporting both CSV (',') and Excel TSV ('\t'),
 * including quoted multi-line cells and escaped quotes ("").
 */
export function parseDelimited(text: string, delimiter: "," | "\t" = ","): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (inQuotes) {
      if (c === '"' && clean[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        cur += c;
      }
    } else {
      if (c === '"' && cur === "") {
        inQuotes = true;
      } else if (c === delimiter) {
        row.push(cur);
        cur = "";
      } else if (c === "\n") {
        row.push(cur);
        rows.push(row);
        row = [];
        cur = "";
      } else if (c !== "\r") {
        cur += c;
      }
    }
  }
  if (cur !== "" || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/** Auto-detect whether pasted text is TSV (Excel) or CSV */
export function parseAutoDelimited(text: string): { delimiter: "\t" | ","; rows: string[][] } {
  const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0) || "";
  const tabs = (firstLine.match(/\t/g) || []).length;
  const commas = (firstLine.match(/,/g) || []).length;
  const delimiter: "\t" | "," = tabs >= commas && tabs > 0 ? "\t" : ",";
  return { delimiter, rows: parseDelimited(text, delimiter) };
}

export function normalizeHeader(h: string): string {
  return String(h || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

export const ACCOUNT_HEADER_ALIASES: Record<string, string[]> = {
  accountName: ["client", "clientname", "account", "accountname", "name", "company", "forwarder"],
  accountType: ["type", "accounttype", "kind", "category"],
  accountRefNo: ["ref", "refno", "refnum", "reference", "accountref", "accountrefno", "internalref"],
  folderInfo: ["folder", "foldertopright", "folderinfo", "folderpath", "drive", "path"],
  importantFlags: ["important", "importantflags", "flags", "alerts", "warnings", "criticalflags"],
  billingEmail: ["billingemail", "apemail", "email", "invoiceemail"],
  billingRules: ["billing", "billingrules", "billinginfo", "invoice", "invoicing"],
  feesSchedule: ["fees", "feesschedule", "feeschedule", "fee", "rates", "pricing"],
  generalNotes: ["notes", "note", "generalnotes", "comments", "remarks"],
};

export const IMPORTER_HEADER_ALIASES: Record<string, string[]> = {
  consigneeName: ["consignee", "consigneename", "importername", "importer", "company", "client", "name"],
  importerNo: ["importerno", "importernum", "ein", "taxid", "ior", "iorno", "irsno", "cbpno"],
  poaChannel: ["channel", "poachannel", "poatype"],
  accountName: ["account", "accountname", "forwarder", "ff", "managedby", "broker"],
  poaStatus: ["poastatus", "status"],
  poaRefNo: ["poaref", "poarefno", "poafile", "poalocation", "poa"],
  poaSignedDate: ["poasigned", "poasigneddate", "signeddate", "poaeffective", "poaexecuted"],
  poaExpiry: ["expiry", "poaexpiry", "expires", "expiration", "expdate"],
  bondType: ["bondtype", "bond"],
  bondNo: ["bondno", "bondnum", "bondnumber"],
  bondExpiry: ["bondexpiry", "bondexp"],
  defaultPort: ["port", "defaultport", "portofentry"],
  standingDocRequirements: ["docs", "docreqs", "standingdocs", "standingdocrequirements", "docrequirements", "requireddocs"],
  importantFlags: ["important", "importantflags", "flags", "alerts"],
  importerNotes: ["notes", "importernotes", "comments", "remarks"],
};

export const HTS_HEADER_ALIASES: Record<string, string[]> = {
  consigneeName: ["consignee", "consigneename", "importer", "company", "client"],
  sku: ["sku", "partno", "partnumber", "itemno", "itemcode", "model", "style"],
  itemDesc: ["desc", "description", "itemdesc", "commodity", "goods", "tariffdescription"],
  secondaryHts: ["secondaryhts", "ch99", "chapter99", "hts2nd", "addlhts"],
  countryOfOrigin: ["coo", "country", "countryoforigin", "origin", "origincountry"],
  manufacturerId: ["mid", "manufacturerid", "mfgid", "manufacturer"],
  specialProgram: ["spi", "specialprogram", "fta", "program"],
  dutyRate: ["duty", "dutyrate", "rate", "generalrate"],
  flags: ["list", "flags", "tarifflist", "tarifflistflags", "listflags", "tariff", "pga"],
  adcvdCaseNo: ["adcvd", "adcvdcase", "caseno", "adcvdcaseno"],
  unit1: ["unit1", "uom1", "msmt", "unit", "units", "measurement", "unitmeasurements", "uom"],
  unit2: ["unit2", "uom2"],
  netchbRefNo: ["netchb", "netchbref", "netchbrefno", "entry", "entryno", "entryref", "ncbref"],
  rulingRef: ["ruling", "rulingref", "cross", "crossruling"],
  itemNotes: ["notes", "itemnotes", "remarks", "comments", "htsnotes"],
};

/**
 * Matches headers uniquely so a single column (e.g. "Importer") can never be mapped
 * to two different fields at the same time.
 */
export function mapHeaders(
  headers: string[],
  aliases: Record<string, string[]>,
): Record<string, number> {
  const norm = headers.map(normalizeHeader);
  const usedCols = new Set<number>();
  const map: Record<string, number> = {};

  for (const [field, list] of Object.entries(aliases)) {
    let found = -1;
    for (const alias of list) {
      const idx = norm.findIndex((h, i) => !usedCols.has(i) && h === alias);
      if (idx >= 0) {
        found = idx;
        usedCols.add(idx);
        break;
      }
    }
    map[field] = found;
  }
  return map;
}

function parsePoaStatus(raw: string): PoaStatus | null {
  const u = (raw || "").trim().toUpperCase();
  if (!u) return null;
  if (/REVOK/.test(u)) return "REVOKED";
  if (/EXPIR/.test(u)) return "EXPIRED";
  if (/PEND/.test(u)) return "PENDING";
  if (/ACTIV|VALID|OK/.test(u)) return "ACTIVE";
  return null;
}

/** Parse structured or free-text tariff/PGA strings into canonical flag codes */
export function parseTariffFlags(raw: string): string[] {
  const text = String(raw || "").trim();
  if (!text) return [];
  const upper = text.toUpperCase();
  const out = new Set<string>();

  for (const tok of upper.split(/[,;|]+/)) {
    const clean = tok.trim().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "");
    if (!clean) continue;
    if (clean === "SEC301_LIST4") {
      out.add("SEC301_LIST4A");
    } else if (
      /^(SEC232_STEEL|SEC232_ALUM|SEC232_DERIV|SEC301_LIST1|SEC301_LIST2|SEC301_LIST3|SEC301_LIST4A|IEEPA_RECIPROCAL|ADCVD|PGA|PGA_FDA|PGA_USDA|PGA_LACEY|PGA_EPA_TSCA|PGA_DOT_NHTSA|PGA_FCC|PGA_CPSC|PGA_FWS)$/.test(
        clean,
      )
    ) {
      out.add(clean);
    }
  }

  if (/\bSTEEL\b/.test(upper)) out.add("SEC232_STEEL");
  if (/\bALUM(?:INUM)?\b/.test(upper)) out.add("SEC232_ALUM");
  if (/\bDERIV(?:ATIVE)?\b/.test(upper) && /232|STEEL|ALUM/.test(upper)) out.add("SEC232_DERIV");
  if (/\bAD[\s/-]*CVD\b|\bANTIDUMPING\b|\bCOUNTERVAIL/.test(upper)) out.add("ADCVD");
  if (/\bIEEPA\b|\bRECIPROCAL\b/.test(upper)) out.add("IEEPA_RECIPROCAL");

  const listMatches = upper.matchAll(/\bLIST\s*#?\s*(1|2|3|4A|4)\b/g);
  for (const m of listMatches) {
    out.add(m[1] === "4" || m[1] === "4A" ? "SEC301_LIST4A" : `SEC301_LIST${m[1]}`);
  }

  let foundSpecificPga = false;
  if (/\bFDA\b/.test(upper)) {
    out.add("PGA_FDA");
    foundSpecificPga = true;
  }
  if (/\bUSDA\b|\bAPHIS\b/.test(upper)) {
    out.add("PGA_USDA");
    foundSpecificPga = true;
  }
  if (/\bLACEY\b/.test(upper)) {
    out.add("PGA_LACEY");
    foundSpecificPga = true;
  }
  if (/\bEPA\b|\bTSCA\b/.test(upper)) {
    out.add("PGA_EPA_TSCA");
    foundSpecificPga = true;
  }
  if (/\bDOT\b|\bNHTSA\b|\bHS-?7\b/.test(upper)) {
    out.add("PGA_DOT_NHTSA");
    foundSpecificPga = true;
  }
  if (/\bFCC\b/.test(upper)) {
    out.add("PGA_FCC");
    foundSpecificPga = true;
  }
  if (/\bCPSC\b/.test(upper)) {
    out.add("PGA_CPSC");
    foundSpecificPga = true;
  }
  if (/\bUSFWS\b|\bFWS\b/.test(upper)) {
    out.add("PGA_FWS");
    foundSpecificPga = true;
  }
  if (/\bPGA\b/.test(upper) && !foundSpecificPga) {
    out.add("PGA");
  }

  return Array.from(out);
}

export type ImportTarget = "accounts" | "importers" | "hts";
export type DuplicateStrategy = "skip" | "upsert";

export interface ImportPreview {
  target: ImportTarget;
  headers: string[];
  matchedFields: string[];
  error?: string;
  createCount: number;
  updateCount: number;
  duplicateCount: number;
  skipCount: number;
  warnings: string[];
  accountsToUpsert: Array<{ existingId?: string; data: Omit<Account, "id" | "createdAt" | "updatedAt"> }>;
  importersToUpsert: Array<{
    existingId?: string;
    accountNameHint?: string;
    data: Omit<Importer, "id" | "createdAt" | "updatedAt">;
  }>;
  htsToUpsert: Array<{
    existingId?: string;
    consigneeNameHint: string;
    data: Omit<HtsRecord, "id" | "createdAt" | "updatedAt">;
  }>;
}

export function previewImport(
  rawText: string,
  target: ImportTarget,
  existing: { accounts: Account[]; importers: Importer[]; hts: HtsRecord[] },
  options: { multiHtsColumns?: boolean; duplicateStrategy?: DuplicateStrategy } = {},
): ImportPreview {
  const { multiHtsColumns = true, duplicateStrategy = "skip" } = options;
  const empty: ImportPreview = {
    target,
    headers: [],
    matchedFields: [],
    createCount: 0,
    updateCount: 0,
    duplicateCount: 0,
    skipCount: 0,
    warnings: [],
    accountsToUpsert: [],
    importersToUpsert: [],
    htsToUpsert: [],
  };

  if (!rawText.trim()) return { ...empty, error: "Nothing to import." };

  const { rows } = parseAutoDelimited(rawText);
  if (rows.length < 2) {
    return { ...empty, error: "Need a header row plus at least one data row." };
  }

  const headers = rows[0];
  const body = rows.slice(1);
  const cell = (r: string[], idx: number) => (idx >= 0 && r[idx] != null ? r[idx].trim() : "");

  if (target === "accounts") {
    const map = mapHeaders(headers, ACCOUNT_HEADER_ALIASES);
    const matchedFields = Object.entries(map)
      .filter(([, i]) => i >= 0)
      .map(([f]) => f);
    if (map.accountName < 0) {
      return {
        ...empty,
        headers,
        matchedFields,
        error: "Could not find an Account / Client Name column.",
      };
    }

    const existingByName = new Map(existing.accounts.map((a) => [a.accountName.toLowerCase(), a]));
    const seenInFile = new Set<string>();
    const out: ImportPreview = { ...empty, headers, matchedFields };

    for (const r of body) {
      const name = cell(r, map.accountName);
      if (!name) {
        out.skipCount++;
        continue;
      }
      const key = name.toLowerCase();
      if (seenInFile.has(key)) {
        out.duplicateCount++;
        out.warnings.push(`Duplicate row in file skipped: "${name}"`);
        continue;
      }
      seenInFile.add(key);

      const rawType = cell(r, map.accountType).toUpperCase();
      const parsedType = rawType
        ? /DIRECT|CLIENT(?!.*FF)/.test(rawType) && !/FF|FORWARD/.test(rawType)
          ? "DIRECT_CLIENT"
          : "FF"
        : null;

      const flagsRaw = cell(r, map.importantFlags);
      const importantFlags = flagsRaw
        ? flagsRaw
            .split(/[;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

      const match = existingByName.get(key);
      if (match && duplicateStrategy === "skip") {
        out.duplicateCount++;
        continue;
      }

      const data: Omit<Account, "id" | "createdAt" | "updatedAt"> = {
        accountName: name,
        accountType: parsedType || match?.accountType || "FF",
        accountRefNo: cell(r, map.accountRefNo) || match?.accountRefNo || "",
        folderInfo: cell(r, map.folderInfo) || match?.folderInfo || "",
        importantFlags: importantFlags.length ? importantFlags : match?.importantFlags || [],
        billingEmail: cell(r, map.billingEmail) || match?.billingEmail || "",
        achPms: match?.achPms || false,
        billingRules: cell(r, map.billingRules) || match?.billingRules || "",
        feesSchedule: cell(r, map.feesSchedule) || match?.feesSchedule || "",
        feeRules: match?.feeRules || { ...DEFAULT_FEE_RULES },
        contacts: match?.contacts || [],
        generalNotes: cell(r, map.generalNotes) || match?.generalNotes || "",
      };

      if (match) {
        out.updateCount++;
        out.accountsToUpsert.push({ existingId: match.id, data });
      } else {
        out.createCount++;
        out.accountsToUpsert.push({ data });
      }
    }
    return out;
  }

  if (target === "importers") {
    const map = mapHeaders(headers, IMPORTER_HEADER_ALIASES);
    const matchedFields = Object.entries(map)
      .filter(([, i]) => i >= 0)
      .map(([f]) => f);
    if (map.consigneeName < 0) {
      return {
        ...empty,
        headers,
        matchedFields,
        error: "Could not find a Consignee / Importer Name column.",
      };
    }

    const existingByName = new Map(existing.importers.map((i) => [i.consigneeName.toLowerCase(), i]));
    const accountsByName = new Map(existing.accounts.map((a) => [a.accountName.toLowerCase(), a]));
    const seenInFile = new Set<string>();
    const out: ImportPreview = { ...empty, headers, matchedFields };

    for (const r of body) {
      const name = cell(r, map.consigneeName);
      if (!name) {
        out.skipCount++;
        continue;
      }
      const key = name.toLowerCase();
      if (seenInFile.has(key)) {
        out.duplicateCount++;
        continue;
      }
      seenInFile.add(key);

      const match = existingByName.get(key);
      if (match && duplicateStrategy === "skip") {
        out.duplicateCount++;
        continue;
      }

      const acctName = cell(r, map.accountName);
      const acct = acctName ? accountsByName.get(acctName.toLowerCase()) : undefined;
      if (acctName && !acct) {
        out.warnings.push(`Account not found: "${acctName}" (consignee "${name}" left unlinked)`);
      }

      const rawEin = cell(r, map.importerNo);
      const einCheck = validateImporterNo(rawEin);
      if (rawEin && !einCheck.valid) {
        out.warnings.push(`Invalid EIN/IOR "${rawEin}" for "${name}" — verify format.`);
      }

      const accountIds = acct
        ? Array.from(new Set([acct.id, ...(match?.accountIds || [])]))
        : match?.accountIds || [];

      const rawChannel = cell(r, map.poaChannel);
      const poaChannel = rawChannel
        ? /DIRECT/i.test(rawChannel)
          ? "DIRECT"
          : "THROUGH_FF"
        : match?.poaChannel || "THROUGH_FF";

      const rawPoaStatus = cell(r, map.poaStatus);
      const parsedStatus = parsePoaStatus(rawPoaStatus);
      if (rawPoaStatus && !parsedStatus) {
        out.warnings.push(`Unrecognized POA status "${rawPoaStatus}" for "${name}" — kept existing/ACTIVE.`);
      }

      const rawBond = cell(r, map.bondType).toUpperCase();
      const bondType = rawBond
        ? /SINGLE|STB/.test(rawBond)
          ? "SINGLE"
          : /NONE|NO\b/.test(rawBond)
            ? "NONE"
            : "CONTINUOUS"
        : match?.bondType || "CONTINUOUS";

      const flagsRaw = cell(r, map.importantFlags);
      const importantFlags = flagsRaw
        ? flagsRaw
            .split(/[;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : match?.importantFlags || [];

      const docsRaw = cell(r, map.standingDocRequirements);
      const standingDocRequirements = docsRaw
        ? docsRaw
            .split(/[;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : match?.standingDocRequirements || [];

      const data: Omit<Importer, "id" | "createdAt" | "updatedAt"> = {
        consigneeName: name,
        poaChannel,
        accountIds,
        importerNo: rawEin ? einCheck.normalized : match?.importerNo || "",
        poaStatus: parsedStatus || match?.poaStatus || "ACTIVE",
        poaRefNo: cell(r, map.poaRefNo) || match?.poaRefNo || "",
        poaSignedDate: cell(r, map.poaSignedDate) || match?.poaSignedDate || "",
        poaExpiry: cell(r, map.poaExpiry) || match?.poaExpiry || "",
        poaSigner: match?.poaSigner || "",
        bondType,
        bondNo: cell(r, map.bondNo) || match?.bondNo || "",
        bondSuretyCode: match?.bondSuretyCode || "",
        bondExpiry: cell(r, map.bondExpiry) || match?.bondExpiry || "",
        defaultPort: cell(r, map.defaultPort) || match?.defaultPort || "",
        contacts: match?.contacts || [],
        standingDocRequirements,
        importantFlags,
        importerNotes: cell(r, map.importerNotes) || match?.importerNotes || "",
      };

      if (match) {
        out.updateCount++;
        out.importersToUpsert.push({ existingId: match.id, accountNameHint: acctName, data });
      } else {
        out.createCount++;
        out.importersToUpsert.push({ accountNameHint: acctName, data });
      }
    }
    return out;
  }

  // target === "hts"
  const map = mapHeaders(headers, HTS_HEADER_ALIASES);
  const mappedIndices = new Set(Object.values(map).filter((i) => i >= 0));
  const normHeads = headers.map(normalizeHeader);
  // Match only genuine HTS code columns (never HTS Notes / HTS Status / Secondary HTS)
  const htsCols = normHeads
    .map((h, i) =>
      !mappedIndices.has(i) &&
      (/^(?:hts(?:code|no|num|number|\d+)?|hscode|tariffno|tariffcode)$/.test(h))
        ? i
        : -1,
    )
    .filter((i) => i >= 0);

  const matchedFields = [
    ...(htsCols.length ? [`hts(${htsCols.length})`] : []),
    ...Object.entries(map)
      .filter(([, i]) => i >= 0)
      .map(([f]) => f),
  ];

  if (!htsCols.length) {
    return {
      ...empty,
      headers,
      matchedFields,
      error: "Could not find an HTS / Tariff Code column.",
    };
  }

  const importersByName = new Map(existing.importers.map((i) => [i.consigneeName.toLowerCase(), i]));
  const importersById = new Map(existing.importers.map((i) => [i.id, i]));
  const existingByKey = new Map<string, HtsRecord>();
  for (const h of existing.hts) {
    const ownerKey = h.importerId
      ? (importersById.get(h.importerId)?.consigneeName.toLowerCase() || h.importerId)
      : "";
    const k = `${ownerKey}|${h.htsNorm}|${(h.sku || h.itemDesc).toLowerCase()}`;
    existingByKey.set(k, h);
  }
  const seenKeys = new Set<string>();
  const newConsignees = new Set<string>();
  const out: ImportPreview = { ...empty, headers, matchedFields };

  for (const r of body) {
    const codes = htsCols.map((i) => cell(r, i)).filter((c) => c && normalizeHts(c).length >= 4);
    if (!codes.length) {
      out.skipCount++;
      continue;
    }

    const richest = codes.reduce(
      (best, cur) => (normalizeHts(cur).length > normalizeHts(best).length ? cur : best),
      codes[0],
    );
    const chosenCodes = multiHtsColumns ? codes : [richest];
    if (codes.length > 1 && !multiHtsColumns) {
      out.warnings.push(`Row had ${codes.length} HTS columns; kept richest (${richest}).`);
    }

    const cname = cell(r, map.consigneeName);
    const matchedImp = cname ? importersByName.get(cname.toLowerCase()) : undefined;
    if (cname && !matchedImp && !newConsignees.has(cname.toLowerCase())) {
      newConsignees.add(cname.toLowerCase());
      out.warnings.push(`Will auto-create consignee: "${cname}"`);
    }

    const rawFlags = cell(r, map.flags);
    const flags = parseTariffFlags(rawFlags);
    let notes = cell(r, map.itemNotes);
    if (rawFlags && !flags.length) {
      notes += (notes ? " | " : "") + `[LIST: ${rawFlags}]`;
    }

    const rawUnit1 = cell(r, map.unit1);
    let unit1 = rawUnit1;
    let unit2 = cell(r, map.unit2);
    if (rawUnit1 && !unit2 && /[\/,]/.test(rawUnit1)) {
      const parts = rawUnit1
        .split(/[\/,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      unit1 = parts[0] || "";
      unit2 = parts[1] || "";
    }

    const sku = cell(r, map.sku);
    const itemDesc = cell(r, map.itemDesc);
    const ownerKey = matchedImp ? matchedImp.consigneeName.toLowerCase() : cname.toLowerCase();

    for (const rawCode of chosenCodes) {
      const htsNorm = normalizeHts(rawCode);
      const dedupeKey = `${ownerKey}|${htsNorm}|${(sku || itemDesc).toLowerCase()}`;

      if (seenKeys.has(dedupeKey)) {
        out.duplicateCount++;
        continue;
      }
      seenKeys.add(dedupeKey);

      const match = existingByKey.get(dedupeKey);
      if (match && duplicateStrategy === "skip") {
        out.duplicateCount++;
        continue;
      }

      const data: Omit<HtsRecord, "id" | "createdAt" | "updatedAt"> = {
        importerId: matchedImp ? matchedImp.id : match?.importerId ?? null,
        sku: sku || match?.sku || "",
        netchbRefNo: cell(r, map.netchbRefNo) || match?.netchbRefNo || "",
        htsCode: formatHts(rawCode),
        htsNorm,
        secondaryHts: cell(r, map.secondaryHts) || match?.secondaryHts || "",
        itemDesc: itemDesc || match?.itemDesc || "",
        countryOfOrigin:
          cell(r, map.countryOfOrigin).toUpperCase().slice(0, 2) || match?.countryOfOrigin || "",
        manufacturerId: cell(r, map.manufacturerId).toUpperCase() || match?.manufacturerId || "",
        specialProgram: cell(r, map.specialProgram).toUpperCase() || match?.specialProgram || "",
        dutyRate: cell(r, map.dutyRate) || match?.dutyRate || "",
        flags: flags.length ? flags : match?.flags || [],
        adcvdCaseNo: cell(r, map.adcvdCaseNo) || match?.adcvdCaseNo || "",
        unit1: unit1.toUpperCase() || match?.unit1 || "",
        unit2: unit2.toUpperCase() || match?.unit2 || "",
        rulingRef: cell(r, map.rulingRef) || match?.rulingRef || "",
        verifiedBy: match?.verifiedBy || "",
        verifiedAt: match?.verifiedAt || "",
        itemNotes: notes || match?.itemNotes || "",
      };

      if (match) {
        out.updateCount++;
        out.htsToUpsert.push({ existingId: match.id, consigneeNameHint: cname, data });
      } else {
        out.createCount++;
        out.htsToUpsert.push({ consigneeNameHint: cname, data });
      }
    }
  }

  return out;
}

/**
 * Parse a pasted Commercial Invoice table (from Excel or CSV) and automatically
 * match lines against a consignee's HTS Precedent database by SKU or description similarity.
 */
export function parseInvoiceAndMatchPrecedent(
  rawText: string,
  precedent: HtsRecord[],
  startingLineNo = 1,
): { lines: EntryLine[]; matchedCount: number; error?: string } {
  if (!rawText.trim()) return { lines: [], matchedCount: 0, error: "Paste invoice rows first." };
  const { rows } = parseAutoDelimited(rawText);
  if (rows.length < 2) {
    return { lines: [], matchedCount: 0, error: "Include a header row and at least one invoice line." };
  }

  const INVOICE_ALIASES: Record<string, string[]> = {
    invoiceNo: ["invoiceno", "invoice", "inv", "invno"],
    sku: ["sku", "partno", "partnumber", "item", "itemno", "model", "code"],
    description: ["description", "desc", "commodity", "goods", "itemdesc", "product"],
    htsCode: ["hts", "htscode", "tariff", "tariffno", "hscode"],
    value: ["value", "amount", "total", "totalvalue", "enteredvalue", "extprice", "usd"],
    coo: ["coo", "origin", "country", "countryoforigin"],
    qty1: ["qty", "qty1", "quantity", "quantity1", "pcs", "units"],
    uom1: ["uom", "uom1", "unit", "unit1"],
    weight: ["weight", "grossweight", "gw", "kg", "kgs", "netweight"],
    mid: ["mid", "manufacturerid"],
  };

  const map = mapHeaders(rows[0], INVOICE_ALIASES);
  const cell = (r: string[], i: number) => (i >= 0 && r[i] != null ? r[i].trim() : "");
  const parseNum = (s: string) => {
    const n = Number(s.replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : 0;
  };

  const tokenize = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length >= 3),
    );

  const lines: EntryLine[] = [];
  let matchedCount = 0;

  rows.slice(1).forEach((r, idx) => {
    const desc = cell(r, map.description);
    const sku = cell(r, map.sku);
    const rawHts = cell(r, map.htsCode);
    if (!desc && !sku && !rawHts) return;

    let best: HtsRecord | undefined;
    if (sku) {
      best = precedent.find((h) => h.sku && h.sku.toLowerCase() === sku.toLowerCase());
    }
    if (!best && rawHts) {
      const norm = normalizeHts(rawHts);
      best = precedent.find((h) => h.htsNorm === norm);
    }
    if (!best && desc) {
      const descTokens = tokenize(desc);
      let topScore = 0;
      for (const h of precedent) {
        const hTokens = tokenize(h.itemDesc);
        let overlap = 0;
        for (const t of descTokens) {
          if (hTokens.has(t)) overlap++;
        }
        const score = descTokens.size > 0 ? overlap / Math.max(descTokens.size, hTokens.size || 1) : 0;
        if (score >= 0.35 && score > topScore) {
          topScore = score;
          best = h;
        }
      }
    }

    if (best) matchedCount++;
    const coo = (cell(r, map.coo) || best?.countryOfOrigin || "").toUpperCase().slice(0, 2);
    const lineFlags = best ? [...best.flags] : [];

    lines.push({
      id: crypto.randomUUID(),
      lineNo: startingLineNo + lines.length,
      invoiceNo: cell(r, map.invoiceNo) || `INV-${idx + 1}`,
      sku: sku || best?.sku || "",
      htsCode: rawHts ? formatHts(rawHts) : best?.htsCode || "",
      secondaryHts: best?.secondaryHts || "",
      description: desc || best?.itemDesc || "",
      enteredValue: parseNum(cell(r, map.value)),
      countryOfOrigin: coo,
      manufacturerId: (cell(r, map.mid) || best?.manufacturerId || "").toUpperCase(),
      quantity1: parseNum(cell(r, map.qty1)),
      uom1: (cell(r, map.uom1) || best?.unit1 || "").toUpperCase(),
      quantity2: 0,
      uom2: best?.unit2 || "",
      grossWeightKg: parseNum(cell(r, map.weight)),
      specialProgram: best?.specialProgram || "",
      dutyRate: best?.dutyRate || "",
      additionalDutyPct: inferDefaultAdditionalDutyPct(lineFlags, coo),
      adcvdCaseNo: best?.adcvdCaseNo || "",
      flags: lineFlags,
      matchedHtsId: best?.id || null,
      notes: best?.itemNotes || "",
    });
  });

  return { lines, matchedCount };
}

/** RFC-4180 CSV escape with Excel formula-injection neutralization */
function csvEscape(v: unknown): string {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^-\d+(?:\.\d+)?$/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvEscape).join(","), ...rows.map((r) => r.map(csvEscape).join(","))].join(
    "\r\n",
  );
}

/** Export entry lines in Descartes NetCHB ABI-aligned CSV layout */
export function exportNetChbCsv(worksheet: EntryWorksheet, importer?: Importer): string {
  const headers = [
    "Broker-Reference-No",
    "Entry-Type",
    "Entry-Date",
    "Port-of-Entry",
    "Transport-Mode",
    "Importer-No",
    "Bond-Type",
    "Bond-No",
    "Line-No",
    "Invoice-No",
    "SKU",
    "Tariff-No",
    "Secondary-Tariff-No",
    "Tariff-Description",
    "Value",
    "Country-Origin",
    "Manufacturer-ID",
    "Quantity1",
    "UOM1",
    "Quantity2",
    "UOM2",
    "Gross-Weight",
    "Special-Program",
    "Duty-Rate",
    "Additional-Duty-Pct",
    "ADCVD-Case-No",
    "Flags",
  ];
  const rows = worksheet.lines.map((l) => [
    worksheet.netchbRefNo,
    worksheet.entryType,
    worksheet.entryDate,
    worksheet.portOfEntry,
    worksheet.transportMode,
    importer?.importerNo || "",
    importer?.bondType || "",
    importer?.bondNo || "",
    l.lineNo,
    l.invoiceNo,
    l.sku,
    l.htsCode,
    l.secondaryHts,
    l.description,
    l.enteredValue.toFixed(2),
    l.countryOfOrigin,
    l.manufacturerId,
    l.quantity1 || "",
    l.uom1,
    l.quantity2 || "",
    l.uom2,
    l.grossWeightKg || "",
    l.specialProgram,
    l.dutyRate,
    l.additionalDutyPct || "",
    l.adcvdCaseNo || "",
    l.flags.join("; "),
  ]);
  return toCsv(headers, rows);
}

const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);

/**
 * Normalizes either a v2 UUID BackupPayload OR a legacy v1 integer-ID BackupPayload
 * defensively (never crashes on missing fields) while preserving 100% of foreign-key links + audit trail.
 */
export function normalizeBackupPayload(raw: BackupPayloadV2 | BackupPayloadV1): {
  accounts: Account[];
  importers: Importer[];
  hts: HtsRecord[];
  audit: AuditEntry[];
  sourceVersion: number;
} {
  const now = new Date().toISOString();
  if (raw && raw._meta?.version === 2) {
    const v2 = raw as BackupPayloadV2;
    return {
      sourceVersion: 2,
      accounts: (Array.isArray(v2.accounts) ? v2.accounts : []).map((a) => ({
        id: str(a.id) || crypto.randomUUID(),
        accountName: str(a.accountName, "Unnamed Account"),
        accountType: a.accountType === "DIRECT_CLIENT" ? "DIRECT_CLIENT" : "FF",
        accountRefNo: str(a.accountRefNo),
        folderInfo: str(a.folderInfo),
        importantFlags: Array.isArray(a.importantFlags) ? a.importantFlags.map(String) : [],
        billingEmail: str(a.billingEmail),
        achPms: Boolean(a.achPms),
        billingRules: str(a.billingRules),
        feesSchedule: str(a.feesSchedule),
        feeRules: { ...DEFAULT_FEE_RULES, ...(a.feeRules || {}) },
        contacts: Array.isArray(a.contacts) ? a.contacts : [],
        generalNotes: str(a.generalNotes),
        createdAt: str(a.createdAt, now),
        updatedAt: str(a.updatedAt, now),
      })),
      importers: (Array.isArray(v2.importers) ? v2.importers : []).map((i) => ({
        id: str(i.id) || crypto.randomUUID(),
        consigneeName: str(i.consigneeName, "Unnamed Consignee"),
        poaChannel: i.poaChannel === "DIRECT" ? "DIRECT" : "THROUGH_FF",
        accountIds: Array.isArray(i.accountIds) ? i.accountIds.map(String) : [],
        importerNo: str(i.importerNo),
        poaStatus: parsePoaStatus(str(i.poaStatus)) || "ACTIVE",
        poaRefNo: str(i.poaRefNo),
        poaSignedDate: str(i.poaSignedDate),
        poaExpiry: str(i.poaExpiry),
        poaSigner: str(i.poaSigner),
        bondType: i.bondType === "SINGLE" || i.bondType === "NONE" ? i.bondType : "CONTINUOUS",
        bondNo: str(i.bondNo),
        bondSuretyCode: str(i.bondSuretyCode),
        bondExpiry: str(i.bondExpiry),
        defaultPort: str(i.defaultPort),
        contacts: Array.isArray(i.contacts) ? i.contacts : [],
        standingDocRequirements: Array.isArray(i.standingDocRequirements)
          ? i.standingDocRequirements.map(String)
          : [],
        importantFlags: Array.isArray(i.importantFlags) ? i.importantFlags.map(String) : [],
        importerNotes: str(i.importerNotes),
        createdAt: str(i.createdAt, now),
        updatedAt: str(i.updatedAt, now),
      })),
      hts: (Array.isArray(v2.hts) ? v2.hts : []).map((h) => {
        const htsCode = str(h.htsCode);
        return {
          id: str(h.id) || crypto.randomUUID(),
          importerId: typeof h.importerId === "string" ? h.importerId : null,
          sku: str(h.sku),
          netchbRefNo: str(h.netchbRefNo),
          htsCode,
          htsNorm: str(h.htsNorm) || normalizeHts(htsCode),
          secondaryHts: str(h.secondaryHts),
          itemDesc: str(h.itemDesc),
          countryOfOrigin: str(h.countryOfOrigin),
          manufacturerId: str(h.manufacturerId),
          specialProgram: str(h.specialProgram),
          dutyRate: str(h.dutyRate),
          flags: Array.isArray(h.flags) ? h.flags.map(String) : [],
          adcvdCaseNo: str(h.adcvdCaseNo),
          unit1: str(h.unit1),
          unit2: str(h.unit2),
          rulingRef: str(h.rulingRef),
          verifiedBy: str(h.verifiedBy),
          verifiedAt: str(h.verifiedAt),
          itemNotes: str(h.itemNotes),
          createdAt: str(h.createdAt, now),
          updatedAt: str(h.updatedAt, now),
        };
      }),
      audit: Array.isArray(v2.audit)
        ? v2.audit.map((e) => ({
            id: str(e.id) || crypto.randomUUID(),
            timestamp: str(e.timestamp, now),
            actor: str(e.actor, "Restored Backup"),
            action: e.action || "UPDATE",
            entityType: e.entityType || "system",
            entityId: str(e.entityId),
            summary: str(e.summary),
          }))
        : [],
    };
  }

  const v1 = (raw || {}) as BackupPayloadV1;
  const acctIdMap = new Map<number, string>();
  const impIdMap = new Map<number, string>();

  const accounts: Account[] = (Array.isArray(v1.accounts) ? v1.accounts : []).map((a) => {
    const id = crypto.randomUUID();
    if (typeof a.id === "number") acctIdMap.set(a.id, id);
    return {
      id,
      accountName: str(a.account_name, "Unnamed Account"),
      accountType: a.account_type === "DIRECT_CLIENT" ? "DIRECT_CLIENT" : "FF",
      accountRefNo: str(a.account_ref_no),
      folderInfo: str(a.folder_info),
      importantFlags: Array.isArray(a.important_flags) ? a.important_flags.map(String) : [],
      billingEmail: "",
      achPms: false,
      billingRules: str(a.billing_rules),
      feesSchedule: str(a.fees_schedule),
      feeRules: { ...DEFAULT_FEE_RULES },
      contacts: [],
      generalNotes: str(a.general_notes),
      createdAt: str(a.created_at, now),
      updatedAt: str(a.updated_at, now),
    };
  });

  const importers: Importer[] = (Array.isArray(v1.importers) ? v1.importers : []).map((i) => {
    const id = crypto.randomUUID();
    if (typeof i.id === "number") impIdMap.set(i.id, id);
    const mappedAcctId = typeof i.account_id === "number" ? acctIdMap.get(i.account_id) : undefined;
    return {
      id,
      consigneeName: str(i.consignee_name, "Unnamed Consignee"),
      poaChannel: i.poa_channel === "DIRECT" ? "DIRECT" : "THROUGH_FF",
      accountIds: mappedAcctId ? [mappedAcctId] : [],
      importerNo: str(i.importer_no),
      poaStatus: "ACTIVE",
      poaRefNo: str(i.poa_ref_no),
      poaSignedDate: "",
      poaExpiry: str(i.poa_expiry),
      poaSigner: "",
      bondType: "CONTINUOUS",
      bondNo: "",
      bondSuretyCode: "",
      bondExpiry: "",
      defaultPort: "",
      contacts: [],
      standingDocRequirements: [],
      importantFlags: Array.isArray(i.important_flags) ? i.important_flags.map(String) : [],
      importerNotes: str(i.importer_notes),
      createdAt: str(i.created_at, now),
      updatedAt: str(i.updated_at, now),
    };
  });

  const hts: HtsRecord[] = (Array.isArray(v1.hts) ? v1.hts : []).map((h) => {
    const mappedImpId = typeof h.importer_id === "number" ? impIdMap.get(h.importer_id) || null : null;
    const htsCode = str(h.hts_code);
    return {
      id: crypto.randomUUID(),
      importerId: mappedImpId,
      sku: "",
      netchbRefNo: str(h.netchb_ref_no),
      htsCode,
      htsNorm: str(h.hts_norm) || normalizeHts(htsCode),
      secondaryHts: "",
      itemDesc: str(h.item_desc),
      countryOfOrigin: "",
      manufacturerId: "",
      specialProgram: "",
      dutyRate: "",
      flags: Array.isArray(h.flags) ? h.flags.map(String) : [],
      adcvdCaseNo: "",
      unit1: str(h.unit_1),
      unit2: str(h.unit_2),
      rulingRef: "",
      verifiedBy: "",
      verifiedAt: "",
      itemNotes: str(h.item_notes),
      createdAt: str(h.created_at, now),
      updatedAt: str(h.updated_at, now),
    };
  });

  return { sourceVersion: 1, accounts, importers, hts, audit: [] };
}
