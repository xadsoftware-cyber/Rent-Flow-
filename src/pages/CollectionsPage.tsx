import React, { useMemo, useState } from 'react';
import {
  CheckCheck,
  CheckCircle2,
  Clock,
  Info,
  Mail,
  MessageSquare,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useT } from '@/src/i18n/translations';
import type {
  CollectionStage,
  LanguageCode,
  MessageChannel,
  MessageDraft,
} from '@/src/domain/types';
import { formatMoney } from '@/src/lib/money';
import { collectionService, type CollectionQueueItem } from '@/src/services/collectionService';
import { useAppStore } from '@/src/store/useAppStore';

function stageBadge(stage: CollectionStage): string {
  switch (stage) {
    case 'FINAL_NOTICE':
      return 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300 border-red-200 dark:border-red-900';
    case 'FIRM':
      return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200 dark:border-amber-900';
    default:
      return 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300 border-sky-200 dark:border-sky-900';
  }
}

export function CollectionsPage() {
  const currentUser = useAppStore((s) => s.currentUser);
  const currentOrganization = useAppStore((s) => s.currentOrganization);
  const useArabicIndicDigits = useAppStore((s) => s.useArabicIndicDigits);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);
  const { t } = useT();

  const [bulkChannel, setBulkChannel] = useState<MessageChannel>('EMAIL');
  const [selectedTenantChannel, setSelectedTenantChannel] = useState<
    Record<string, MessageChannel>
  >({});
  const [selectedTenantLang, setSelectedTenantLang] = useState<Record<string, LanguageCode>>({});
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editChannel, setEditChannel] = useState<MessageChannel>('EMAIL');
  const [editLang, setEditLang] = useState<LanguageCode>('en');
  const [busyId, setBusyId] = useState<string | null>(null);

  const queue: CollectionQueueItem[] = useMemo(
    () => (currentUser ? collectionService.getCollectionQueue(currentUser) : []),
    [currentUser, dataVersion]
  );

  const drafts: MessageDraft[] = useMemo(
    () => (currentUser ? collectionService.listDrafts(currentUser) : []),
    [currentUser, dataVersion]
  );

  const logs = useMemo(
    () => (currentUser ? collectionService.listMessageLogs(currentUser) : []),
    [currentUser, dataVersion]
  );

  if (!currentUser) return null;

  const currency = currentOrganization?.currency ?? 'AED';
  const locale = currentOrganization?.locale ?? 'en-AE';
  const draftPendingList = drafts.filter((d) => d.status === 'DRAFT');
  const activeDraft = drafts.find((d) => d.id === activeDraftId) ?? draftPendingList[0] ?? null;

  const loadDraftIntoEditor = (draft: MessageDraft) => {
    setActiveDraftId(draft.id);
    setEditSubject(draft.subject);
    setEditBody(draft.body);
    setEditChannel(draft.channel);
    setEditLang(draft.language);
  };

  const handleDraftForTenant = async (item: CollectionQueueItem) => {
    setBusyId(item.tenant.id);
    try {
      const channel = selectedTenantChannel[item.tenant.id] ?? item.preferredChannel;
      const language = selectedTenantLang[item.tenant.id] ?? item.preferredLanguage;
      const created = await collectionService.generateDraft(currentUser, {
        tenantId: item.tenant.id,
        channel,
        language,
      });
      bumpDataVersion();
      loadDraftIntoEditor(created);
      addToast({
        title:
          created.generatedBy === 'AI'
            ? 'AI reminder drafted'
            : 'Template reminder drafted (AI offline)',
        variant: created.generatedBy === 'AI' ? 'success' : 'warning',
      });
    } catch (err) {
      addToast({
        title: 'Unable to generate draft',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDraftAllFriendly = async () => {
    setBusyId('bulk_friendly');
    try {
      const created = await collectionService.draftAllFriendly(currentUser, bulkChannel);
      bumpDataVersion();
      if (created[0]) loadDraftIntoEditor(created[0]);
      addToast({
        title: `Drafted ${created.length} friendly reminder(s)`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Bulk draft failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveEdit = (draft: MessageDraft) => {
    try {
      const updated = collectionService.updateDraft(currentUser, draft.id, {
        subject: editSubject,
        body: editBody,
        channel: editChannel,
        language: editLang,
      });
      bumpDataVersion();
      loadDraftIntoEditor(updated);
      addToast({ title: 'Draft changes saved', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  const handleApproveAndQueue = (draft: MessageDraft) => {
    try {
      if (
        editSubject !== draft.subject ||
        editBody !== draft.body ||
        editChannel !== draft.channel ||
        editLang !== draft.language
      ) {
        collectionService.updateDraft(currentUser, draft.id, {
          subject: editSubject,
          body: editBody,
          channel: editChannel,
          language: editLang,
        });
      }
      const res = collectionService.approveAndQueueDraft(currentUser, draft.id);
      bumpDataVersion();
      setActiveDraftId(null);
      addToast({
        title: 'Message approved & queued',
        description: `Intended send: ${res.log.intendedSendAt.slice(0, 16).replace('T', ' ')}`,
        variant: 'success',
      });
    } catch (err) {
      addToast({
        title: 'Cannot queue draft',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  const handleApproveAllReviewed = () => {
    const ids = draftPendingList.map((d) => d.id);
    if (ids.length === 0) return;
    const res = collectionService.approveAllReviewed(currentUser, ids);
    bumpDataVersion();
    addToast({
      title: `Queued ${res.queued} reminder(s)`,
      description:
        res.skipped.length > 0 ? `${res.skipped.length} skipped (same-day limit)` : undefined,
      variant: 'success',
    });
  };

  const handleCancelDraft = (draftId: string) => {
    try {
      collectionService.cancelDraft(currentUser, draftId);
      bumpDataVersion();
      setActiveDraftId(null);
      addToast({ title: 'Draft cancelled', variant: 'info' });
    } catch (err) {
      addToast({
        title: 'Cannot cancel draft',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight flex items-center gap-2">
            <Mail className="w-6 h-6 brand-text" />
            {t('ai.collectionsTitle', 'Rent Collections Queue & Drafting')}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Review overdue tenant balances, generate EN/AR collection drafts, and approve into the
            delivery queue.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Bulk channel"
            value={bulkChannel}
            onChange={(e) => setBulkChannel(e.target.value as MessageChannel)}
            className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <option value="EMAIL">Email</option>
            <option value="WHATSAPP">WhatsApp</option>
            <option value="SMS">SMS</option>
          </select>
          <button
            type="button"
            disabled={busyId === 'bulk_friendly'}
            onClick={handleDraftAllFriendly}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5 brand-text" />
            Draft for all FRIENDLY
          </button>
          <button
            type="button"
            disabled={draftPendingList.length === 0}
            onClick={handleApproveAllReviewed}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg brand-bg disabled:opacity-50"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Approve &amp; Queue All ({draftPendingList.length})
          </button>
        </div>
      </div>

      {/* Explicit Step 6 Queued Notice */}
      <div className="p-3.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900 flex items-center gap-2.5 text-xs text-sky-900 dark:text-sky-200">
        <Info className="w-4 h-4 shrink-0" />
        <span>
          Approved messages move to <strong>QUEUED</strong> status and respect tenant quiet hours. No
          external Email, WhatsApp, or SMS delivery occurs in Step 6.
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Queue grouped by tenant */}
        <div className="lg:col-span-7 space-y-3">
          <h2 className="text-sm font-display font-semibold">
            Overdue Tenants ({queue.length})
          </h2>

          {queue.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-sm text-slate-500">
              All rent invoices in your scope are current.
            </div>
          ) : (
            queue.map((item) => {
              const ch = selectedTenantChannel[item.tenant.id] ?? item.preferredChannel;
              const lang = selectedTenantLang[item.tenant.id] ?? item.preferredLanguage;
              return (
                <div
                  key={item.tenant.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm">{item.tenant.fullName}</span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${stageBadge(item.stage)}`}
                        >
                          {item.stage}
                        </span>
                        {item.alreadyQueuedToday && (
                          <span className="px-2 py-0.5 text-[11px] font-medium rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                            Queued Today
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {item.buildingNames.join(', ')} · Unit(s) {item.unitNumbers.join(', ')} ·{' '}
                        <span className="tabular-nums">{item.maxDaysOverdue}d overdue</span>
                      </p>
                    </div>
                    <div className="text-end">
                      <p className="text-base font-display font-bold tabular-nums text-red-600 dark:text-red-400">
                        <bdi dir="ltr">
                          {formatMoney(item.totalOverdueMinor, currency, locale, useArabicIndicDigits)}
                        </bdi>
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {item.overdueInvoices.length} invoice(s) · due{' '}
                        <bdi dir="ltr">{item.oldestDueDate}</bdi>
                      </p>
                    </div>
                  </div>

                  {/* Payment history + optional 3-part plan */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 rounded-lg p-2.5">
                    <span>
                      Settled history: {item.paymentHistory.onTimeCount}/
                      {item.paymentHistory.totalSettled} on time{' '}
                      {item.paymentHistory.hasGoodHistory ? '(Good history)' : ''}
                    </span>
                    {item.paymentPlan && (
                      <span className="font-medium brand-text">
                        3-Part Plan Suggested
                      </span>
                    )}
                  </div>

                  {/* Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Channel for ${item.tenant.fullName}`}
                        value={ch}
                        onChange={(e) =>
                          setSelectedTenantChannel((p) => ({
                            ...p,
                            [item.tenant.id]: e.target.value as MessageChannel,
                          }))
                        }
                        className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="EMAIL">Email</option>
                        <option value="WHATSAPP">WhatsApp</option>
                        <option value="SMS">SMS</option>
                      </select>
                      <select
                        aria-label={`Language for ${item.tenant.fullName}`}
                        value={lang}
                        onChange={(e) =>
                          setSelectedTenantLang((p) => ({
                            ...p,
                            [item.tenant.id]: e.target.value as LanguageCode,
                          }))
                        }
                        className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      >
                        <option value="en">EN</option>
                        <option value="ar">AR</option>
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      {item.latestDraft && item.latestDraft.status === 'DRAFT' && (
                        <button
                          type="button"
                          onClick={() => loadDraftIntoEditor(item.latestDraft!)}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Edit Open Draft
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === item.tenant.id}
                        onClick={() => void handleDraftForTenant(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg brand-bg disabled:opacity-50"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        {busyId === item.tenant.id ? 'Drafting...' : 'Draft'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right: Draft Editor & Queue Log */}
        <div className="lg:col-span-5 space-y-5">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-semibold">Draft Review &amp; Approval</h2>
              {draftPendingList.length > 0 && (
                <select
                  aria-label="Select draft"
                  value={activeDraft?.id ?? ''}
                  onChange={(e) => {
                    const found = drafts.find((d) => d.id === e.target.value);
                    if (found) loadDraftIntoEditor(found);
                  }}
                  className="px-2 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 max-w-[180px]"
                >
                  {draftPendingList.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.stage} · {d.channel} ({d.language.toUpperCase()})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {activeDraft ? (
              <div className="space-y-3">
                {activeDraft.generatedBy === 'TEMPLATE' && (
                  <p className="text-xs px-2.5 py-1.5 rounded bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200">
                    AI offline, using deterministic template
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <select
                    aria-label="Draft channel"
                    value={editChannel}
                    onChange={(e) => setEditChannel(e.target.value as MessageChannel)}
                    className="px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="EMAIL">Email</option>
                    <option value="WHATSAPP">WhatsApp</option>
                    <option value="SMS">SMS (max 160 chars)</option>
                  </select>
                  <select
                    aria-label="Draft language"
                    value={editLang}
                    onChange={(e) => setEditLang(e.target.value as LanguageCode)}
                    className="px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  >
                    <option value="en">English</option>
                    <option value="ar">العربية</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="draft-subject" className="block text-xs font-medium mb-1">
                    Subject
                  </label>
                  <input
                    id="draft-subject"
                    dir={editLang === 'ar' ? 'rtl' : 'ltr'}
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="draft-body" className="text-xs font-medium">
                      Message Body
                    </label>
                    {editChannel === 'SMS' && (
                      <span
                        className={`text-[11px] tabular-nums ${
                          editBody.length > 160 ? 'text-red-600 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {editBody.length}/160
                      </span>
                    )}
                  </div>
                  <textarea
                    id="draft-body"
                    rows={6}
                    dir={editLang === 'ar' ? 'rtl' : 'ltr'}
                    value={editBody}
                    onChange={(e) => setEditBody(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => handleCancelDraft(activeDraft.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Cancel Draft
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSaveEdit(activeDraft)}
                      className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Save Edits
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApproveAndQueue(activeDraft)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg brand-bg"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Approve &amp; Queue
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-6 text-center">
                Select or generate a draft on the left to review, edit, and queue.
              </p>
            )}
          </div>

          {/* Queue Log */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-display font-semibold flex items-center gap-2">
              <Clock className="w-4 h-4 brand-text" />
              Queued Messages ({logs.length})
            </h2>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {logs.map((l) => (
                <div
                  key={l.id}
                  className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold truncate">{l.subject}</span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 shrink-0">
                      <CheckCircle2 className="w-3 h-3" /> {l.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {l.channel} · {l.language.toUpperCase()} · Intended:{' '}
                    <bdi dir="ltr">{l.intendedSendAt.slice(0, 16).replace('T', ' ')}</bdi>
                  </p>
                  <p className="text-[10px] font-mono text-slate-400 truncate">
                    <bdi dir="ltr">{l.idempotencyKey}</bdi>
                  </p>
                </div>
              ))}
              {logs.length === 0 && (
                <p className="text-xs text-slate-500 text-center py-4">
                  No collection messages queued yet.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
