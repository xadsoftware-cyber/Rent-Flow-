/**
 * Global Zustand UI & session state store.
 * Bridges React UI components with RentFlow services without leaking storage access.
 */
import { create } from 'zustand';
import type { LanguageCode, Organization, User } from '@/src/domain/types';
import { applyBrandColor, applyColorMode } from '@/src/lib/theme';
import { resetSeedDatabase } from '@/src/repositories/seedData';
import {
  readArabicDigitsPreference,
  readLanguagePreference,
  readThemePreference,
  writeArabicDigitsPreference,
  writeLanguagePreference,
  writeThemePreference,
} from '@/src/repositories/storageEngine';
import { authService } from '@/src/services/authService';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
}

function applyDocumentLanguageDirection(lang: LanguageCode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
}

interface AppState {
  initialized: boolean;
  currentUser: User | null;
  currentOrganization: Organization | null;
  sessionError: string | null;
  themeMode: 'light' | 'dark';
  language: LanguageCode;
  useArabicIndicDigits: boolean;
  sidebarCollapsed: boolean;
  dataVersion: number;
  toasts: ToastMessage[];

  hydrate: () => void;
  login: (email: string, password: string) => void;
  setSessionFromAuth: (user: User, organization: Organization | null) => void;
  logout: () => void;
  resetDemoData: () => void;
  refreshOrganization: () => void;
  bumpDataVersion: () => void;
  toggleTheme: () => void;
  setLanguage: (lang: LanguageCode) => void;
  setArabicIndicDigits: (enabled: boolean) => void;
  toggleSidebar: () => void;
  addToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  clearSessionError: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  currentUser: null,
  currentOrganization: null,
  sessionError: null,
  themeMode: 'light',
  language: 'en',
  useArabicIndicDigits: false,
  sidebarCollapsed: false,
  dataVersion: 0,
  toasts: [],

  hydrate: () => {
    const themeMode = readThemePreference();
    applyColorMode(themeMode);

    const storedLang = readLanguagePreference();
    const useArabicIndicDigits = readArabicDigitsPreference();

    const { session, error } = authService.hydrateSession();
    applyBrandColor(session?.organization?.brandColor);

    const activeLang: LanguageCode =
      session?.user?.language ?? session?.organization?.defaultLanguage ?? storedLang ?? 'en';
    applyDocumentLanguageDirection(activeLang);
    writeLanguagePreference(activeLang);

    set({
      initialized: true,
      themeMode,
      language: activeLang,
      useArabicIndicDigits,
      currentUser: session?.user ?? null,
      currentOrganization: session?.organization ?? null,
      sessionError: error,
    });
  },

  login: (email: string, password: string) => {
    const { user, organization } = authService.login(email, password);
    applyBrandColor(organization?.brandColor);
    const activeLang: LanguageCode =
      user.language ?? organization?.defaultLanguage ?? get().language ?? 'en';
    applyDocumentLanguageDirection(activeLang);
    writeLanguagePreference(activeLang);
    set((state) => ({
      currentUser: user,
      currentOrganization: organization,
      language: activeLang,
      sessionError: null,
      dataVersion: state.dataVersion + 1,
    }));
  },

  setSessionFromAuth: (user: User, organization: Organization | null) => {
    applyBrandColor(organization?.brandColor);
    const activeLang: LanguageCode =
      user.language ?? organization?.defaultLanguage ?? get().language ?? 'en';
    applyDocumentLanguageDirection(activeLang);
    writeLanguagePreference(activeLang);
    set((state) => ({
      currentUser: user,
      currentOrganization: organization,
      language: activeLang,
      sessionError: null,
      dataVersion: state.dataVersion + 1,
    }));
  },

  logout: () => {
    authService.logout();
    applyBrandColor(undefined);
    set({
      currentUser: null,
      currentOrganization: null,
      sessionError: null,
    });
  },

  resetDemoData: () => {
    resetSeedDatabase();
    applyBrandColor(undefined);
    applyDocumentLanguageDirection('en');
    writeLanguagePreference('en');
    set((state) => ({
      currentUser: null,
      currentOrganization: null,
      language: 'en',
      sessionError: null,
      dataVersion: state.dataVersion + 1,
    }));
    get().addToast({
      title: 'Demo data restored',
      description: 'All organizations, buildings, units, and logs were reset to seed state.',
      variant: 'success',
    });
  },

  refreshOrganization: () => {
    const { session } = authService.hydrateSession();
    applyBrandColor(session?.organization?.brandColor);
    set((state) => ({
      currentUser: session?.user ?? state.currentUser,
      currentOrganization: session?.organization ?? null,
      dataVersion: state.dataVersion + 1,
    }));
  },

  bumpDataVersion: () => {
    set((state) => ({ dataVersion: state.dataVersion + 1 }));
  },

  toggleTheme: () => {
    const next = get().themeMode === 'dark' ? 'light' : 'dark';
    applyColorMode(next);
    writeThemePreference(next);
    set({ themeMode: next });
  },

  setLanguage: (lang: LanguageCode) => {
    const clean: LanguageCode = lang === 'ar' ? 'ar' : 'en';
    applyDocumentLanguageDirection(clean);
    writeLanguagePreference(clean);
    const user = get().currentUser;
    let nextUser = user;
    if (user && user.language !== clean) {
      try {
        nextUser = authService.updateUserLocalePreferences(user, { language: clean });
      } catch {
        nextUser = { ...user, language: clean };
      }
    }
    set((state) => ({
      language: clean,
      currentUser: nextUser,
      dataVersion: state.dataVersion + 1,
    }));
  },

  setArabicIndicDigits: (enabled: boolean) => {
    writeArabicDigitsPreference(enabled);
    set((state) => ({
      useArabicIndicDigits: enabled,
      dataVersion: state.dataVersion + 1,
    }));
  },

  toggleSidebar: () => {
    set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed }));
  },

  addToast: (toast) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((state) => ({ toasts: [...state.toasts, { ...toast, id }] }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 4500);
  },

  dismissToast: (id) => {
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },

  clearSessionError: () => {
    set({ sessionError: null });
  },
}));
