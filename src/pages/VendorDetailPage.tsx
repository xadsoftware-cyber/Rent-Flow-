import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  Check,
  Copy,
  Mail,
  Pencil,
  Star,
  UserCheck,
  UserX,
  Wrench,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { DocumentManager } from '@/src/components/DocumentManager';
import { PersonStatusBadge, VendorJobStatusBadge } from '@/src/components/StatusBadge';
import type { VendorTrade } from '@/src/domain/types';
import { formatMoney, fromMinorUnits, toMinorUnits } from '@/src/lib/money';
import { peopleService } from '@/src/services/peopleService';
import { can } from '@/src/services/permissionService';
import { useAppStore } from '@/src/store/useAppStore';

const ALL_TRADES: VendorTrade[] = [
  'PLUMBING',
  'ELECTRICAL',
  'HVAC',
  'APPLIANCE',
  'STRUCTURAL',
  'PEST',
  'CLEANING',
  'OTHER',
];

export function VendorDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [editing, setEditing] = useState(false);
  const [confirmToggleOpen, setConfirmToggleOpen] = useState(false);
  const [generatedInvitePath, setGeneratedInvitePath] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [trades, setTrades] = useState<VendorTrade[]>([]);
  const [serviceAreaBuildingIds, setServiceAreaBuildingIds] = useState<string[]>([]);
  const [hourlyRateMajor, setHourlyRateMajor] = useState('0');
  const [rating, setRating] = useState('4.5');

  const bundle = useMemo(() => {
    if (!currentUser) return null;
    try {
      return peopleService.getVendorDetail(currentUser, id);
    } catch {
      return null;
    }
  }, [currentUser, id, dataVersion]);

  if (!currentUser) return null;

  if (!bundle) {
    return (
      <div className="py-12 text-center space-y-3">
        <h1 className="text-xl font-display font-bold">Vendor not found</h1>
        <Link to="/vendors" className="inline-flex px-4 py-2 text-sm font-medium rounded-lg brand-bg">
          Back to Vendors
        </Link>
      </div>
    );
  }

  const { vendor, documents, buildings, jobs, metrics } = bundle;
  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const startEdit = () => {
    setCompanyName(vendor.companyName);
    setContactName(vendor.contactName);
    setEmail(vendor.email);
    setPhone(vendor.phone);
    setTrades([...vendor.trades]);
    setServiceAreaBuildingIds([...(vendor.serviceAreaBuildingIds ?? [])]);
    setHourlyRateMajor(String(fromMinorUnits(vendor.hourlyRateMinor, currency)));
    setRating(String(vendor.rating));
    setEditing(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      peopleService.updateVendor(currentUser, vendor.id, {
        companyName,
        contactName,
        email,
        phone,
        trades,
        hourlyRateMinor: toMinorUnits(hourlyRateMajor, currency),
        rating: Number(rating),
        serviceAreaBuildingIds,
      });
      setEditing(false);
      bumpDataVersion();
      addToast({ title: 'Vendor profile updated', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Check fields.',
        variant: 'error',
      });
    }
  };

  const handleSendPortalInvite = () => {
    try {
      const { invitePath } = peopleService.sendVendorPortalInvite(currentUser, vendor.id);
      setGeneratedInvitePath(invitePath);
      bumpDataVersion();
      addToast({
        title: 'Vendor portal invite ready',
        description: `Share link with ${vendor.email} to activate portal access.`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Invite failed',
        description: err instanceof Error ? err.message : 'Unable to send invite.',
        variant: 'error',
      });
    }
  };

  const fullInviteUrl = generatedInvitePath
    ? `${window.location.origin}${generatedInvitePath}`
    : '';

  const serviceAreaNames = buildings
    .filter((b) => (vendor.serviceAreaBuildingIds ?? []).includes(b.id))
    .map((b) => b.name);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/vendors"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Vendors Directory
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-display font-bold tracking-tight">{vendor.companyName}</h1>
            <PersonStatusBadge status={vendor.status} />
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {vendor.contactName} · {vendor.email} · {vendor.phone}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {can(currentUser, 'update', 'vendor') && !vendor.userId && (
            <button
              type="button"
              onClick={handleSendPortalInvite}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <Mail className="w-4 h-4" />
              Send Portal Invite
            </button>
          )}
          {can(currentUser, 'update', 'vendor') && !editing && (
            <button
              type="button"
              onClick={startEdit}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg brand-bg"
            >
              <Pencil className="w-4 h-4" />
              Edit
            </button>
          )}
          {can(currentUser, 'update', 'vendor') && (
            <button
              type="button"
              onClick={() => setConfirmToggleOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {vendor.status === 'ACTIVE' ? (
                <>
                  <UserX className="w-4 h-4" />
                  Deactivate
                </>
              ) : (
                <>
                  <UserCheck className="w-4 h-4" />
                  Reactivate
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {generatedInvitePath && (
        <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
              Vendor Portal Invite Link Generated
            </p>
            <p className="text-xs font-mono text-emerald-800 dark:text-emerald-300 truncate mt-0.5">
              {fullInviteUrl}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(fullInviteUrl);
                setCopiedInvite(true);
                setTimeout(() => setCopiedInvite(false), 2000);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700"
            >
              {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedInvite ? 'Copied' : 'Copy Link'}
            </button>
            <Link
              to={generatedInvitePath}
              className="px-3 py-1.5 text-xs font-medium rounded-lg brand-bg"
            >
              Open Invite
            </Link>
          </div>
        </div>
      )}

      {editing ? (
        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-display font-semibold">Edit Vendor Details</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ed-vnd-comp" className="block text-xs font-medium mb-1">
                Company Name *
              </label>
              <input
                id="ed-vnd-comp"
                required
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-vnd-contact" className="block text-xs font-medium mb-1">
                Primary Contact *
              </label>
              <input
                id="ed-vnd-contact"
                required
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-vnd-email" className="block text-xs font-medium mb-1">
                Email *
              </label>
              <input
                id="ed-vnd-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-vnd-phone" className="block text-xs font-medium mb-1">
                Phone *
              </label>
              <input
                id="ed-vnd-phone"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="ed-vnd-rate" className="block text-xs font-medium mb-1">
                Hourly Rate ({currency})
              </label>
              <input
                id="ed-vnd-rate"
                type="number"
                min={0}
                step="0.01"
                required
                value={hourlyRateMajor}
                onChange={(e) => setHourlyRateMajor(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="ed-vnd-rating" className="block text-xs font-medium mb-1">
                Rating (0–5)
              </label>
              <input
                id="ed-vnd-rating"
                type="number"
                min={0}
                max={5}
                step="0.1"
                required
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
              />
            </div>
            <div className="sm:col-span-2">
              <p className="text-xs font-medium mb-1.5">Trades *</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {ALL_TRADES.map((t) => (
                  <label
                    key={t}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={trades.includes(t)}
                      onChange={() =>
                        setTrades((prev) =>
                          prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]
                        )
                      }
                      className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                    />
                    <span>{t}</span>
                  </label>
                ))}
              </div>
            </div>
            {buildings.length > 0 && (
              <div className="sm:col-span-2">
                <p className="text-xs font-medium mb-1.5">
                  Service Area Buildings <span className="text-slate-400 font-normal">(empty = all buildings)</span>
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {buildings.map((b) => (
                    <label
                      key={b.id}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={serviceAreaBuildingIds.includes(b.id)}
                        onChange={() =>
                          setServiceAreaBuildingIds((prev) =>
                            prev.includes(b.id) ? prev.filter((x) => x !== b.id) : [...prev, b.id]
                          )
                        }
                        className="h-3.5 w-3.5 accent-[var(--brand-primary)]"
                      />
                      <span className="truncate">{b.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
            >
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 text-sm font-medium rounded-lg brand-bg">
              Save Changes
            </button>
          </div>
        </form>
      ) : (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Hourly Rate</dt>
              <dd className="text-base font-display font-bold tabular-nums mt-0.5">
                {formatMoney(vendor.hourlyRateMinor, currency, locale)}/hr
              </dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Service Rating</dt>
              <dd className="text-base font-semibold tabular-nums mt-0.5 inline-flex items-center gap-1">
                <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
                {metrics.ratingAvg.toFixed(1)} / 5.0
              </dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Completed / Active Jobs</dt>
              <dd className="text-base font-display font-bold tabular-nums mt-0.5">
                {metrics.completedJobs} done · {metrics.activeJobs} active
              </dd>
            </div>
            <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50">
              <dt className="text-xs text-slate-500 dark:text-slate-400">Unpaid Vendor Payable</dt>
              <dd className="text-base font-display font-bold tabular-nums mt-0.5 text-amber-700 dark:text-amber-400">
                {formatMoney(metrics.payableBalanceMinor, currency, locale)}
              </dd>
            </div>
          </dl>

          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div>
              <dt className="text-slate-500">Avg Accept / Resolution</dt>
              <dd className="font-semibold mt-0.5 tabular-nums">
                {metrics.avgResponseHours}h accept · {metrics.avgResolutionHours}h resolution
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Ticket Reopen Rate</dt>
              <dd className="font-semibold mt-0.5 tabular-nums">{metrics.reopenRatePercent}%</dd>
            </div>
            <div>
              <dt className="text-slate-500">Trades</dt>
              <dd className="font-semibold mt-0.5">{vendor.trades.join(' · ')}</dd>
            </div>
            <div>
              <dt className="text-slate-500 flex items-center gap-1">
                <Building2 className="w-3.5 h-3.5" />
                Service Areas
              </dt>
              <dd className="font-semibold mt-0.5">
                {serviceAreaNames.length > 0 ? serviceAreaNames.join(', ') : 'All portfolio buildings'}
              </dd>
            </div>
          </dl>
        </section>
      )}

      {/* Job History Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-display font-semibold flex items-center gap-2">
            <Wrench className="w-4 h-4 brand-text" />
            Work Order History ({jobs.length})
          </h2>
          <p className="text-xs text-slate-500">
            Portal: {vendor.userId ? 'Linked & Active' : 'Not invited'}
          </p>
        </div>

        {jobs.length === 0 ? (
          <p className="text-sm text-slate-500 py-4 text-center">
            No maintenance jobs assigned to this vendor yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-4">Ticket</th>
                  <th className="py-2 pr-4">Building · Unit</th>
                  <th className="py-2 pr-4">Offered</th>
                  <th className="py-2 pr-4">Job Status</th>
                  <th className="py-2 pr-4 text-right">Final Cost</th>
                  <th className="py-2 text-right">Payout</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {jobs.map(({ job, ticket, buildingName, unitNumber }) => (
                  <tr key={job.id}>
                    <td className="py-2.5 pr-4">
                      {ticket ? (
                        <Link
                          to={`/maintenance/${ticket.id}`}
                          className="font-mono text-xs font-semibold brand-text hover:underline"
                        >
                          {ticket.number}
                        </Link>
                      ) : (
                        <span className="font-mono text-xs">{job.ticketId}</span>
                      )}
                      {ticket && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 truncate max-w-[220px]">
                          {ticket.title}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-xs">
                      {buildingName} · {unitNumber}
                    </td>
                    <td className="py-2.5 pr-4 text-xs tabular-nums">
                      {job.offeredAt.slice(0, 10)}
                    </td>
                    <td className="py-2.5 pr-4">
                      <VendorJobStatusBadge status={job.status} />
                    </td>
                    <td className="py-2.5 pr-4 text-right font-semibold tabular-nums">
                      {job.finalCostMinor !== undefined
                        ? formatMoney(job.finalCostMinor, currency, locale)
                        : '-'}
                    </td>
                    <td className="py-2.5 text-right text-xs">
                      {job.vendorPaidAt ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          Paid ({job.vendorPaymentRef ?? job.vendorPaidAt.slice(0, 10)})
                        </span>
                      ) : job.status === 'DONE' && (job.finalCostMinor ?? 0) > 0 ? (
                        <span className="text-amber-700 dark:text-amber-400 font-medium">Unpaid</span>
                      ) : (
                        <span className="text-slate-400">-</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DocumentManager
        entityType="VENDOR"
        entityId={vendor.id}
        documents={documents}
        title="Trade Licenses, Insurance & Contracts"
      />

      <ConfirmDialog
        open={confirmToggleOpen}
        title={vendor.status === 'ACTIVE' ? 'Deactivate vendor?' : 'Reactivate vendor?'}
        description="Inactive vendors remain in historical records."
        confirmLabel={vendor.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
        destructive={vendor.status === 'ACTIVE'}
        onCancel={() => setConfirmToggleOpen(false)}
        onConfirm={() => {
          setConfirmToggleOpen(false);
          peopleService.toggleVendorStatus(currentUser, vendor.id);
          bumpDataVersion();
          addToast({ title: 'Vendor status updated', variant: 'success' });
        }}
      />
    </div>
  );
}
