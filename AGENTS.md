# AGENTS.md — Brokerage Desk v2 (NetCHB Customs Helper)

This repository is a local-first **US customs brokerage desk workstation** built specifically for **Descartes NetCHB** workflows. It runs in the browser for a single broker today (IndexedDB) and is architected behind a swappable storage interface so it can scale to a multi-user backend without rewriting UI or domain logic.

## Stack & Commands

- **Runtime**: React 19 + TypeScript 5 + Vite 6 (`base: "./"` for GitHub Pages compatibility)
- **Tests**: Vitest + `fake-indexeddb`
- **Icons**: `lucide-react`

```bash
npm install           # Install dependencies
npm run dev           # Local dev server (http://localhost:5173)
npm run typecheck     # Strict TypeScript check (tsc --noEmit)
npm test              # Run unit & IndexedDB tests (vitest run)
npm run build         # Type-check + production bundle to dist/
npm run check:rates   # Check Federal Register & USITC APIs for MPF/HTS updates
```

Always run `npm run typecheck`, `npm test`, and `npm run build` before committing or proposing changes.

## Architecture

```text
src/
├── domain/                  # Pure TypeScript business logic (zero React/DOM deps)
│   ├── types.ts             # Canonical v2 UUID models + legacy v1 backup types
│   ├── tariffs.ts           # Flag definitions, HTS formatting, EIN/description validation,
│   │                        # CBP duty/MPF/HMF estimator, brokerage fee math, checklist builder
│   ├── mid.ts               # 19 CFR Part 102 CBP Manufacturer ID (MID) generator
│   ├── parsers.ts           # RFC-4180 CSV & multi-line Excel TSV parser, non-colliding
│   │                        # header mapping, dry-run import preview, commercial invoice
│   │                        # precedent matcher, NetCHB CSV export, v1->v2 backup normalizer
│   ├── usitc.ts             # Official USITC HTSUS REST API client (hts.usitc.gov/reststop)
│   ├── tariffs.test.ts      # Unit tests for MID, duty/MPF/HMF, fees, validators
│   └── parsers.test.ts      # Unit tests for TSV/CSV, header mapping, invoice match, v1 restore
├── storage/                 # Persistence boundary (Local IndexedDB + Shared Supabase Realtime)
│   ├── repository.ts        # BrokerageRepository interface + DeleteUndoToken
│   ├── indexedDbRepository.ts # Local IndexedDB v2 adapter + auto v1 migration + Undo + audit log
│   ├── supabaseClient.ts    # Supabase client, workspace membership, email invites & role helpers
│   ├── supabaseRepository.ts  # Shared Postgres + Realtime BrokerageRepository adapter
│   ├── indexedDbRepository.test.ts # Repository CRUD, Undo delete, relational cleanup, v1 restore tests
│   └── seed.ts              # Demo dataset (2 accounts, 3 POA importers, 4 HTS lines)
supabase/
├── schema.sql               # Postgres tables, RLS policies (owner/editor/contributor/viewer), Realtime
└── functions/usitc-proxy/   # Edge Function CORS proxy for live USITC HTSUS lookups in production
├── components/              # Focused React UI views
│   ├── LookupView.tsx       # Searchable consignee dossier, combined alerts, precedent table
│   ├── EntryBuilderView.tsx # NetCHB Entry Worksheet, invoice paste matcher, live duty/fees, CSV export
│   ├── ToolsView.tsx        # Live USITC HTS lookup, MID generator, hygiene queue, audit log
│   ├── DataHubView.tsx      # Smart import with dry-run preview, v1/v2 JSON backup/restore
│   ├── TablesViews.tsx      # Paginated Accounts, POA Importers, and HTS Reference tables + CSV export
│   ├── RecordModal.tsx      # Create/edit modals (structured FeeRules, multi-FF links, FlagPicker)
│   ├── CommandPalette.tsx   # Ctrl+K omnibox jump across accounts, consignees, SKUs, HTS
│   └── FlagPills.tsx        # Tariff/PGA badges and grouped multi-select picker
├── styles/app.css           # Design tokens (dark/light themes) and responsive layout styles
├── App.tsx                  # App shell, tabs, debounced search, safe delete dialog
└── main.tsx                 # Entry point
```

## Non-Negotiable Invariants

1. **UUID Primary Keys & Relational Integrity**: All entities use `crypto.randomUUID()`. Never revert to auto-increment integer IDs. Deleting an Account must clean up or reassign `Importer.accountIds`; deleting an Importer must unlink or cascade-delete `HtsRecord.importerId`.
2. **Legacy v1 Compatibility**: Keep `normalizeBackupPayload()` in `src/domain/parsers.ts` and the one-time v1 IndexedDB migration in `src/storage/indexedDbRepository.ts` working so existing `brokerage-desk` v1 exports restore with all foreign keys intact.
3. **Preserve `createdAt` & Audit Trail**: Updates must preserve original `createdAt` timestamps and append an `AuditEntry` (19 CFR Part 163 Reasonable Care trail).
4. **Keep Domain Pure & Tested**: Put customs calculations, parsers, and validators in `src/domain/` with Vitest coverage—do not bury business math inside React components.
5. **Storage Abstraction**: UI components must talk only to `BrokerageRepository` (`src/storage/repository.ts`), never directly to `indexedDB`. To scale to multi-user cloud storage (Supabase/Postgres/FastAPI), implement a new `BrokerageRepository` adapter and swap `defaultRepository` in `src/App.tsx`.
6. **Never Commit Real Client Data**: Do not commit real EINs, POAs, bonds, or commercial invoices to git. Keep test/demo data synthetic.

## Customizing for Specific NetCHB Profiles

- **NetCHB CSV Columns**: Edit `exportNetChbCsv()` in `src/domain/parsers.ts` to match a firm's exact Descartes NetCHB import profile order/header names.
- **MPF / HMF Annual Updates**: Append new CBP fiscal-year caps (effective Oct 1) to `src/domain/cbpFees.json` — or let brokers apply an immediate local override in **Broker Tools → CBP MPF & HMF Schedule**. Run `npm run check:rates` (or rely on `.github/workflows/rate-watcher.yml` on the 1st of each month) to detect new Federal Register COBRA fee notices and USITC HTSUS releases.
- **Tariff & PGA Flags**: Extend `FLAG_DEFINITIONS` in `src/domain/tariffs.ts` and `parseTariffFlags()` in `src/domain/parsers.ts`.

## High-Level "Grill Me" Protocol (Before Branching or Major Upgrades)

When someone asks to extend, branch, or customize this app with an open-ended goal, **interview them one question at a time** (offering a recommended default) before writing code, covering only the unresolved dimensions below:

1. **Users & Persistence**: Is this still a single-broker local tool (IndexedDB), or do you now need multi-user sync, login, and role-based permissions via a new `BrokerageRepository` backend (e.g., Supabase, Postgres, or FastAPI)?
2. **Exact NetCHB Handoff Format**: Does your firm use the default ABI-aligned CSV columns in `exportNetChbCsv()`, a custom NetCHB CSV import profile (exact column order/headers), or NetCHB XML/EDI?
3. **Document Intake**: Are entry lines coming from Excel/CSV paste, or do you need PDF/OCR parsing for commercial invoices, packing lists, mill test certificates, or CBP Form 7501s?
4. **Tariff & Compliance Scope**: Do you want human-verified precedent + flags, or automated Chapter 99 tariff stacking (Sec 301, Sec 232 steel/aluminum/derivatives, IEEPA/reciprocal, AD/CVD case rates) and scheduled USITC revision drift checks?
5. **PGA & Bond Workflow**: Which specific PGA message sets (FDA, APHIS/Lacey Act, EPA/TSCA, NHTSA, FCC, CPSC) or bond/POA renewal workflows cause the most desk friction today?
6. **Billing & Accounting Integration**: Is the built-in entry fee estimator sufficient, or do you need invoice export into QuickBooks, Xero, or a brokerage billing system?
7. **Deployment & Data Boundary**: Where will this run (local dev, private internal host, or GitHub Pages), and what constraints apply to handling real EINs, POAs, and commercial invoices?

