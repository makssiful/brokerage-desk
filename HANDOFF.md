# Brokerage Desk v2 — Project Handoff

**Repository:** `https://github.com/makssiful/brokerage-desk` *(private)*
**Upstream Origin:** `https://github.com/alx765k/brokerage-desk` *(legacy single-file v1 prototype)*
**Target Workflow:** Descartes **NetCHB** US Customs Brokerage Desk
**Stack:** React 19 · TypeScript 5 (strict) · Vite 6 · Vitest + `fake-indexeddb` · Lucide React · Optional Supabase (Postgres + Realtime + RLS + Edge Functions)

---

## 1. Quick Start (Local Dev — Zero Backend Needed)

```bash
git clone https://github.com/makssiful/brokerage-desk.git
cd brokerage-desk
npm install
npm run dev           # Opens http://localhost:5173 (includes /api/usitc CORS proxy)
```

### Verification Commands (Run Before Committing)

```bash
npm run typecheck     # tsc --noEmit (strict mode)
npm test              # 21 Vitest unit & IndexedDB tests
npm run build         # Production bundle to dist/
npm run check:rates   # Live check against Federal Register (MPF) & USITC HTSUS release APIs
```

> **Note for AI Agents / Bots:** Read [`AGENTS.md`](./AGENTS.md) first. It documents all non-negotiable invariants and a **7-question "Grill Me" protocol** to run before branching or building major extensions.

---

## 2. What Is Built & Verified Today

### Core Customs Desk Features
- **Search-First Lookup (`Ctrl+K`)**: Balanced command palette searching across Accounts, Consignees (name/EIN/POA ref), and HTS Precedent (10-digit/undotted HTS, SKU, description, NetCHB ref).
- **Home / Consignee Dossier (`Lookup`)**:
  - **Needs Attention** panel directly on the home screen listing expired POAs, POAs expiring within 60 days, expired/expiring Continuous Bonds, and stale CBP fee schedules.
  - Single-screen consignee view combining Account + Consignee critical flags, all linked forwarders' billing rules & fee schedules, POA status/signed date/expiry, Continuous/Single Bond details, **Standing Document Requirements**, **Contacts**, Notes, and HTS Classification Precedent with **click-to-copy HTS codes**.
- **NetCHB Entry Builder (`NetCHB Entry`)**:
  - Paste Commercial Invoices (Excel TSV or CSV) with automatic SKU/description matching against consignee HTS precedent.
  - Inline editing for Entry Date, Entry Type (`01`, `03`, `11`, `23` TIB), Port of Entry, Mode (`OCEAN`/`AIR`/`TRUCK`/`RAIL`), Ch. 99 secondary HTS, COO, MID, SPI (e.g., USMCA `S`), Qty1/UOM1, Qty2/UOM2, Gross Weight, Duty Rate, Additional Ch. 99 %, AD/CVD Case #, and line-level Tariff/PGA flags.
  - **19 CFR 24.23 / 24.24 Duty, MPF & HMF Calculator**:
    - Evaluates ad valorem (`8.4%`), specific (`2.5¢/kg`, `$0.30/NO`, `2.5¢ each`), and compound (`2.5¢/kg + 4.2%`) duties with unit-mismatch warnings.
    - Enforces Sec 301 List 1–3 (`25%` CN only), List 4A (`7.5%` CN only), Sec 232 (`25%` baseline), Type `01`/`03` formal MPF caps, Type `11` informal MPF + `$3` HMF de minimis + `>$2,500` error, Type `23` TIB duty/MPF exemption, and FTA SPI MPF exemptions.
    - Effective-dated CBP FY2025–FY2027 MPF schedules (`FY2027`: `$34.58` min / `$670.86` max / `$2.77` automated informal, *91 FR 48398*).
  - **Structured Brokerage Fee Calculator** (base entry, included + extra HTS lines, ISF, PGA per agency, disbursement min/%, messenger) + auto-generated checkable **Pre-Entry Compliance Checklist**.
  - One-click **NetCHB ABI-aligned CSV export** (with Excel formula-injection neutralization) and **Copy Desk Summary**.
- **Broker Tools (`Broker Tools`)**:
  - Live **USITC HTSUS Lookup** + **Saved Precedent Drift Audit** (flags retired 10-digit codes or changed duty rates/UOMs with one-click **Apply USITC** update).
  - **19 CFR Part 102 CBP MID Generator** (enforces Canadian province codes `XO`/`XQ`/`XC` instead of `CA`, hyphenated words, consecutive initials, mid-name stop words, and comma-formatted street numbers).
  - **CBP MPF & HMF Schedule Manager** with local broker override + Oct 1 staleness alerts.
  - **Compliance & Data Hygiene Queue** with one-click Fix actions.
- **Safety, Activity & Data Hub**:
  - **Undo Delete** toast (10s window) restoring deleted accounts, consignees, or HTS rows along with all foreign-key links.
  - **Type `WIPE`** modal required to wipe the database.
  - Dedicated **Activity** tab (19 CFR Part 163 trail) with search, action filters, and CSV export.
  - **Smart Import** (multi-line-safe RFC-4180 CSV & Excel TSV) with dry-run preview showing **New / Updated / Duplicates / Blank skipped** counts (defaults to skipping rows already on file).
  - Immutable **UUID primary keys**, automatic one-time migration from legacy `brokerage_desk` v1 IndexedDB, and v1/v2 JSON backup & restore.

---

## 3. Enabling Shared Multi-User Mode (Supabase + Share Menu + RBAC)

By default, the app runs 100% locally in browser IndexedDB (`Local Broker`, full Owner access). Everything is already wired to switch on **live shared workspaces** and the **Share menu**:

1. **Create a Supabase project** at [supabase.com](https://supabase.com/).
2. **Run the database schema**: Paste and run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor. This creates:
   - Tables (`workspaces`, `workspace_members`, `workspace_invites`, `accounts`, `importers`, `hts_records`, `audit_log`, `workspace_meta`).
   - Postgres **Row-Level Security (RLS)** policies + `wipe_workspace()` RPC + `accept_pending_invites()` RPC.
   - **Supabase Realtime** publication for live edits across collaborators.
3. **Configure environment variables**: Copy [`.env.example`](./.env.example) → `.env.local` (ignored by git) and fill in:
   ```env
   VITE_SUPABASE_URL=https://<your-project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<your-publishable-anon-key>
   ```
4. **Deploy the production USITC CORS proxy (optional, recommended for hosted builds)**:
   ```bash
   supabase functions deploy usitc-proxy --no-verify-jwt
   ```
   Then set `VITE_USITC_PROXY_URL=https://<your-project-ref>.supabase.co/functions/v1/usitc-proxy`.
5. **Sign in & Share**: Click **Share** in the top bar → Sign in / Create account → Create a shared workspace → click **Upload Local Data** to move existing browser records into the shared workspace → invite teammates by email.

### Access Levels (Enforced in Postgres RLS + UI)
| Role | Add / Edit / Import / Delete / Undo | Wipe Database (`WIPE`) | CBP Fee Overrides | Invite & Manage Roles |
|---|---|---|---|---|
| **Owner** | Yes | Yes | Yes | All roles |
| **Editor** | Yes | Yes | Yes | Contributors & Viewers |
| **Contributor** | Yes | **No** | **No** | **No** |
| **Viewer** | **No** *(read-only)* | **No** | **No** | **No** |

---

## 4. Architecture Map

```text
src/
├── domain/                  # Pure TypeScript business logic (unit-tested, zero DOM/React deps)
│   ├── types.ts             # Canonical v2 UUID models (Account, Importer, HtsRecord, EntryWorksheet, Contact, AuditEntry)
│   ├── cbpFees.json         # Versioned FY2025–FY2027 CBP COBRA/MPF/HMF rates + Federal Register citations
│   ├── cbpFees.ts           # Local-date FY schedule resolver, custom override support, Oct 1 staleness check
│   ├── tariffs.ts           # Tariff/PGA flags, duty/MPF/HMF/TIB/SPI math, fee calculator, checklist & validators
│   ├── mid.ts               # 19 CFR Part 102 CBP MID generator & validator
│   ├── parsers.ts           # RFC-4180 CSV/TSV parser, dry-run import preview, invoice matcher, NetCHB CSV, v1->v2 restore
│   ├── usitc.ts             # USITC HTSUS lookup + saved precedent drift auditor
│   └── permissions.ts       # Owner / Editor / Contributor / Viewer RBAC matrix
├── storage/
│   ├── repository.ts        # BrokerageRepository interface + DeleteUndoToken
│   ├── indexedDbRepository.ts # Local browser IndexedDB v2 adapter + auto v1 migration + Undo + audit log
│   ├── supabaseClient.ts    # Supabase client, workspace membership, email invites & role management
│   ├── supabaseRepository.ts  # Shared Postgres + Realtime BrokerageRepository adapter
│   └── seed.ts              # Synthetic demo dataset (2 accounts, 3 POA importers, 4 HTS lines)
├── components/              # LookupView, EntryBuilderView, ToolsView, ActivityView, DataHubView,
│                            # TablesViews, RecordModal, CommandPalette, ShareModal, FlagPills
└── App.tsx                  # Dual-mode (Local/Cloud) app shell, live Realtime subscription, RBAC, Undo toast

supabase/
├── schema.sql               # Postgres tables, RLS policies, RPCs, Realtime publication
└── functions/usitc-proxy/   # Deno Edge Function CORS proxy for hts.usitc.gov/reststop

scripts/
└── check-cbp-usitc-updates.mjs # Checks Federal Register & USITC APIs against src/domain/cbpFees.json

.github/workflows/
├── deploy.yml               # Runs typecheck + test + build and deploys dist/ to GitHub Pages
└── rate-watcher.yml         # Monthly (1st @ 13:00 UTC) CBP/USITC update check -> opens rate-update Issue
```

---

## 5. Known Operational Notes & Immediate Follow-Ups

1. **GitHub Actions `deploy` Job (HTTP 404 While Private)**:
   - On every push to `main`, the `build` job passes (`typecheck`, all 21 Vitest tests, Vite build), while the `deploy` job returns `404` because GitHub Pages is not yet enabled on this private repo.
   - **To fix**: Either enable **Settings → Pages → Source: GitHub Actions** (requires GitHub Pro on private repos, or making the repo public), OR gate the `deploy` job in `.github/workflows/deploy.yml` to `workflow_dispatch` while private so pushes show green.
2. **Production USITC Lookup Proxy**:
   - Works automatically in `npm run dev` via Vite's `/api/usitc` proxy in `vite.config.ts`.
   - For static production hosting (e.g., GitHub Pages / Vercel / Netlify), deploy `supabase/functions/usitc-proxy` and set `VITE_USITC_PROXY_URL` as a build environment variable so browser CORS does not block `hts.usitc.gov`.
3. **Sharing This Private Repo**:
   - Add collaborators via **GitHub → Settings → Collaborators** on `makssiful/brokerage-desk`.
   - Never commit `.env.local` or real client EINs/POAs/commercial invoices (keep client data in IndexedDB or private Supabase workspaces).
4. **Customizing for Your Firm's NetCHB Template**:
   - Column order/headers: `exportNetChbCsv()` in `src/domain/parsers.ts`.
   - Annual CBP MPF caps (effective Oct 1): append to `src/domain/cbpFees.json` or use **Broker Tools → Override Caps**.
   - Extra tariff/PGA flags: extend `FLAG_DEFINITIONS` in `src/domain/tariffs.ts` and `parseTariffFlags()` in `src/domain/parsers.ts`.
