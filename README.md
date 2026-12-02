# Brokerage Desk v2 — NetCHB Customs Brokerage Helper

Local-first customs brokerage workstation built for **Descartes NetCHB** entry writers. Runs immediately in the browser for a single broker with zero backend setup, while separating storage behind a clean repository interface (`src/storage/repository.ts`) so it can scale cleanly to a multi-user API/PostgreSQL/Supabase backend later.

## Quick Start

```bash
npm install
npm run dev      # Start local dev server (http://localhost:5173)
npm test         # Run domain & IndexedDB unit tests (Vitest)
npm run build    # Type-check and build static production bundle to dist/
```

## Key Capabilities

- **Consignee Desk Lookup & Command Palette (`Ctrl+K`)**: Instant fuzzy search across consignees, EINs, forwarders, SKUs, 10-digit HTS codes, and NetCHB refs. Surfaces combined Account + Consignee alerts, POA/Bond expiry status, multi-forwarder links, both Consignee & Account notes, and full HTS precedent.
- **NetCHB Entry Builder**:
  - Paste Commercial Invoices (Excel TSV or CSV) with automatic SKU/description matching against consignee HTS precedent.
  - Real-time NetCHB/ABI pre-checks (10-digit HTS format, generic description warnings, missing COO/MID/UOM, Ch. 99 Sec 301 & AD/CVD reminders).
  - Live **CBP Duty (ad valorem, specific ¢/kg / $/unit, and compound), Additional Ch. 99 Duty, Effective-Dated MPF (FY2025–FY2027) & Ocean HMF** estimator + **Structured Brokerage Fee Calculator**.
  - Auto-generated checkable **Pre-Entry Compliance & Billing Checklist**.
  - One-click **NetCHB ABI-aligned CSV export** and clipboard Desk Summary.
- **Broker Tools & Rate Update Process**:
  - Live **USITC HTSUS Lookup** (`hts.usitc.gov/reststop`) + **One-Click Saved Precedent Drift Audit** to flag retired 10-digit codes or changed duty rates/UOMs.
  - **Effective-Dated CBP MPF/HMF Schedule** (`src/domain/cbpFees.json` with FY2025–FY2027 Federal Register citations, Oct 1 staleness alerts, and local UI override) + monthly GitHub Action watcher (`.github/workflows/rate-watcher.yml` / `npm run check:rates`).
  - Official **CBP Manufacturer ID (MID) Generator** (19 CFR Part 102 rules).
  - **Compliance & Data Hygiene Queue** (expired/expiring POAs & Bonds, unlinked consignees, incomplete HTS/COO rows).
  - **19 CFR Part 163 Audit Log** tracking all creates, edits, deletes, imports, and restores.
- **Smart Import / Export & Legacy Migration**:
  - Multi-line-safe RFC-4180 CSV & Excel TSV parser with non-colliding header matching and **Dry-Run Preview** (Upsert vs Skip).
  - Immutable **UUID primary keys** across all stores, safe relational delete prompts, automatic first-boot migration from legacy `brokerage_desk` v1 IndexedDB, and v1/v2 JSON backup/restore without breaking foreign keys.

## Scaling to Multi-User / Cloud

All persistence goes through `BrokerageRepository` in `src/storage/repository.ts`. To move from single-user IndexedDB (`src/storage/indexedDbRepository.ts`) to a shared team database:
1. Implement `BrokerageRepository` against your REST/Supabase/PostgreSQL backend.
2. Swap `defaultRepository` in `src/App.tsx` and pass the authenticated user name as `actor` to each repository call.
