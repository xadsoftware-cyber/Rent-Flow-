import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  MessageSquare,
  RotateCcw,
  Star,
  Upload,
  X,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import {
  InvoiceStatusBadge,
  SlaBadge,
  TicketStatusBadge,
  TicketUrgencyBadge,
} from '@/src/components/StatusBadge';
import type { Document } from '@/src/domain/types';
import { compressMaintenancePhoto } from '@/src/lib/imageCompression';
import { formatMoney } from '@/src/lib/money';
import {
  maintenanceService,
  type MaintenanceFileInput,
} from '@/src/services/maintenanceService';
import { useAppStore } from '@/src/store/useAppStore';

export function PortalRequestDetailPage() {
  const { id } = useParams<{ id: string }>();
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';

  const bundle = useMemo(() => {
    if (!currentUser || !id) return null;
    try {
      return maintenanceService.getTicketDetailBundle(currentUser, id);
    } catch {
      return null;
    }
  }, [currentUser, id, dataVersion]);

  const [lightboxDoc, setLightboxDoc] = useState<Document | null>(null);
  const [commentBody, setCommentBody] = useState('');
  const [commentPhotos, setCommentPhotos] = useState<MaintenanceFileInput[]>([]);
  const [ratingStars, setRatingStars] = useState(5);
  const [ratingComment, setRatingComment] = useState('');
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  if (!currentUser) return null;

  if (!bundle) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-4">
        <h1 className="text-xl font-display font-bold">Request Not Found</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          This maintenance request does not exist or belongs to another unit.
        </p>
        <Link to="/portal" className="inline-block px-4 py-2 text-sm rounded-lg brand-bg">
          Back to Portal
        </Link>
      </div>
    );
  }

  const {
    ticket,
    building,
    unit,
    vendor,
    activeJob,
    events,
    comments,
    ticketPhotos,
    jobDocuments,
    chargeInvoice,
  } = bundle;

  const activeJobDocs = activeJob ? jobDocuments[activeJob.id] ?? [] : [];
  const afterDocs = activeJob
    ? activeJobDocs.filter((d) => activeJob.afterPhotoIds.includes(d.id))
    : [];

  const handleCommentPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    try {
      const processed: MaintenanceFileInput[] = [];
      for (const f of files.slice(0, 3 - commentPhotos.length)) {
        processed.push(await compressMaintenancePhoto(f));
      }
      setCommentPhotos((prev) => [...prev, ...processed]);
    } catch (err) {
      addToast({
        title: 'Photo error',
        description: err instanceof Error ? err.message : 'Invalid photo.',
        variant: 'error',
      });
    }
  };

  const handlePostComment = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      maintenanceService.addComment(currentUser, ticket.id, {
        body: commentBody,
        visibility: 'PUBLIC',
        attachments: commentPhotos,
      });
      setCommentBody('');
      setCommentPhotos([]);
      bumpDataVersion();
    } catch (err) {
      addToast({
        title: 'Could not send message',
        description: err instanceof Error ? err.message : 'Message cannot be empty.',
        variant: 'error',
      });
    }
  };

  const handleConfirmFixed = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      maintenanceService.confirmAndCloseTicket(currentUser, ticket.id, {
        stars: ratingStars,
        comment: ratingComment,
      });
      bumpDataVersion();
      addToast({ title: 'Thank you! Request confirmed & rated.', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Unable to close request',
        description: err instanceof Error ? err.message : 'Please try again.',
        variant: 'error',
      });
    }
  };

  const canTenantCancel =
    ticket.status === 'NEW' ||
    ticket.status === 'TRIAGED' ||
    ticket.status === 'AWAITING_APPROVAL';

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            to="/portal"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Portal
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-display font-bold font-mono">{ticket.number}</h1>
            <TicketStatusBadge status={ticket.status} />
            <TicketUrgencyBadge urgency={ticket.urgency} />
            <SlaBadge
              breachedResponse={ticket.slaResponseBreached}
              breachedResolution={ticket.slaResolutionBreached}
              resolutionDeadline={ticket.slaResolutionDeadline}
              status={ticket.status}
            />
          </div>
          <p className="text-base font-semibold">{ticket.title}</p>
          <p className="text-xs text-slate-500">
            {building?.name ?? 'Building'} ·{' '}
            {unit ? `Unit ${unit.unitNumber}` : 'Common Area'} · {ticket.category}
          </p>
        </div>

        {canTenantCancel && (
          <button
            type="button"
            onClick={() => {
              setCancelReason('');
              setCancelOpen(true);
            }}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
          >
            Cancel Request
          </button>
        )}
      </div>

      {/* Confirm & Rate or Reopen Card when COMPLETED */}
      {ticket.status === 'COMPLETED' && (
        <section className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-display font-bold text-emerald-900 dark:text-emerald-200">
                Repair Marked Completed
              </h2>
              <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                Please confirm the issue is fixed and rate your service experience, or reopen if
                follow-up is needed.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setReopenReason('');
                setReopenOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-emerald-400 dark:border-emerald-700 bg-white dark:bg-slate-900"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Issue Persists · Reopen
            </button>
          </div>

          <form onSubmit={handleConfirmFixed} className="space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold">Rating:</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRatingStars(n)}
                  aria-label={`Rate ${n} stars`}
                  className="p-1"
                >
                  <Star
                    className={`w-5 h-5 ${
                      n <= ratingStars
                        ? 'text-amber-500 fill-amber-500'
                        : 'text-slate-300 dark:text-slate-600'
                    }`}
                  />
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={ratingComment}
                onChange={(e) => setRatingComment(e.target.value)}
                placeholder="Share optional feedback about the repair..."
                className="flex-1 min-w-[220px] px-3 py-2 text-sm rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-950"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg brand-bg"
              >
                <CheckCircle2 className="w-4 h-4" />
                Confirm Fixed &amp; Close
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Details & Dispatch Status */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <p className="text-sm whitespace-pre-line">{ticket.description}</p>
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div>
            <dt className="text-slate-500">Assigned Technician</dt>
            <dd className="font-semibold">{vendor?.companyName ?? 'Pending dispatch'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Scheduled Visit</dt>
            <dd className="font-semibold tabular-nums">
              {activeJob?.scheduledWindowStart ? (
                <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-300">
                  <CalendarClock className="w-3.5 h-3.5" />
                  {activeJob.scheduledWindowStart.slice(0, 16).replace('T', ' ')}
                </span>
              ) : (
                'Not scheduled yet'
              )}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Permission to Enter</dt>
            <dd className="font-semibold">{ticket.permissionToEnter ? 'Yes' : 'No'}</dd>
          </div>
        </dl>

        {chargeInvoice && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs flex flex-wrap items-center justify-between gap-2">
            <div>
              Tenant-caused repair charge:{' '}
              <span className="font-mono font-semibold">{chargeInvoice.number}</span> ·{' '}
              <span className="font-bold tabular-nums">
                {formatMoney(chargeInvoice.balanceMinor, currency, locale)}
              </span>{' '}
              due {chargeInvoice.dueDate}
            </div>
            <div className="flex items-center gap-2">
              <InvoiceStatusBadge status={chargeInvoice.status} />
              <Link to="/portal" className="underline font-semibold brand-text">
                Pay in Billing
              </Link>
            </div>
          </div>
        )}

        {(ticketPhotos.length > 0 || afterDocs.length > 0) && (
          <div className="flex flex-wrap gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            {[...ticketPhotos, ...afterDocs].map((doc) => (
              <button
                key={doc.id}
                type="button"
                onClick={() => setLightboxDoc(doc)}
                className="w-20 h-20 rounded-lg overflow-hidden border border-slate-200 dark:border-slate-700"
              >
                <img src={doc.dataUrl} alt={doc.name} className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Public Messages + Timeline */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-display font-semibold flex items-center gap-2">
            <MessageSquare className="w-4 h-4 brand-text" />
            Messages ({comments.length})
          </h2>
          <div className="space-y-2.5 max-h-72 overflow-y-auto">
            {comments.map((c) => (
              <div
                key={c.id}
                className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 text-xs"
              >
                <div className="flex items-center justify-between text-slate-500 mb-1">
                  <span className="font-semibold">{c.authorRole}</span>
                  <span className="tabular-nums">{c.createdAt.slice(0, 16).replace('T', ' ')}</span>
                </div>
                <p className="text-sm">{c.body}</p>
              </div>
            ))}
            {comments.length === 0 && (
              <p className="text-xs text-slate-500 text-center py-4">No messages yet.</p>
            )}
          </div>

          <form onSubmit={handlePostComment} className="space-y-2">
            <div className="flex gap-2">
              <input
                type="text"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Write a message to the maintenance team..."
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
              <button type="submit" className="px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg">
                Send
              </button>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Attach photo ({commentPhotos.length}/3)
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                onChange={(e) => void handleCommentPhoto(e)}
                className="hidden"
              />
            </label>
          </form>
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
          <h2 className="text-sm font-display font-semibold">Progress Updates</h2>
          <ol className="space-y-2.5 max-h-72 overflow-y-auto text-xs">
            {events.map((ev) => (
              <li
                key={ev.id}
                className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2 last:border-0"
              >
                <span className="font-medium">{ev.type.replace(/_/g, ' ')}</span>
                <span className="text-slate-400 tabular-nums">
                  {ev.createdAt.slice(0, 16).replace('T', ' ')}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {lightboxDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setLightboxDoc(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="max-w-3xl bg-white dark:bg-slate-900 rounded-xl p-4 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">{lightboxDoc.name}</span>
              <button
                type="button"
                onClick={() => setLightboxDoc(null)}
                aria-label="Close lightbox"
                className="p-1 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={lightboxDoc.dataUrl}
              alt={lightboxDoc.name}
              className="max-h-[75vh] w-auto mx-auto rounded-lg"
            />
          </div>
        </div>
      )}

      {reopenOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.reopenTicket(currentUser, ticket.id, reopenReason);
                setReopenOpen(false);
                bumpDataVersion();
                addToast({ title: 'Request reopened for follow-up', variant: 'info' });
              } catch (err) {
                addToast({
                  title: 'Cannot reopen',
                  description: err instanceof Error ? err.message : 'Reason required.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Reopen Request</h2>
            <textarea
              rows={3}
              required
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              placeholder="Explain what is still not working..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReopenOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-sm font-semibold rounded-lg brand-bg">
                Reopen Request
              </button>
            </div>
          </form>
        </div>
      )}

      {cancelOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                maintenanceService.cancelOrRejectTicket(
                  currentUser,
                  ticket.id,
                  'CANCELLED',
                  cancelReason
                );
                setCancelOpen(false);
                bumpDataVersion();
                addToast({ title: 'Request cancelled', variant: 'info' });
              } catch (err) {
                addToast({
                  title: 'Cannot cancel',
                  description: err instanceof Error ? err.message : 'Reason required.',
                  variant: 'error',
                });
              }
            }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 shadow-xl space-y-4"
          >
            <h2 className="text-lg font-display font-bold">Cancel Maintenance Request</h2>
            <textarea
              rows={3}
              required
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Reason for cancelling (e.g. resolved on its own)..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelOpen(false)}
                className="px-4 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700"
              >
                Back
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-semibold rounded-lg bg-red-600 text-white"
              >
                Confirm Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
