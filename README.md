# RentFlow — Multi-Tenant Property Management SaaS (Step 6)

RentFlow is a multi-tenant B2B property management platform built for real estate agencies managing residential, retail, and commercial portfolios. Building on Step 1 (multi-tenancy, RBAC, buildings/floors/units, custom fields, audit log, event bus), Step 2 (tenants/owners/vendors, co-ownership, 4-step lease lifecycle, invoice schedules, documents, scheduler, notifications, isolated portals), Step 3 (billing, payments, MockPay signed webhooks, receipts, append-only double-entry ledger, late fees, cheque register), Step 4 (maintenance operations, pluggable triage, owner spend approvals & safety overrides, interactive Vendor Portal, cost accounting, preventive maintenance), and Step 5 (owner statements with `SHA-256` snapshots, owner payouts, security deposit settlements, accounting period locking, 10 financial integrity checks, 12 role-scoped reports, COA/GL/Journal & JSON backup exports), **Step 6** adds an **isolated, human-in-the-loop Gemini AI layer with deterministic rule/template fallbacks** and **full Arabic (`ar`) / RTL + Arabic-Indic numeral polish**.

---

## Step 6 AI Architecture & Isolation Rules

### 1. Non-Negotiable AI Safety Boundaries
- **AI Only Suggests & Drafts**: No module inside `/src/ai` can write to repositories, post ledger entries, mutate leases/invoices, approve owner spend, trigger payouts, or send external messages. Humans confirm every state transition in the UI.
- **Architectural Boundary Assertion**: `assertAiModuleBoundary()` runs at application startup (`src/main.tsx`) and inside the Golden Test Console (`/settings/ai`), verifying via Vite raw imports that `/src/ai/*` never imports `@google/genai`, `/src/repositories/*`, `storageEngine`, or mutating services.
- **Server-Side Key Isolation**: `GEMINI_API_KEY` stays strictly inside `/server.ts` behind `/api/ai/health` and `/api/ai/generate` (using the official `@google/genai` SDK). Browser code never holds or exposes an API key.
- **Deterministic Fallbacks Everywhere**: If `GEMINI_API_KEY` is unconfigured, the proxy fails, the organization kill-switch is active, monthly call budget reaches `100%`, or user consent is disabled, every AI capability transparently falls back to deterministic rules or EN/AR templates with `"AI offline, using rules"` status badges.

```mermaid
flowchart LR
  UI["UI Components & Portals<br/>(Human Review & Confirm)"] --> Services["Domain Services<br/>(triage, extraction, collection,<br/>assistant, narrative, insight)"]
  Services -->|"Read-only redacted context"| AI["/src/ai Pure Layer<br/>redactText • guardNumbers • schemas"]
  AI -->|"POST /api/ai/generate<br/>(JSON Schema / Tool Declarations)"| Proxy["/server.ts Express Proxy<br/>@google/genai SDK + GEMINI_API_KEY"]
  AI -->|"Offline / Kill-Switch /<br/>100% Budget / Guard Fail"| Fallback["Deterministic Rules &<br/>EN/AR Templates"]
  Services -->|"Human-confirmed writes only<br/>(DRAFT lease, QUEUED log, etc.)"| Repos["LocalStorage Repositories<br/>(Org-Scoped + Audit + EventBus)"]
```

---

## Step 6 AI Capabilities (6 Features)

| # | Feature | Route / Location | Human-in-the-Loop Guarantee & Fallback |
| :---: | :--- | :--- | :--- |
| **1** | **Smart Maintenance Triage** (`GeminiTriageProvider`) | `/portal/report-issue`, `/maintenance/:id` | Debounced live suggestion (`>= 20` chars or up to 3 compressed photos); outputs `category`, `urgency`, `suggestedTrade`, `reasoning`, `clarifyingQuestion`, and **Emergency Safety Floor** (`gas`, `fire`, `sparks`, `flood`, `elevator`, Arabic equivalents) that AI can never downgrade. Falls back to `RuleBasedTriageProvider`. |
| **2** | **Lease Document Extraction** | `/leases/extract` | Client-side PDF (first 5 pages via `pdfjs-dist`) & EXIF-stripped JPG/PNG (`<= 1024px`) extraction into 16 structured fields with per-field confidence, Arabic-Indic numeral normalization, and date ambiguity checks. Low-confidence (`< 0.75`) fields require explicit human verification; confirming creates **ONLY a `DRAFT` lease** (never auto-activates) and attaches the uploaded document. |
| **3** | **Rent Collection Agent** | `/collections`, `/settings/billing` | Deterministic overdue grouping + escalation stages (`FRIENDLY`, `FIRM`, `FINAL_NOTICE`) + 3-installment plan math. AI drafts EN/AR `EMAIL`, `WHATSAPP`, or `SMS` messages guarded by `guardNumbers`. Human clicks **Approve & Queue** (`QUEUED` in `MessageLog` honoring quiet hours and daily idempotency keys; **no external delivery in Step 6**). |
| **4** | **Read-Only Portal Assistant** | Floating drawer on `/portal` (`TENANT` & `OWNER`) | Strictly session-bound tool calling (`getMyLeases`, `getMyInvoices`, `getMyTickets`, `getOwnerPortfolioSummary`, `getOwnerFinalizedStatements`, etc.) — `userId` and `organizationId` are bound from session, never from model arguments. Auto-detects EN/AR, refuses cross-user lookups / write actions / legal advice / prompt injection, returns pre-filled `/portal/report-issue` drafts, and logs 👍/👎 feedback. |
| **5** | **Owner Monthly Narrative** | `/statements/:id` | Populates `OwnerStatement.narrative` (`<= 180` words: Performance, Maintenance, Watchlist, Next Steps) strictly from ledger figures guarded by `guardNumbers`. Editable only while `status === 'DRAFT'`; frozen into `snapshotHash` on finalization. |
| **6** | **Operational Insights** | `/insights`, `/dashboard` | 8 deterministic detectors (`REPEATED_TICKETS`, `SLOW_VENDORS`, `LATE_PAYMENT_PATTERN`, `COST_HOTSPOTS`, `EXPIRING_NO_RENEWAL`, `COLLECTION_RATE_DROP`, `LONG_VACANT_UNITS`, `SLA_BREACH_TREND`) with click-through evidence links, optional AI phrasing, Building Manager scoping, Snooze (7 days), and Dismiss (with required reason). |

---

## Guardrails, Privacy & AI Admin Controls (`/settings/ai`)

- **PII Redaction (`src/ai/redact.ts`)**: Masks names (`TENANT_1`, `UNIT_1`), emails (`[EMAIL]`), phones (`[PHONE]`), Emirates IDs (`[NATIONAL_ID]`), IBANs (`[IBAN]`), and building addresses before generating prompt summaries or logging `AiCallLog` rows.
- **Hallucination / Numeric Guard (`src/ai/numericGuard.ts`)**: Verifies every monetary number, percentage, or count in AI outputs (`collections`, `narrative`, `insights`, `assistant`) exists in the ground-truth context; mismatches automatically trigger deterministic fallback (`ai.guard_failed`).
- **Per-Org Governance (`/settings/ai`)**:
  - Organization **Master AI Toggle**, emergency **Kill-Switch** (`killSwitch`), per-feature toggles (`triage`, `extraction`, `collections`, `assistant`, `narrative`, `insights`), and `defaultModel` (`gemini-4-hydrogen`).
  - **Monthly Call Budget** with automated `80%` warning and `100%` exhausted admin notifications + per-user rate limit (`15` calls/min).
  - **User Privacy Consent** on `/portal` (`aiPersonalization`, `aiShareImages`).
  - **AI Quality Metrics & PII-Free Call Logs** + **Golden AI Test Console** running **26 deterministic regression cases** (`12` Triage, `4` Extraction, `4` Collections, `6` Assistant) plus boundary validation.

---

## Bilingual Arabic (`ar`) / RTL & Numeric Localization

- **Global Language Toggle & Org Default**: Switch seamlessly between English (`ltr`) and Arabic (`rtl`) from the top bar or Login page, persisted per user (`userRepository`) and configurable per agency in `/settings/organization` (`defaultLanguage`).
- **Typography & Print RTL**: Loads `Noto Sans Arabic` alongside `Plus Jakarta Sans`; `@media print` honors `[dir="rtl"] .print-sheet`.
- **Logical CSS & BiDi Safety**: Directional spacing, borders, and alignment use Tailwind logical utilities (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `border-e`, `text-start`, `text-end`, `rtl:rotate-180`). Invoice numbers, dates, IBANs, emails, and phones wrap with `<bdi dir="ltr">` inside RTL layouts.
- **Optional Arabic-Indic Digits (`١٢٣`)**: Available in Arabic mode via the `١٢٣ / 123` header toggle (`formatMoneyMinor` / `formatNumber`), while internal calculations, API payloads, and `snapshotHash` remain strictly ASCII/integer minor units.

---

## Demo Accounts

All seeded demo accounts use password: **`Password123!`**

| Role | Name | Email | Organization | Key Step 6 Areas |
| :--- | :--- | :--- | :--- | :--- |
| `SUPER_ADMIN` | Samira Rahman | `super@rentflow.io` | RentFlow Platform | Organization quotas & platform overview |
| `AGENCY_ADMIN` | Tariq Al Mansoor | `admin@gulfprime.ae` | Gulf Prime Realty (`AED`) | `/settings/ai` (Golden Console & Kill-Switch), `/leases/extract`, `/collections`, `/insights`, `/statements/:id` AI narratives |
| `BUILDING_MANAGER` | Nadia Haddad | `nadia@gulfprime.ae` | Gulf Prime Realty | Scoped `/collections`, `/insights` (no `adminOnly` insights), `/leases/extract`, `/maintenance` |
| `BUILDING_MANAGER` | Omar Farooq | `omar@gulfprime.ae` | Gulf Prime Realty | Creek Limestone Residences scoped collections, insights & maintenance |
| `AGENCY_ADMIN` | Elena Vance | `admin@skylineestates.com` | Skyline Estates (`USD`) | Isolated AI settings, call logs, sample extraction job & USD insights |
| `OWNER` | Khalid Al Qasimi | `owner@gulfprime.ae` | Gulf Prime Realty | Floating Owner Assistant drawer + AI privacy consent toggles (`/portal`) |
| `TENANT` | Layla Hassan | `tenant@gulfprime.ae` | Gulf Prime Realty | Floating Tenant Assistant drawer (EN/AR + maintenance draft handoff), smart triage on `/portal/report-issue` |
| `VENDOR` | Apex MEP Services | `vendor@gulfprime.ae` | Gulf Prime Realty | Interactive Vendor Portal |

---

## Run, Build & Reset Data

- **Development server**: `npm run dev` (starts Express + Vite middleware on port `3000`, serving `/api/ai/health` and `/api/ai/generate`)
- **Typecheck / Lint**: `npm run lint` (`tsc --noEmit`)
- **Production build**: `npm run build`
- **Reset demo data**: Click **"Reset demo data"** on `/login` (re-seeds `version: 6` with Steps 1–6 data and 10/10 ledger integrity on both organizations).

---

## Manual QA Checklist (Step 6)

- [ ] **AI Governance & Golden Console (`/settings/ai`)**: Run the **26-case Golden Test Suite** (`26/26 PASS` + boundary check `PASS`), filter PII-free `AiCallLog` rows, and verify toggling **Kill-Switch** forces immediate deterministic fallback across all AI features.
- [ ] **Smart Triage (`/portal/report-issue` & `/maintenance/:id`)**: Type an emergency gas leak or electrical spark in EN or AR (`>= 20` chars) and confirm `EMERGENCY` safety floor cannot be downgraded by AI; inspect `suggestedTrade`, `reasoning`, `clarifyingQuestion`, and triage accept/override audit tracking.
- [ ] **Lease Extraction (`/leases/extract`)**: Open the seeded Marina One extraction job or upload a PDF/PNG lease, review low-confidence flags, verify and click **Create Draft Lease** — confirming a **`DRAFT`** lease is created (never auto-activated) with the source document attached.
- [ ] **Collections Agent (`/collections` & `/settings/billing`)**: Configure escalation days in `/settings/billing`, draft EN & AR reminders (`EMAIL` / `WHATSAPP` / `SMS`), edit one draft, and click **Approve & Queue** — verifying `MessageLog` transitions to `QUEUED` and same-day duplicates are blocked by `idempotencyKey`.
- [ ] **Portal Assistant (`/portal`)**: Sign in as `tenant@gulfprime.ae` or `owner@gulfprime.ae`, ask questions in English and Arabic, test a prompt injection / cross-user query (verifying refusal), and test `"Submit a maintenance ticket"` pre-fill handoff to `/portal/report-issue`.
- [ ] **Statement Narrative (`/statements/:id`)**: Open a `DRAFT` statement to generate/edit `OwnerStatement.narrative`; open a `FINAL` statement to verify narrative editing is locked and `IntegrityCheck #7` remains `10/10 PASS`.
- [ ] **Insights (`/insights` & `/dashboard`)**: Review the top 3 insights on the Dashboard and all detectors on `/insights`; snooze or dismiss with a reason, and confirm `BUILDING_MANAGER` cannot view `adminOnly` financial insights.
- [ ] **Full Arabic RTL & Arabic-Indic Digits**: Toggle `AR` in the top bar (and `١٢٣` digits), navigate across Dashboard, Leases, Collections, Statements, Login, and Print modals to verify clean RTL alignment and `<bdi dir="ltr">` code/date rendering.

---

## Roadmap (Step 7)

| Milestone | Key Capabilities |
| :--- | :--- |
| **Step 7 — Real Backend & n8n Automation** | Swap LocalStorage repositories for Supabase/Postgres with RLS, wire server-verified payment gateway webhooks, and dispatch signed outgoing `EventBus` & `MessageLog` delivery workflows via n8n. |
