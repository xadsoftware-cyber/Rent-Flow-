/**
 * Global Zustand UI & session state store.
 * Bridges React UI components with RentFlow services without leaking storage access.
 */
import { create } from 'zustand';
import type { Organization, User } from '@/src/domain/types';
import { applyBrandColor, applyColorMode } from '@/src/lib/theme';
import { resetSeedDatabase } from '@/src/repositories/seedData';
import { readThemePreference, writeThemePreference } from '@/src/repositories/storageEngine';
import { authService } from '@/src/services/authService';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
}

interface AppState {
  initialized: boolean;
  currentUser: User | null;
  currentOrganization: Organization | null;
  sessionError: string | null;
  themeMode: 'light' | 'dark';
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
  sidebarCollapsed: false,
  dataVersion: 0,
  toasts: [],

  hydrate: () => {
    const themeMode = readThemePreference();
    applyColorMode(themeMode);

    const { session, error } = authService.hydrateSession();
    applyBrandColor(session?.organization?.brandColor);

    set({
      initialized: true,
      themeMode,
      currentUser: session?.user ?? null,
      currentOrganization: session?.organization ?? null,
      sessionError: error,
    });
  },

  login: (email: string, password: string) => {
    const { user, organization } = authService.login(email, password);
    applyBrandColor(organization?.brandColor);
    set((state) => ({
      currentUser: user,
      currentOrganization: organization,
      sessionError: null,
      dataVersion: state.dataVersion + 1,
    }));
  },

  setSessionFromAuth: (user: User, organization: Organization | null) => {
    applyBrandColor(organization?.brandColor);
    set((state) => ({
      currentUser: user,
      currentOrganization: organization,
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
    set((state) => ({
      currentUser: null,
      currentOrganization: null,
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
