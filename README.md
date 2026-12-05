# RentFlow — Multi-Tenant Property Management SaaS (Step 4)

RentFlow is a multi-tenant B2B property management platform built for real estate agencies managing residential, retail, and commercial portfolios. Building on Step 1 (multi-tenancy, RBAC, buildings/floors/units, dynamic custom fields, audit log, event bus), Step 2 (tenants/owners/vendors, co-ownership, 4-step lease lifecycle, invoice schedules, documents, scheduler, notifications, isolated portals), and Step 3 (billing, payments, MockPay signed webhooks, receipts, append-only double-entry ledger, late fees, cheque register), **Step 4** adds **full Maintenance Operations: ticket intake with client-side photo compression, pluggable rule-based triage (`TriageProvider`), owner spend approvals & safety overrides, interactive Vendor Portal with masked tenant contact until acceptance, before/after photo & cost-breakdown enforcement, maintenance cost accounting & vendor payables, SLA breach monitoring, and Preventive Maintenance (`RecurringTask`)**.

---

## Step 4 Scope & Roadmap (Steps 5–7)

### What Steps 1–4 Contain
- **Step 1 Foundation**: `UI -> Services -> Repositories` layering, `organizationId` repository isolation, integer minor-unit money (`AED`, `USD`, `EUR`, `GBP`, `SAR`, `PKR`, `INR`), RBAC `permissionService.can()`, immutable `AuditLog`, webhook-ready `EventBus`, Super Admin organization quotas, buildings/floors/units, dynamic custom fields, and branding.
- **Step 2 Portfolio & Leases**: Tenants/owners/vendors CRUD, portal invites, 100%-enforced unit co-ownership with historical slices, 4-step lease wizard, overlap prevention, lease activation/renewal/early termination, deterministic proration schedules (`INV-YYYY-000001`), document uploads, notification center & quiet-hours preferences, and isolated portals.
- **Step 3 Billing, Payments & Double-Entry Ledger**: Pure `deriveInvoiceStatus`, online MockPay checkout (`HMAC-SHA256` signed webhooks via `webhookHandlerService`), manual payments (`CASH`, `BANK_TRANSFER`, `CHEQUE`), post-dated Cheque Register (`RECEIVED -> DEPOSITED -> CLEARED | BOUNCED`), sequential receipts (`REC-YYYY-000001`), append-only double-entry ledger, agency commission & co-owner splits, policy late fees, refunds/voids, and `/settings/billing`.
- **Step 4 Maintenance & Vendor Operations**:
  - **Maintenance Board & Tickets (`/maintenance`, `/maintenance/:id`)**: Kanban Board (HTML5 drag-and-drop enforcing `TICKET_TRANSITIONS`) & Table views, multi-facet filters + CSV export, sequential `MNT-YYYY-000001` tickets, client-side photo compression (max 1600px longest side, JPEG 0.8, 5 MB pre-compression cap, max 5 photos), `RuleBasedTriageProvider` (EN + AR safety detection), `unitUninhabitable` unit pause/restore, `TicketEvent` timeline, and `PUBLIC` vs `INTERNAL` tabbed comments.
  - **Owner Approvals & Safety Overrides**: `maintenanceApprovalLimitMinor` threshold (`0` = every owner cost requires approval), emergency bypass with owner post-notice & dispute flag, `> reapprovalOverrunPercent` (`10%`) re-approval guard, `24h` reminder / `48h` escalation / `120h` expiry, and `AGENCY_ADMIN`-only `OVERRIDDEN` safety override.
  - **Vendor Dispatch & Full Vendor Portal (`/vendors`, `/vendors/:id`, `/portal`)**: Recommended vendors ranked by trade, service-area building & rating, interactive Vendor Portal (`Offers & Active`, `History`, `Earnings & Payouts`, Compliance Docs), tenant phone/email masked until `ACCEPTED`, mandatory before-photo on start, mandatory after-photo + exact `labour + materials + other === finalCostMinor` on complete, optional invoice upload.
  - **Maintenance Cost Accounting & Reports (`/accounting/maintenance-costs`)**: Append-only `MAINTENANCE_EXPENSE` and `VENDOR_PAYABLE` postings, 60/40 co-owner recharge with last-owner remainder absorption, `TENANT` `MAINTENANCE_CHARGE` invoices due `+14d` crediting `MAINTENANCE_EXPENSE`, `AGENCY` absorption, `UNDETERMINED` close guard, reversing entries on cost correction or unpaid cancellation, `"Record Vendor Payment"` (`Dr VENDOR_PAYABLE / Cr CASH`), and Maintenance Costs report + CSV export.
  - **Preventive Maintenance & Tenant Reporting (`/maintenance/recurring`, `/portal/report-issue`, `/portal/requests/:id`)**: `RecurringTask` (`WEEKLY | MONTHLY | QUARTERLY | YEARLY`) schedules, tenant issue intake with debounced `suggestTriage`, safety emergency banner with `tel:` link, 7-day same-unit+category duplicate warning, tenant Confirm Fixed + 1–5★ vendor rating, and 72h auto-close.

> **Out of Scope in Step 4**: Monthly Owner Payout Statements (Step 5), live Gemini AI triage / smart extraction (Step 6), and real backend / n8n webhooks (Step 7).

### Roadmap (Steps 5–7)
| Step | Milestone | Key Capabilities |
| :--- | :--- | :--- |
| **Step 5** | **Owner Statements & Payouts** | Monthly itemized owner payout statements (net rent collected minus commission and maintenance recharges) and bank payout batching. |
| **Step 6** | **AI Operations (Gemini)** | Drop-in `GeminiTriageProvider` implementing `TriageProvider`, lease clause extraction, and smart rent pricing suggestions. |
| **Step 7** | **Real Backend & n8n Automation** | Supabase/Postgres RLS repositories, server-verified gateway webhooks, and outgoing signed `EventBus` webhooks to n8n workflows. |

---

## Ticket & VendorJob State Machines

All status changes pass exclusively through `assertTicketTransition` and `assertVendorJobTransition` in `/src/lib/maintenanceStateMachine.ts`.

### MaintenanceTicket Status State Machine
```mermaid
stateDiagram-v2
  [*] --> NEW : Tenant / Manager / Owner / Recurring
  NEW --> TRIAGED : Triage & Estimate
  NEW --> REJECTED : Staff Reject
  NEW --> CANCELLED : Creator / Staff Cancel
  TRIAGED --> AWAITING_APPROVAL : Owner Cost > Approval Limit
  TRIAGED --> ASSIGNED : Within Limit / Emergency / Non-Owner
  TRIAGED --> REJECTED : Staff Reject
  TRIAGED --> CANCELLED : Staff Cancel
  AWAITING_APPROVAL --> ASSIGNED : Owner Approves / Admin Overrides
  AWAITING_APPROVAL --> TRIAGED : Reassign / Update Estimate
  AWAITING_APPROVAL --> REJECTED : Owner Rejects / Approval Expired
  AWAITING_APPROVAL --> CANCELLED : Staff Cancel
  ASSIGNED --> IN_PROGRESS : Vendor Starts (Before Photo Required)
  ASSIGNED --> TRIAGED : Declined / Offer Expired
  ASSIGNED --> AWAITING_APPROVAL : Re-approval Triggered (>10% Overrun)
  ASSIGNED --> CANCELLED : Staff Cancel
  IN_PROGRESS --> COMPLETED : Vendor Completes (After Photo + Breakdown)
  IN_PROGRESS --> TRIAGED : Reassign
  IN_PROGRESS --> CANCELLED : Staff Cancel
  COMPLETED --> CLOSED : Tenant / Staff Confirm (Responsibility != UNDETERMINED)
  COMPLETED --> TRIAGED : Reopen
  COMPLETED --> IN_PROGRESS : Reopen Work
  COMPLETED --> CANCELLED : Cancel Unpaid (Reverses Ledger)
  CLOSED --> TRIAGED : Reopen (reopenCount + 1)
  CLOSED --> IN_PROGRESS : Reopen Work (reopenCount + 1)
  REJECTED --> [*]
  CANCELLED --> [*]
```

### VendorJob Status State Machine
```mermaid
stateDiagram-v2
  [*] --> OFFERED : Offer Dispatched (Tenant Contact Masked)
  OFFERED --> ACCEPTED : Vendor Accepts (Tenant Contact Revealed)
  OFFERED --> DECLINED : Vendor Declines w/ Reason
  OFFERED --> EXPIRED : Scheduler Past offerExpiresAt (12h)
  OFFERED --> CANCELLED : Cancelled / Reassigned
  ACCEPTED --> SCHEDULED : Visit Window Set
  ACCEPTED --> IN_PROGRESS : Start Work (Before Photo Required)
  ACCEPTED --> CANCELLED : Cancelled
  SCHEDULED --> IN_PROGRESS : Start Work (Before Photo Required)
  SCHEDULED --> CANCELLED : Cancelled
  IN_PROGRESS --> DONE : Complete Work (After Photo + Breakdown Sum)
  IN_PROGRESS --> CANCELLED : Cancelled
  DONE --> CANCELLED : Unpaid Ticket Cancelled (Reverses Ledger)
  DECLINED --> [*]
  EXPIRED --> [*]
  CANCELLED --> [*]
```

---

## End-to-End Maintenance Lifecycle Sequence

```mermaid
sequenceDiagram
  autonumber
  actor Tenant
  actor Owner
  actor Vendor
  participant Portal as Portal / Intake UI
  participant Mnt as maintenanceService
  participant Triage as RuleBasedTriageProvider
  participant Ledger as ledgerService

  Tenant->>Portal: Report Issue (unit, description, compressed photos)
  Portal->>Triage: suggestTriage(description, keywords)
  Triage-->>Portal: { suggestedCategory, suggestedUrgency, safetyRisk }
  Portal->>Mnt: createTicket() -> Status = NEW + SLA Deadlines
  Mnt->>Mnt: triageTicket() -> Status = AWAITING_APPROVAL (cost > limit)
  Owner->>Mnt: decideApproval(APPROVED) -> Status = TRIAGED
  Mnt->>Vendor: assignVendor() -> VendorJob = OFFERED (Contact Masked)
  Vendor->>Mnt: acceptVendorJob() -> Tenant Contact Revealed
  Vendor->>Mnt: startVendorJob(beforePhoto) -> Ticket & Job = IN_PROGRESS
  Vendor->>Mnt: completeVendorJob(afterPhoto, breakdown) -> DONE / COMPLETED
  Mnt->>Ledger: Dr MAINTENANCE_EXPENSE / Cr VENDOR_PAYABLE
  Mnt->>Ledger: Dr OWNER_PAYABLE (co-owner split) / Cr MAINTENANCE_EXPENSE
  Tenant->>Mnt: confirmAndCloseTicket(rating 1-5★) -> Status = CLOSED
```

---

## Owner Approval Rules & Pluggable Triage

- **Pluggable `TriageProvider` (`/src/services/triageProvider.ts`)**: `maintenanceService.suggestTriage()` delegates to the `TriageProvider` interface (`suggest(input)`), currently backed by `RuleBasedTriageProvider` supporting English & Arabic emergency/safety phrase detection (plus category & urgency classification) so Step 6's `GeminiTriageProvider` swaps in without UI or service signature changes.
- **Owner Spend Threshold (`owner.maintenanceApprovalLimitMinor`)**:
  - Only evaluated when `costResponsibility === 'OWNER'`.
  - Setting `maintenanceApprovalLimitMinor = 0` means **every** owner-paid job requires owner approval (`estimatedCostMinor > 0`).
  - **Emergency Bypass**: `urgency === 'EMERGENCY'` bypasses pre-approval so vendors can dispatch immediately, automatically sets an `EMERGENCY_OWNER_NOTICE` timeline event & owner notification, and allows the owner to click **"Flag Dispute"** in `/portal` if needed.
  - **Cost Overrun Guard (`reapprovalOverrunPercent`, default `10%`)**: Raising `estimatedCostMinor` above `limit` or exceeding an approved estimate by more than `10%` cancels any pending vendor offer and returns the ticket to `AWAITING_APPROVAL`.
  - **Safety-Only Admin Override**: `AGENCY_ADMIN` (never `BUILDING_MANAGER`) can override a pending/rejected/expired approval into `OVERRIDDEN` only after confirming safety necessity and entering a mandatory audit reason.

---

## Maintenance Cost Accounting & Worked Examples

All maintenance accounting entries are strictly append-only in `ledgerService` and balance inside `runAtomically`:

| Scenario | Debit Entry | Credit Entry | Notes |
| :--- | :--- | :--- | :--- |
| **Vendor Job Completed** | `MAINTENANCE_EXPENSE` | `VENDOR_PAYABLE` | Triggered immediately on `completeVendorJob` for `finalCostMinor`. |
| **Owner Cost (`OWNER`)** | `OWNER_PAYABLE` (per `ownerId` active share %) | `MAINTENANCE_EXPENSE` | Co-owner remainder absorbed cleanly on final owner line (`MAINTENANCE_EXPENSE` nets to `0`). |
| **Tenant-Caused (`TENANT`)** | `ACCOUNTS_RECEIVABLE` | `MAINTENANCE_EXPENSE` | Issues a `MAINTENANCE_CHARGE` invoice due `+14 days`; payable via MockPay or manual payment. |
| **Agency Absorbed (`AGENCY`)** | — *(remains in `MAINTENANCE_EXPENSE`)* | — | Absorbed as operating expense by the agency. |
| **Vendor Paid (`recordVendorPayment`)** | `VENDOR_PAYABLE` | `CASH` | Marks `vendorPaidAt` and `vendorPaymentRef` on the `VendorJob`. |
| **Cost/Responsibility Edit or Unpaid Cancel** | Reversing entries (`reversalOfEntryId`) | Reversing entries (`reversalOfEntryId`) | Reverses old cost/recharge lines cleanly & voids unpaid `MAINTENANCE_CHARGE` invoice before re-posting. Blocked once vendor is paid. |

### Worked Example — 60/40 Co-Owned Unit with Odd Fils (`AED 501.25` = `50,125` minor)
1. Vendor completes Unit 101 job (`Labour 30,000` + `Materials 15,125` + `Other 5,000` = **`50,125`** minor):
   - `Dr MAINTENANCE_EXPENSE 50,125` / `Cr VENDOR_PAYABLE 50,125`.
2. Co-owner split (`60%` Khalid Al Qasimi / `40%` Mariam Al Dhaheri):
   - Owner A (`60%`): `round(50,125 * 60 / 100) = 30,075` minor (`AED 300.75`).
   - Owner B (`40%`, final owner absorbs exact remainder): `50,125 - 30,075 = 20,050` minor (`AED 200.50`).
   - Ledger post: `Dr OWNER_PAYABLE (Khalid) 30,075` + `Dr OWNER_PAYABLE (Mariam) 20,050` / `Cr MAINTENANCE_EXPENSE 50,125` -> `MAINTENANCE_EXPENSE` nets strictly to `0`.
3. When agency records vendor payout (`recordVendorPayment`):
   - `Dr VENDOR_PAYABLE 50,125` / `Cr CASH 50,125` -> `VENDOR_PAYABLE` returns to `0`.

> **UNDETERMINED Close Guard**: Tickets with `costResponsibility === 'UNDETERMINED'` cannot be closed (`confirmAndCloseTicket` rejects, and `autoCloseCompleted` skips them) until responsibility is assigned to `OWNER`, `TENANT`, or `AGENCY`.

---

## SLA Targets, Preventive Maintenance & Step 4 Scheduler Jobs

### Default Maintenance SLA Targets (`/settings/organization`)
| Urgency | Response Target | Resolution Target |
| :--- | :--- | :--- |
| `EMERGENCY` | `1h` | `4h` |
| `HIGH` | `4h` | `24h` |
| `MEDIUM` | `12h` | `72h` |
| `LOW` | `24h` | `168h` (7 days) |

### Step 4 Background Scheduler Jobs (`/settings/scheduler`)
In addition to the 10 Step 2–3 jobs (`backfillLedger`, `updateLeaseStatuses`, `markOverdueInvoices`, `generateMissingInvoices`, `applyLateFees`, `expireSessions`, `sendDueReminders`, `confirmChequesDue`, `createExpiryNotifications`, `createAutoRenewals`), Step 4 adds **7 maintenance scheduler jobs**:

| Job Name | Behavior |
| :--- | :--- |
| `slaWatch` | Flags open tickets past response/resolution SLA deadlines, records `SLA_BREACHED` events, emits `ticket.sla_breached`, and alerts staff. |
| `approvalReminders` | Sends de-duplicated `24h` reminders to owners and `48h` escalations to `AGENCY_ADMIN`. |
| `expireApprovals` | Marks unanswered `PENDING` approvals past `120h` as `EXPIRED`, rejects the ticket, and notifies staff. |
| `vendorOfferReminders` | Reminds vendors and notifies managers when `OFFERED` jobs wait past `6h` (`vendorOfferReminderHours`). |
| `expireVendorOffers` | Expires `OFFERED` jobs past `12h` (`vendorOfferExpiryHours`) and returns the ticket to `TRIAGED` for reassignment. |
| `autoCloseCompleted` | Automatically closes `COMPLETED` tickets past `72h` (`autoCloseCompletedHours`), skipping `UNDETERMINED` responsibility. |
| `generateRecurringTickets` | Generates preventive tickets for active `RecurringTask` schedules on/after `nextDueDate`, auto-offers assigned vendors, and advances `nextDueDate` idempotently. |

---

## Step 4 EventBus & RBAC Additions

- **Step 4 Domain Events**:
  - `ticket.created`, `ticket.triaged`, `ticket.updated`, `ticket.assigned`, `ticket.scheduled`, `ticket.started`, `ticket.completed`, `ticket.closed`, `ticket.reopened`, `ticket.rejected`, `ticket.cancelled`, `ticket.comment_added`, `ticket.sla_breached`
  - `approval.requested`, `approval.reminded`, `approval.escalated`, `approval.approved`, `approval.rejected`, `approval.overridden`, `approval.expired`
  - `vendor.offered`, `vendor.accepted`, `vendor.declined`, `vendor.offer_expired`
  - `maintenance.cost_recorded`, `vendor.payment_recorded`
- **RBAC Updates**:
  - `AGENCY_ADMIN`: Full maintenance tickets, triage, dispatch, cost/responsibility edits, `OVERRIDDEN` safety override, vendor payouts, preventive recurring tasks, `/accounting/maintenance-costs`, and `/settings/organization` SLA settings.
  - `BUILDING_MANAGER`: Maintenance tickets, dispatch, vendor completion proxy, and recurring tasks strictly scoped to `assignedBuildingIds`; blocked from `OVERRIDDEN` safety override and `/accounting/maintenance-costs`.
  - `OWNER`: View own properties' maintenance history & spend in `/portal`, **Approve / Reject** pending `ApprovalRequest` items, and **Flag Dispute** on emergency bypasses.
  - `TENANT`: Report issues (`/portal/report-issue`) with live triage & duplicate detection, view request progress & `PUBLIC` comments (`/portal/requests/:id`), Confirm Fixed + 1–5★ rating, Reopen, or Cancel prior to dispatch. `INTERNAL` staff comments are never exposed to `TENANT`, `OWNER`, or `VENDOR`.
  - `VENDOR`: Full interactive **Vendor Portal (`/portal`)** (`Offers & Active`, `History`, `Earnings & Payouts`, compliance docs) with tenant contact masked until `ACCEPTED`, before/after photo upload, and cost breakdown submission.

---

## Demo Accounts

All seeded demo accounts use the password: **`Password123!`**

| Role | Name | Email | Organization | Scope |
| :--- | :--- | :--- | :--- | :--- |
| `SUPER_ADMIN` | Samira Rahman | `super@rentflow.io` | RentFlow Platform | All organizations & quotas |
| `AGENCY_ADMIN` | Tariq Al Mansoor | `admin@gulfprime.ae` | Gulf Prime Realty | Full portfolio, maintenance, safety override & cost reports (`AED`, 14 tickets) |
| `BUILDING_MANAGER` | Nadia Haddad | `nadia@gulfprime.ae` | Gulf Prime Realty | Marina One & Palm Plaza tickets & jobs only |
| `BUILDING_MANAGER` | Omar Farooq | `omar@gulfprime.ae` | Gulf Prime Realty | Creek Limestone Residences tickets & jobs only |
| `AGENCY_ADMIN` | Elena Vance | `admin@skylineestates.com` | Skyline Estates | Isolated `USD` portfolio, 2 seeded tickets & ledger |
| `OWNER` | Khalid Al Qasimi | `owner@gulfprime.ae` | Gulf Prime Realty | Owner Portal: 2 pending approvals (`AED 6,500` & `AED 7,200`), history & spend |
| `TENANT` | Layla Hassan | `tenant@gulfprime.ae` | Gulf Prime Realty | Tenant Portal: Report Issue (`/portal/report-issue`), active & completed tickets |
| `VENDOR` | Apex MEP Services | `vendor@gulfprime.ae` | Gulf Prime Realty | Interactive Vendor Portal: `OFFERED` (masked), `SCHEDULED`, `IN_PROGRESS` & earnings |

---

## Run, Build & Reset Data

- **Development server**: `npm run dev` (starts Vite on port 3000)
- **Typecheck / Lint**: `npm run lint` (`tsc --noEmit`)
- **Production build**: `npm run build`
- **Reset demo data**: Click **"Reset demo data"** on the Login page Demo Mode panel (clears `rentflow_db_v1` and `rentflow_mock_gateway_v1` and re-seeds v4 data).

---

## Manual QA Checklist (Step 4)

- [ ] **Kanban & Table Maintenance Board (`/maintenance`)**: Sign in as `admin@gulfprime.ae`, verify 14 Gulf Prime tickets across columns, drag/update statuses cleanly, test filters + SLA breach badge + CSV export.
- [ ] **Balanced Trial Balance & Cost Accounting (`/accounting/trial-balance`, `/accounting/maintenance-costs`)**: Confirm **Balanced** (`Total Debits === Total Credits`); inspect Unit 101 `AED 501.25` (`50,125` fils) `OWNER` 60/40 split (`30,075` + `20,050`), `TENANT` `MAINTENANCE_CHARGE` invoice, `AGENCY` absorbed, `"Record Vendor Payment"`, and `UNDETERMINED` close guard.
- [ ] **Tenant Issue Reporting & Safety Detection (`/portal/report-issue`)**: Sign in as `tenant@gulfprime.ae`, type `"gas leak"` or `"ماس كهربائي"` to trigger the red safety emergency alert + one-click `EMERGENCY` urgency, verify 7-day duplicate warning on Unit 101 `PLUMBING`, upload compressed photo, and confirm fixed + rate 5★ on completed Unit 101 ticket (`mnt_gp_09`).
- [ ] **Owner Approvals (`/portal`)**: Sign in as `owner@gulfprime.ae`, verify 2 pending approvals (`mnt_gp_04` `AED 6,500` and `mnt_gp_05` `AED 7,200`), approve one (status flips to `TRIAGED`), reject one with reason (`REJECTED`), and test safety-only `OVERRIDDEN` as `admin@gulfprime.ae`.
- [ ] **Vendor Portal & Contact Privacy (`/portal`)**: Sign in as `vendor@gulfprime.ae`, verify tenant name/phone/email are masked on the `OFFERED` job (`job_gp_06`), click **Accept** to reveal contact info, test **Start** requiring a before-photo, and **Complete** on `job_gp_08` requiring an after-photo and exact `labour + materials + other` breakdown.
- [ ] **Preventive Maintenance & Scheduler (`/maintenance/recurring`, `/settings/scheduler`)**: Create a recurring task, run `generateRecurringTickets` from Scheduler (creates 1 ticket and advances `nextDueDate`), run again immediately (0 duplicates).
- [ ] **Comment Visibility & Cross-Org Isolation**: Confirm `INTERNAL` comment on `mnt_gp_14` is hidden from `TENANT`, `OWNER`, and `VENDOR`; verify `omar@gulfprime.ae` cannot access Marina One tickets and `admin@skylineestates.com` sees only Skyline's 2 USD tickets.
