#!/usr/bin/env node
/**
 * Checks public government APIs for updates to:
 *   1. CBP COBRA / MPF annual user-fee adjustments (Federal Register API)
 *   2. USITC Harmonized Tariff Schedule (HTSUS) active release version
 *   3. 30-day advance lookahead before latest built-in CBP fiscal year end (Oct 1)
 */
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const configPath = resolve(process.cwd(), "src/domain/cbpFees.json");
const config = JSON.parse(readFileSync(configPath, "utf8"));
const latestSchedule = config.schedules[config.schedules.length - 1];

const findings = [];
let apiFailures = 0;

// 1. Check Federal Register for CBP COBRA/MPF notices newer than config.lastReviewed
try {
  const frUrl =
    "https://www.federalregister.gov/api/v1/documents.json" +
    "?conditions[agencies][]=u-s-customs-and-border-protection" +
    "&conditions[term]=COBRA+customs+user+fees+MPF" +
    "&order=newest&per_page=3";
  const res = await fetch(frUrl, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const docs = Array.isArray(data.results) ? data.results : [];
  const newest = docs[0];
  if (newest) {
    const isNewer = newest.publication_date && newest.publication_date > config.lastReviewed;
    if (isNewer) {
      findings.push(
        `- **New Federal Register Notice**: [${newest.title}](${newest.html_url}) (Published \`${newest.publication_date}\`, Citation: \`${newest.citation || "pending"}\`)`,
      );
    } else {
      console.log(`Federal Register OK — latest CBP fee notice (${newest.publication_date}) already reviewed.`);
    }
  }
} catch (err) {
  apiFailures++;
  console.warn(`Warning: Federal Register check failed (${err.message}).`);
}

// 2. Check USITC HTSUS active release version
try {
  const usitcRes = await fetch("https://hts.usitc.gov/reststop/releaseList", {
    headers: { Accept: "application/json" },
  });
  if (!usitcRes.ok) throw new Error(`HTTP ${usitcRes.status}`);
  const list = await usitcRes.json();
  const current =
    Array.isArray(list) &&
    (list.find((r) => String(r.status || "").toLowerCase() === "current") || list[0]);
  if (current?.name && current.name !== config.usitcRelease?.name) {
    findings.push(
      `- **New USITC HTSUS Release**: \`${current.name}\` (tracked: \`${config.usitcRelease?.name || "none"}\`) — ${current.description || current.title || "Verify saved HTS precedent using Broker Tools → Check Saved HTS vs USITC."}`,
    );
  } else if (current?.name) {
    console.log(`USITC Release OK — current release \`${current.name}\` matches config.`);
  }
} catch (err) {
  apiFailures++;
  console.warn(`Warning: USITC releaseList check failed (${err.message}).`);
}

// 3. True 30-day advance lookahead before latest built-in CBP fiscal year end (Oct 1)
const todayMs = Date.now();
const endMs = Date.parse(`${latestSchedule.effectiveTo}T23:59:59Z`);
const daysUntilEnd = Math.ceil((endMs - todayMs) / 86_400_000);
if (daysUntilEnd < 0) {
  findings.push(
    `- **Built-In CBP Fee Schedule Expired**: Latest built-in schedule is FY${latestSchedule.fiscalYear} (ended \`${latestSchedule.effectiveTo}\`). Update \`src/domain/cbpFees.json\` with FY${latestSchedule.fiscalYear + 1} MPF min/max caps.`,
  );
} else if (daysUntilEnd <= 30) {
  findings.push(
    `- **Upcoming CBP Fiscal Year Rollover (${daysUntilEnd} days left)**: FY${latestSchedule.fiscalYear} ends \`${latestSchedule.effectiveTo}\`. Prepare FY${latestSchedule.fiscalYear + 1} MPF min/max caps in \`src/domain/cbpFees.json\`.`,
  );
}

const hasUpdates = findings.length > 0;
const report = hasUpdates
  ? [
      "### CBP / USITC Tariff & Fee Updates Detected",
      "",
      ...findings,
      "",
      "**Next steps**: Update `src/domain/cbpFees.json`, run `npm test`, and run **Broker Tools → Check Saved HTS vs USITC** to audit your saved precedent.",
    ].join("\n")
  : "No CBP fee or USITC release updates detected.";

console.log("\n" + report);

if (process.env.GITHUB_OUTPUT) {
  const delimiter = "EOF_RATE_REPORT";
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `has_updates=${hasUpdates ? "true" : "false"}\napi_failures=${apiFailures}\nreport<<${delimiter}\n${report}\n${delimiter}\n`,
  );
}

// In CI, fail loudly only if ALL upstream government APIs failed (so broken endpoints aren't masked)
if (process.env.CI && apiFailures >= 2) {
  console.error("All upstream government API checks failed.");
  process.exit(1);
}
