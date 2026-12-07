import React, { useMemo, useState } from 'react';
import {
  Bot,
  ExternalLink,
  MessageCircle,
  Send,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { aiService } from '@/src/services/aiService';
import { assistantService } from '@/src/services/assistantService';
import { useAppStore } from '@/src/store/useAppStore';

export function AssistantWidget() {
  const currentUser = useAppStore((s) => s.currentUser);
  const language = useAppStore((s) => s.language);
  const dataVersion = useAppStore((s) => s.dataVersion);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [ratedMessages, setRatedMessages] = useState<Record<string, 'UP' | 'DOWN'>>({});

  const isEligible = currentUser?.role === 'TENANT' || currentUser?.role === 'OWNER';

  const thread = useMemo(() => {
    if (!currentUser || !isEligible) return null;
    try {
      return assistantService.getOrCreateConversation(currentUser);
    } catch {
      return null;
    }
  }, [currentUser, isEligible, dataVersion]);

  if (!currentUser || !isEligible || !thread) {
    return null;
  }

  const isAr = language === 'ar';

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = input.trim();
    if (!clean || sending) return;
    setSending(true);
    try {
      await assistantService.sendMessage(currentUser, clean);
      setInput('');
      bumpDataVersion();
    } catch (err) {
      addToast({
        title: isAr ? 'تعذر إرسال الرسالة' : 'Could not send message',
        description: err instanceof Error ? err.message : undefined,
        variant: 'error',
      });
    } finally {
      setSending(false);
    }
  };

  const handleClear = () => {
    assistantService.clearConversation(currentUser, thread.conversation.id);
    bumpDataVersion();
    addToast({
      title: isAr ? 'تم مسح المحادثة' : 'Conversation cleared',
      variant: 'info',
    });
  };

  const handleFeedback = (msgId: string, rating: 'UP' | 'DOWN', msgLang: 'en' | 'ar') => {
    aiService.recordFeedback(currentUser, {
      feature: 'assistant',
      targetId: msgId,
      rating,
      language: msgLang,
    });
    setRatedMessages((p) => ({ ...p, [msgId]: rating }));
    addToast({
      title: isAr ? 'شكراً لملاحظتك' : 'Feedback recorded',
      variant: 'success',
    });
  };

  return (
    <div className="no-print fixed bottom-18 lg:bottom-6 end-4 lg:end-6 z-40">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={isAr ? 'فتح مساعد البوابة' : 'Open Portal Assistant'}
          className="inline-flex items-center gap-2 px-4 py-3 rounded-full shadow-lg brand-bg text-sm font-semibold"
        >
          <MessageCircle className="w-4 h-4" />
          <span>{isAr ? 'مساعد البوابة' : 'Portal Assistant'}</span>
        </button>
      ) : (
        <div
          role="dialog"
          aria-label={isAr ? 'مساعد البوابة الذكي' : 'Portal Read-Only Assistant'}
          className="w-[92vw] max-w-md h-[520px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950">
            <div className="flex items-center gap-2 min-w-0">
              <Bot className="w-4 h-4 brand-text shrink-0" />
              <span className="text-sm font-display font-semibold truncate">
                {isAr
                  ? currentUser.role === 'TENANT'
                    ? 'مساعد المستأجر'
                    : 'مساعد المالك'
                  : currentUser.role === 'TENANT'
                    ? 'Tenant Assistant'
                    : 'Owner Assistant'}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleClear}
                aria-label={isAr ? 'مسح المحادثة' : 'Clear conversation'}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Disclaimer Banner */}
          <div className="px-3 py-2 bg-amber-50 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900 text-[11px] text-amber-900 dark:text-amber-200">
            {isAr
              ? 'مساعد للقراءة فقط — يرجى مراجعة الأرقام والتواريخ الرسمية في البوابة.'
              : 'Read-only assistant — verify figures and dates against official portal records.'}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {thread.messages.length === 0 && (
              <div className="text-xs text-slate-500 dark:text-slate-400 space-y-2 py-4">
                <p>
                  {isAr
                    ? 'اسألني بالعربية أو الإنجليزية عن رصيدك أو عقدك أو طلبات الصيانة.'
                    : 'Ask in English or Arabic about your balance, lease, statements, or maintenance requests.'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(currentUser.role === 'TENANT'
                    ? [
                        isAr ? 'ما هو رصيدي المستحق؟' : 'What is my open balance?',
                        isAr ? 'متى ينتهي عقدي؟' : 'When does my lease end?',
                        'Report leaking sink in bathroom',
                      ]
                    : [
                        isAr ? 'ما هي كشوف حسابي؟' : 'Show my latest statement',
                        isAr ? 'هل توجد موافقات معلقة؟' : 'Any pending maintenance approvals?',
                      ]
                  ).map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setInput(suggestion)}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-[11px]"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {thread.messages.map((m) => {
              const isUser = m.sender === 'USER';
              const rated = ratedMessages[m.id];
              return (
                <div
                  key={m.id}
                  dir={m.language === 'ar' ? 'rtl' : 'ltr'}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl px-3 py-2 text-xs whitespace-pre-line ${
                      isUser
                        ? 'brand-bg'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {!isUser && m.source === 'RULES' && (
                      <span className="inline-block mb-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200">
                        AI offline, using rules
                      </span>
                    )}
                    <p>{m.text}</p>

                    {!isUser && m.actionLinks && m.actionLinks.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-slate-200 dark:border-slate-700 flex flex-wrap gap-1.5">
                        {m.actionLinks.map((lnk, idx) => (
                          <button
                            key={`${lnk.to}-${idx}`}
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              if (lnk.prefillState) {
                                navigate(lnk.to, { state: { prefillDraft: lnk.prefillState } });
                              } else {
                                navigate(lnk.to);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-medium brand-text hover:underline"
                          >
                            {lnk.label}
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {!isUser && (
                    <div className="flex items-center gap-1 mt-1 px-1">
                      <button
                        type="button"
                        onClick={() => handleFeedback(m.id, 'UP', m.language)}
                        aria-label="Thumbs up"
                        className={`p-1 rounded ${
                          rated === 'UP' ? 'text-emerald-600' : 'text-slate-400 hover:text-slate-600'
                        }`}
                      >
                        <ThumbsUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleFeedback(m.id, 'DOWN', m.language)}
                        aria-label="Thumbs down"
                        className={`p-1 rounded ${
                          rated === 'DOWN' ? 'text-red-600' : 'text-slate-400 hover:text-slate-600'
                        }`}
                      >
                        <ThumbsDown className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Input */}
          <form
            onSubmit={handleSend}
            className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder={isAr ? 'اكتب سؤالك هنا...' : 'Ask about your account...'}
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 brand-ring"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label={isAr ? 'إرسال' : 'Send'}
              className="p-2 rounded-lg brand-bg disabled:opacity-50"
            >
              <Send className="w-4 h-4 rtl:rotate-180" />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
