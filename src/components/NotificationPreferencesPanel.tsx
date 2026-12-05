import React, { useEffect, useState } from 'react';
import { Bell, Save } from 'lucide-react';
import type {
  NotificationChannels,
  NotificationPreference,
  NotificationProfileType,
} from '@/src/domain/types';
import { notificationService } from '@/src/services/notificationService';
import { useAppStore } from '@/src/store/useAppStore';

interface NotificationPreferencesPanelProps {
  profileType: NotificationProfileType;
  profileId: string;
  initialPreference: NotificationPreference;
}

export function NotificationPreferencesPanel({
  profileType,
  profileId,
  initialPreference,
}: NotificationPreferencesPanelProps) {
  const currentUser = useAppStore((s) => s.currentUser);
  const bumpDataVersion = useAppStore((s) => s.bumpDataVersion);
  const addToast = useAppStore((s) => s.addToast);

  const [channels, setChannels] = useState<NotificationChannels>(initialPreference.channels);
  const [language, setLanguage] = useState<'en' | 'ar'>(initialPreference.language);
  const [quietHoursStart, setQuietHoursStart] = useState(initialPreference.quietHoursStart);
  const [quietHoursEnd, setQuietHoursEnd] = useState(initialPreference.quietHoursEnd);

  useEffect(() => {
    setChannels(initialPreference.channels);
    setLanguage(initialPreference.language);
    setQuietHoursStart(initialPreference.quietHoursStart);
    setQuietHoursEnd(initialPreference.quietHoursEnd);
  }, [initialPreference]);

  if (!currentUser) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      notificationService.savePreference(currentUser, {
        profileType,
        profileId,
        channels,
        language,
        quietHoursStart,
        quietHoursEnd,
      });
      bumpDataVersion();
      addToast({ title: 'Notification preferences saved', variant: 'success' });
    } catch (err) {
      addToast({
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to save preferences.',
        variant: 'error',
      });
    }
  };

  const toggleChannel = (key: keyof NotificationChannels) => {
    setChannels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <form
      onSubmit={handleSave}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Bell className="w-4 h-4 text-slate-500" />
          <div>
            <h2 className="text-base font-display font-semibold">Notification Preferences</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Delivery channels, preferred language, and quiet hours
            </p>
          </div>
        </div>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg brand-bg"
        >
          <Save className="w-3.5 h-3.5" />
          Save Preferences
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Channels
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            {(
              [
                { key: 'email', label: 'Email' },
                { key: 'whatsapp', label: 'WhatsApp' },
                { key: 'sms', label: 'SMS' },
                { key: 'inApp', label: 'In-App Bell' },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-sm cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <input
                  type="checkbox"
                  checked={channels[item.key]}
                  onChange={() => toggleChannel(item.key)}
                  className="h-4 w-4 accent-[var(--brand-primary)]"
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor={`pref-lang-${profileId}`}
              className="block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5"
            >
              Language
            </label>
            <select
              id={`pref-lang-${profileId}`}
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'en' | 'ar')}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="en">English (EN)</option>
              <option value="ar">Arabic (AR)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor={`pref-qstart-${profileId}`}
              className="block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5"
            >
              Quiet From
            </label>
            <input
              id={`pref-qstart-${profileId}`}
              type="time"
              value={quietHoursStart}
              onChange={(e) => setQuietHoursStart(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>

          <div>
            <label
              htmlFor={`pref-qend-${profileId}`}
              className="block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1.5"
            >
              Quiet Until
            </label>
            <input
              id={`pref-qend-${profileId}`}
              type="time"
              value={quietHoursEnd}
              onChange={(e) => setQuietHoursEnd(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 tabular-nums"
            />
          </div>
        </div>
      </div>
    </form>
  );
}
