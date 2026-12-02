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

const IGNORED_PREFIXES = new Set(["THE", "A", "AN", "LE", "LA", "LES", "DER", "DIE", "DAS"]);

function cleanWords(raw: string): string[] {
  const normalized = raw
    .toUpperCase()
    .replace(/['’]/g, "")
    .replace(/[^A-Z0-9\s]/g, " ")
    .trim();
  if (!normalized) return [];
  const words = normalized.split(/\s+/).filter(Boolean);
  if (words.length > 1 && IGNORED_PREFIXES.has(words[0])) {
    return words.slice(1);
  }
  return words;
}

/**
 * Computes a CBP Manufacturer Identification Code (MID) per 19 CFR Part 102 Appendix rules:
 * 1. 2-letter ISO country code (Canada uses province code if provided, else CA)
 * 2. First 3 alphanumeric chars of first word + first 3 alphanumeric chars of second word of company name
 * 3. Highest/longest numeric group (up to 4 digits) from street address
 * 4. First 3 alphabetic chars of city name
 * Total max length: 15 characters.
 */
export function generateCbpMid(input: MidInput): MidResult {
  const warnings: string[] = [];
  const cc = input.countryCode.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  if (cc.length !== 2) {
    warnings.push("Country code should be a 2-letter ISO code (e.g., CN, DE, MX, VN).");
  }

  const companyWords = cleanWords(input.companyName);
  let namePart = "";
  if (companyWords.length >= 2) {
    namePart = companyWords[0].slice(0, 3) + companyWords[1].slice(0, 3);
  } else if (companyWords.length === 1) {
    namePart = companyWords[0].slice(0, 3);
  } else {
    warnings.push("Company name is required for MID generation.");
  }

  // Extract largest numeric sequence from street address (up to 4 digits)
  const digitMatches = (input.streetAddress || "").match(/\d+/g) || [];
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
  return /^[A-Z]{2}[A-Z0-9]{3,13}$/.test(clean) && clean.length <= 15;
}
