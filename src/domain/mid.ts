export interface MidInput {
  countryCode: string;
  companyName: string;
  streetAddress: string;
  city: string;
}

export interface MidResult {
  mid: string;
  warnings: string[];
}

/** 19 CFR Part 102 Appendix: Canadian province codes required instead of "CA" */
export const CANADA_PROVINCE_CODES: Record<string, string> = {
  XA: "Alberta",
  XB: "New Brunswick",
  XC: "British Columbia",
  XM: "Manitoba",
  XN: "Nova Scotia",
  XO: "Ontario",
  XP: "Prince Edward Island",
  XQ: "Quebec",
  XS: "Saskatchewan",
  XT: "Northwest Territories",
  XV: "Nunavut",
  XW: "Newfoundland & Labrador",
  XY: "Yukon",
};

const STOP_WORDS = new Set(["THE", "A", "AN", "AND", "OF", "LE", "LA", "LES", "DER", "DIE", "DAS"]);

function cleanCompanyWords(raw: string): string[] {
  // 19 CFR Part 102 Appendix rules:
  // - Punctuation inside a word (hyphens, apostrophes, periods between initials like A.B.C.) is removed,
  //   joining characters into a single word ("Rawles-Aden Corp." -> ["RAWLESADEN", "CORP"]).
  // - English articles/conjunctions (a, an, and, of, the) are ignored anywhere in the name.
  const collapsed = raw
    .toUpperCase()
    .replace(/['’.\-]/g, "")
    .replace(/[^A-Z0-9\s]/g, " ")
    .trim();
  if (!collapsed) return [];
  const words = collapsed.split(/\s+/).filter(Boolean);
  const filtered = words.filter((w) => !STOP_WORDS.has(w));
  return filtered.length > 0 ? filtered : words;
}

/**
 * Computes a CBP Manufacturer Identification Code (MID) per 19 CFR Part 102 Appendix rules:
 * 1. 2-letter ISO country code (Canada MUST use province code XO/XQ/XC/XA/etc., never CA)
 * 2. First 3 alphanumeric chars of first two significant company words (hyphens/periods stripped)
 * 3. Highest numeric sequence (up to 4 digits) from street address (commas inside numbers stripped)
 * 4. First 3 alphabetic chars of city name
 * Total max length: 15 characters.
 */
export function generateCbpMid(input: MidInput): MidResult {
  const warnings: string[] = [];
  const cc = input.countryCode.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  if (cc.length !== 2) {
    warnings.push("Country code must be a 2-letter ISO code (e.g., CN, DE, MX, VN, or XO for Ontario).");
  } else if (cc === "CA") {
    warnings.push(
      'CBP rejects "CA" in MIDs — use the Canadian province code instead (e.g., XO=Ontario, XQ=Quebec, XC=BC, XA=Alberta).',
    );
  }

  const companyWords = cleanCompanyWords(input.companyName);
  let namePart = "";
  if (companyWords.length >= 2) {
    namePart = companyWords[0].slice(0, 3) + companyWords[1].slice(0, 3);
  } else if (companyWords.length === 1) {
    namePart = companyWords[0].slice(0, 3);
  } else {
    warnings.push("Manufacturer legal name is required for MID generation.");
  }

  // Strip commas inside formatted street numbers ("1,234 Main St" -> "1234 Main St")
  const addrNormalized = (input.streetAddress || "").replace(/(\d),(\d)/g, "$1$2");
  const digitMatches = addrNormalized.match(/\d+/g) || [];
  let numPart = "";
  if (digitMatches.length > 0) {
    const largest = digitMatches.reduce((best, cur) =>
      Number(cur) > Number(best) ? cur : best,
    );
    numPart = largest.slice(0, 4);
  }

  const cityClean = (input.city || "").toUpperCase().replace(/[^A-Z]/g, "");
  const cityPart = cityClean.slice(0, 3);
  if (cityPart.length < 3) {
    warnings.push("City should have at least 3 letters.");
  }

  const mid = `${cc}${namePart}${numPart}${cityPart}`.slice(0, 15);
  return { mid, warnings };
}

export function isValidMidFormat(mid: string): boolean {
  const clean = mid.trim().toUpperCase();
  if (!clean) return false;
  if (clean.startsWith("CA")) return false; // 19 CFR Part 102 rejects CA for Canada
  return /^[A-Z]{2}[A-Z0-9]{3,13}$/.test(clean) && clean.length <= 15;
}
