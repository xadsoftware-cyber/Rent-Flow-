export type SupportedLanguage = 'en' | 'ar';

export const TRANSLATIONS: Record<SupportedLanguage, Record<string, string>> = {
  en: {
    'app.name': 'RentFlow',
    'nav.dashboard': 'Dashboard',
    'nav.buildings': 'Buildings',
    'nav.units': 'Units',
    'nav.users': 'Team & Users',
    'nav.customFields': 'Custom Fields',
    'nav.orgSettings': 'Organization',
    'nav.auditLog': 'Audit Log',
    'nav.eventLog': 'Event Log',
    'nav.organizations': 'Organizations',
    'nav.portal': 'Portal',
    'nav.docs': 'Documentation',
    'common.save': 'Save Changes',
    'common.cancel': 'Cancel',
    'common.archive': 'Archive',
    'common.restore': 'Restore',
    'common.delete': 'Delete',
    'common.search': 'Search',
    'common.exportCsv': 'Export CSV',
  },
  ar: {
    'app.name': 'RentFlow',
    'nav.dashboard': 'لوحة التحكم',
    'nav.buildings': 'المباني',
    'nav.units': 'الوحدات',
    'nav.users': 'الفريق والمستخدمون',
    'nav.customFields': 'الحقول المخصصة',
    'nav.orgSettings': 'إعدادات المؤسسة',
    'nav.auditLog': 'سجل التدقيق',
    'nav.eventLog': 'سجل الأحداث',
    'nav.organizations': 'المؤسسات',
    'nav.portal': 'البوابة',
    'nav.docs': 'التوثيق',
    'common.save': 'حفظ التغييرات',
    'common.cancel': 'إلغاء',
    'common.archive': 'أرشفة',
    'common.restore': 'استعادة',
    'common.delete': 'حذف',
    'common.search': 'بحث',
    'common.exportCsv': 'تصدير CSV',
  },
};

export function t(key: string, lang: string = 'en'): string {
  const dict = lang === 'ar' ? TRANSLATIONS.ar : TRANSLATIONS.en;
  return dict[key] ?? TRANSLATIONS.en[key] ?? key;
}
