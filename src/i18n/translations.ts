import type { LanguageCode } from '@/src/domain/types';
import { useAppStore } from '@/src/store/useAppStore';

export type SupportedLanguage = LanguageCode;

const EN_DICT: Record<string, string> = {
  'app.name': 'RentFlow',
  'nav.organizations': 'Organizations',
  'nav.dashboard': 'Dashboard',
  'nav.buildings': 'Buildings',
  'nav.units': 'Units',
  'nav.leases': 'Leases',
  'nav.leaseExtraction': 'Lease Extractor',
  'nav.maintenance': 'Maintenance',
  'nav.recurringMaintenance': 'Preventive Maint.',
  'nav.invoices': 'Invoices',
  'nav.payments': 'Payments',
  'nav.cheques': 'Cheques',
  'nav.collections': 'Collections',
  'nav.insights': 'Insights',
  'nav.ledger': 'General Ledger',
  'nav.trialBalance': 'Trial Balance',
  'nav.maintenanceCosts': 'Maint. Costs',
  'nav.statements': 'Owner Statements',
  'nav.payouts': 'Owner Payouts',
  'nav.reports': 'Reports',
  'nav.periods': 'Periods',
  'nav.integrity': 'Integrity Checks',
  'nav.accountingExport': 'Accounting Export',
  'nav.tenants': 'Tenants',
  'nav.owners': 'Owners',
  'nav.vendors': 'Vendors',
  'nav.portal': 'Portal',
  'nav.reportIssue': 'Report Issue',
  'nav.orgSettings': 'Organization',
  'nav.billingSettings': 'Billing Rules',
  'nav.aiSettings': 'AI Settings',
  'nav.users': 'Team & Users',
  'nav.customFields': 'Custom Fields',
  'nav.dataExport': 'Data Backup',
  'nav.auditLog': 'Audit Log',
  'nav.eventLog': 'Event Log',
  'nav.scheduler': 'Scheduler',
  'nav.docs': 'Documentation',

  'shell.home': 'Home',
  'shell.details': 'Details',
  'shell.signOut': 'Sign out',
  'shell.more': 'More',
  'shell.searchPlaceholder': 'Search buildings & units...',
  'shell.notifications': 'Notifications',
  'shell.unread': 'unread',
  'shell.markAllRead': 'Mark all read',
  'shell.caughtUp': 'You are all caught up.',
  'shell.buildings': 'Buildings',
  'shell.units': 'Units',
  'shell.noSearchResults': 'No buildings or units match',
  'shell.arabicDigits': 'Arabic-Indic numerals',

  'common.save': 'Save Changes',
  'common.cancel': 'Cancel',
  'common.archive': 'Archive',
  'common.restore': 'Restore',
  'common.delete': 'Delete',
  'common.search': 'Search',
  'common.exportCsv': 'Export CSV',
  'common.printSavePdf': 'Print / Save PDF',
  'common.close': 'Close',
  'common.loading': 'Loading RentFlow...',

  'login.title': 'Sign in to RentFlow',
  'login.subtitle': 'Multi-tenant property operations for real estate agencies.',
  'login.emailLabel': 'Work email',
  'login.passwordLabel': 'Password',
  'login.forgotPassword': 'Forgot password?',
  'login.signIn': 'Sign in',
  'login.demoPassword': 'Demo password: Password123!',
  'login.resetDemo': 'Reset demo data',
  'login.demoTitle': 'Demo Accounts & Role Switcher',
  'login.demoSubtitle': 'One-click sign in to verify tenant isolation, manager building scoping, and role permissions.',

  'dashboard.title': 'Portfolio Overview',
  'dashboard.insightsTitle': 'Actionable Insights',
  'dashboard.viewAllInsights': 'View All Insights',
  'dashboard.noInsights': 'No active operational anomalies detected.',

  'leases.title': 'Leases & Contracts',
  'leases.newLease': 'New Lease',
  'leases.extractFromDocument': 'Extract from Document',
  'leases.backToList': 'Back to Leases',

  'ai.settingsTitle': 'AI Controls, Governance & Diagnostics',
  'ai.settingsSaved': 'AI settings updated',
  'ai.testConnection': 'Test Connection',
  'ai.openLeaseExtractor': 'Lease Extractor',
  'ai.leaseExtractionTitle': 'Extract Lease from Document',
  'ai.collectionsTitle': 'Rent Collections Queue & Drafting',
  'ai.insightsTitle': 'Operational Insights & Anomaly Detectors',
  'ai.offlineRulesBadge': 'AI offline, using rules',
  'ai.statusLive': 'AI: Gemini Live',
  'ai.statusRules': 'AI: Rules Fallback',
  'ai.statusDisabled': 'AI: Disabled',

  'narrative.title': 'Owner Monthly Summary',
  'narrative.generate': 'Generate Summary',
  'narrative.save': 'Save Narrative',
  'narrative.disclaimer': 'Prepared with AI assistance — verify figures against statement lines.',
  'narrative.lockedHint': 'Finalized statements lock the narrative inside the SHA-256 snapshot.',
  'narrative.emptyDraft': 'Generate an automated monthly summary or write notes before finalizing this draft statement.',

  'billing.collectionPolicyTitle': 'AI Collection Escalation Policy',
  'billing.collectionFriendlyDays': 'Friendly Reminder (Days After Due)',
  'billing.collectionFirmDays': 'Firm Reminder (Days After Due)',
  'billing.collectionFinalDays': 'Final Notice (Days After Due)',
  'billing.collectionCooldownDays': 'Message Cooldown (Days)',

  'org.defaultLanguage': 'Default Agency Language',
  'portal.aiConsentTitle': 'AI Privacy & Assistant Preferences',
  'portal.aiPersonalizationLabel': 'Allow personalized AI summaries & assistant responses using my tenancy/ownership context',
  'portal.aiShareImagesLabel': 'Allow maintenance photos to be analyzed for automated triage',
};

const AR_DICT: Record<string, string> = {
  'app.name': 'RentFlow',
  'nav.organizations': 'المؤسسات',
  'nav.dashboard': 'لوحة التحكم',
  'nav.buildings': 'المباني',
  'nav.units': 'الوحدات',
  'nav.leases': 'عقود الإيجار',
  'nav.leaseExtraction': 'استخراج العقد',
  'nav.maintenance': 'الصيانة',
  'nav.recurringMaintenance': 'الصيانة الوقائية',
  'nav.invoices': 'الفواتير',
  'nav.payments': 'المدفوعات',
  'nav.cheques': 'سجل الشيكات',
  'nav.collections': 'التحصيل',
  'nav.insights': 'التنبيهات الذكية',
  'nav.ledger': 'دفتر الأستاذ العام',
  'nav.trialBalance': 'ميزان المراجعة',
  'nav.maintenanceCosts': 'تكاليف الصيانة',
  'nav.statements': 'كشوف الملاك',
  'nav.payouts': 'دفعات الملاك',
  'nav.reports': 'التقارير',
  'nav.periods': 'الفترات المحاسبية',
  'nav.integrity': 'فحوصات السلامة',
  'nav.accountingExport': 'تصدير المحاسبة',
  'nav.tenants': 'المستأجرون',
  'nav.owners': 'الملاك',
  'nav.vendors': 'الموردون',
  'nav.portal': 'البوابة',
  'nav.reportIssue': 'الإبلاغ عن مشكلة',
  'nav.orgSettings': 'إعدادات المؤسسة',
  'nav.billingSettings': 'قواعد الفوترة',
  'nav.aiSettings': 'إعدادات الذكاء الاصطناعي',
  'nav.users': 'الفريق والمستخدمون',
  'nav.customFields': 'الحقول المخصصة',
  'nav.dataExport': 'النسخ الاحتياطي',
  'nav.auditLog': 'سجل التدقيق',
  'nav.eventLog': 'سجل الأحداث',
  'nav.scheduler': 'المجدول',
  'nav.docs': 'التوثيق',

  'shell.home': 'الرئيسية',
  'shell.details': 'التفاصيل',
  'shell.signOut': 'تسجيل الخروج',
  'shell.more': 'المزيد',
  'shell.searchPlaceholder': 'ابحث في المباني والوحدات...',
  'shell.notifications': 'الإشعارات',
  'shell.unread': 'غير مقروء',
  'shell.markAllRead': 'تحديد الكل كمقروء',
  'shell.caughtUp': 'لا توجد إشعارات جديدة.',
  'shell.buildings': 'المباني',
  'shell.units': 'الوحدات',
  'shell.noSearchResults': 'لا توجد مباني أو وحدات مطابقة لـ',
  'shell.arabicDigits': 'الأرقام العربية الهندية',

  'common.save': 'حفظ التغييرات',
  'common.cancel': 'إلغاء',
  'common.archive': 'أرشفة',
  'common.restore': 'استعادة',
  'common.delete': 'حذف',
  'common.search': 'بحث',
  'common.exportCsv': 'تصدير CSV',
  'common.printSavePdf': 'طباعة / حفظ PDF',
  'common.close': 'إغلاق',
  'common.loading': 'جارٍ تحميل RentFlow...',

  'login.title': 'تسجيل الدخول إلى RentFlow',
  'login.subtitle': 'إدارة العقارات متعددة المؤسسات للوكالات العقارية.',
  'login.emailLabel': 'البريد الإلكتروني للعمل',
  'login.passwordLabel': 'كلمة المرور',
  'login.forgotPassword': 'نسيت كلمة المرور؟',
  'login.signIn': 'تسجيل الدخول',
  'login.demoPassword': 'كلمة المرور التجريبية: Password123!',
  'login.resetDemo': 'إعادة ضبط البيانات التجريبية',
  'login.demoTitle': 'الحسابات التجريبية ومبدّل الأدوار',
  'login.demoSubtitle': 'تسجيل دخول بنقرة واحدة للتحقق من عزل المستأجرين وصلاحيات الأدوار.',

  'dashboard.title': 'نظرة عامة على المحفظة',
  'dashboard.insightsTitle': 'تنبيهات وتوصيات تشغيلية',
  'dashboard.viewAllInsights': 'عرض كل التنبيهات',
  'dashboard.noInsights': 'لم يتم رصد أي حالات شاذة حالياً.',

  'leases.title': 'عقود الإيجار',
  'leases.newLease': 'عقد جديد',
  'leases.extractFromDocument': 'استخراج من مستند',
  'leases.backToList': 'العودة إلى العقود',

  'ai.settingsTitle': 'ضوابط وحوكمة وتشخيص الذكاء الاصطناعي',
  'ai.settingsSaved': 'تم تحديث إعدادات الذكاء الاصطناعي',
  'ai.testConnection': 'اختبار الاتصال',
  'ai.openLeaseExtractor': 'مستخرج العقود',
  'ai.leaseExtractionTitle': 'استخراج عقد إيجار من مستند',
  'ai.collectionsTitle': 'قائمة التحصيل وصياغة التذكيرات',
  'ai.insightsTitle': 'الرؤى التشغيلية وكواشف الحالات الشاذة',
  'ai.offlineRulesBadge': 'الذكاء الاصطناعي غير متصل — استخدام القواعد',
  'ai.statusLive': 'الذكاء: Gemini متصل',
  'ai.statusRules': 'الذكاء: وضع القواعد',
  'ai.statusDisabled': 'الذكاء: معطل',

  'narrative.title': 'ملخص المالك الشهري',
  'narrative.generate': 'توليد الملخص',
  'narrative.save': 'حفظ الملخص',
  'narrative.disclaimer': 'تم الإعداد بمساعدة الذكاء الاصطناعي — يرجى التحقق من الأرقام مقابل بنود الكشف.',
  'narrative.lockedHint': 'يتم قفل الملخص نهائياً ضمن بصمة SHA-256 عند اعتماد الكشف.',
  'narrative.emptyDraft': 'قم بتوليد ملخص شهري تلقائي أو كتابة ملاحظات قبل اعتماد المسودة.',

  'billing.collectionPolicyTitle': 'سياسة تصعيد التحصيل الذكي',
  'billing.collectionFriendlyDays': 'تذكير ودي (أيام بعد الاستحقاق)',
  'billing.collectionFirmDays': 'تذكير حازم (أيام بعد الاستحقاق)',
  'billing.collectionFinalDays': 'إشعار نهائي (أيام بعد الاستحقاق)',
  'billing.collectionCooldownDays': 'فترة التهدئة بين الرسائل (أيام)',

  'org.defaultLanguage': 'اللغة الافتراضية للوكالة',
  'portal.aiConsentTitle': 'تفضيلات الخصوصية والمساعد الذكي',
  'portal.aiPersonalizationLabel': 'السماح بتخصيص الملخصات وردود المساعد باستخدام بيانات عقدي أو ملكيتي',
  'portal.aiShareImagesLabel': 'السماح بتحليل صور الصيانة لتصنيف الطلب تلقائياً',
};

export const TRANSLATIONS: Record<SupportedLanguage, Record<string, string>> = {
  en: EN_DICT,
  ar: AR_DICT,
};

export function t(
  key: string,
  lang: SupportedLanguage | string = 'en',
  fallback?: string
): string {
  const dict = lang === 'ar' ? TRANSLATIONS.ar : TRANSLATIONS.en;
  return dict[key] ?? TRANSLATIONS.en[key] ?? fallback ?? key;
}

export function useT() {
  const language = useAppStore((s) => s.language);
  return {
    language,
    t: (key: string, fallback?: string): string => {
      const dict = language === 'ar' ? TRANSLATIONS.ar : TRANSLATIONS.en;
      return dict[key] ?? fallback ?? TRANSLATIONS.en[key] ?? key;
    },
  };
}

export function auditMissingTranslationKeys(): string[] {
  const enKeys = Object.keys(TRANSLATIONS.en);
  const arKeys = Object.keys(TRANSLATIONS.ar);
  const missing: string[] = [];
  for (const k of enKeys) {
    if (!Object.prototype.hasOwnProperty.call(TRANSLATIONS.ar, k) || !TRANSLATIONS.ar[k].trim()) {
      missing.push(`ar:${k}`);
    }
  }
  for (const k of arKeys) {
    if (!Object.prototype.hasOwnProperty.call(TRANSLATIONS.en, k) || !TRANSLATIONS.en[k].trim()) {
      missing.push(`en:${k}`);
    }
  }
  return missing;
}
