/**
 * Pluggable Maintenance Triage Provider abstraction.
 * - RuleBasedTriageProvider handles bilingual English + Arabic keyword classification
 *   and emergency safety detection without external API calls.
 * - GeminiTriageProvider wraps RuleBasedTriageProvider as a strict safety floor and
 *   invokes Gemini via AiGateway (redacted text + up to 3 EXIF-stripped photos).
 */
import {
  aiGateway,
  buildTriagePrompt,
  prepareImageForAi,
  redactText,
  TRIAGE_JSON_SCHEMA,
  TRIAGE_PROMPT_VERSION,
  triageAiSchema,
  unredactText,
} from '@/src/ai';
import type { LanguageCode, TicketCategory, TicketUrgency } from '@/src/domain/types';
import { DEFAULT_EMERGENCY_KEYWORDS } from '@/src/lib/maintenanceSettings';

export interface TriageInput {
  title: string;
  description: string;
  photos?: string[];
  language?: string;
  staffLanguage?: LanguageCode;
  emergencyKeywords?: string[];
  organizationId?: string;
  actorId?: string;
  imagesConsented?: boolean;
  personalizationConsented?: boolean;
  forceOffline?: boolean;
}

export interface TriageResult {
  suggestedCategory: TicketCategory;
  suggestedUrgency: TicketUrgency;
  summary: string;
  safetyRisk: boolean;
  safetyReason?: string;
  suggestedTrade?: string;
  needsPhotoRequest?: boolean;
  clarifyingQuestion?: string;
  reasoning?: string;
  confidence: number;
  provider: string;
  source: 'AI' | 'RULES';
  matchedKeywords: string[];
}

export interface TriageProvider {
  readonly id: string;
  suggest(input: TriageInput): Promise<TriageResult>;
}

const CATEGORY_DICTIONARY: Array<{ category: TicketCategory; keywords: string[] }> = [
  {
    category: 'PLUMBING',
    keywords: [
      'leak',
      'leaking',
      'pipe',
      'burst pipe',
      'drain',
      'clog',
      'blocked',
      'toilet',
      'sink',
      'faucet',
      'tap',
      'shower',
      'water heater',
      'geyser',
      'sewage',
      'flood',
      'flooding',
      'water pressure',
      'gas leak',
      'smell gas',
      'تسريب',
      'تسرب مياه',
      'أنبوب',
      'ماسورة',
      'سباكة',
      'حمام',
      'مغسلة',
      'مرحاض',
      'انسداد',
      'سخان',
      'فيضان',
      'غاز',
    ],
  },
  {
    category: 'ELECTRICAL',
    keywords: [
      'power',
      'no power',
      'blackout',
      'breaker',
      'fuse',
      'tripped',
      'outlet',
      'socket',
      'switch',
      'light',
      'bulb',
      'spark',
      'sparking',
      'short circuit',
      'wiring',
      'panel',
      'intercom',
      'كهرباء',
      'انقطاع الكهرباء',
      'ماس كهربائي',
      'شرارة',
      'مفتاح',
      'فيش',
      'مقبس',
      'إضاءة',
      'قاطع',
    ],
  },
  {
    category: 'APPLIANCE',
    keywords: [
      'fridge',
      'refrigerator',
      'freezer',
      'fridge stopped',
      'refrigerator compressor',
      'oven',
      'stove',
      'cooker',
      'hob',
      'dishwasher',
      'washing machine',
      'washer',
      'dryer',
      'microwave',
      'hood',
      'ثلاجة',
      'فرن',
      'غسالة',
      'نشافة',
      'غسالة صحون',
      'مايكرويف',
    ],
  },
  {
    category: 'HVAC',
    keywords: [
      'ac',
      'a/c',
      'air condition',
      'air conditioning',
      'chiller',
      'cooling',
      'thermostat',
      'compressor',
      'vent',
      'duct',
      'hvac',
      'heating',
      'not cooling',
      'warm air',
      'مكيف',
      'تكييف',
      'تبريد',
      'ثرموستات',
      'كمبروسر',
      'تهوية',
    ],
  },
  {
    category: 'STRUCTURAL',
    keywords: [
      'door',
      'lock',
      'locked out',
      'hinge',
      'window',
      'glass',
      'crack',
      'wall',
      'ceiling',
      'paint',
      'tile',
      'floor',
      'balcony',
      'roof',
      'cabinet',
      'elevator',
      'باب',
      'قفل',
      'نافذة',
      'زجاج',
      'جدار',
      'سقف',
      'تشقق',
      'بلاط',
      'دهان',
      'مصعد',
    ],
  },
  {
    category: 'PEST',
    keywords: [
      'cockroach',
      'ant',
      'ants',
      'rodent',
      'mouse',
      'rat',
      'termite',
      'bedbug',
      'pest',
      'insect',
      'bugs',
      'حشرات',
      'صراصير',
      'نمل',
      'فأر',
      'فئران',
      'مكافحة',
    ],
  },
  {
    category: 'CLEANING',
    keywords: [
      'clean',
      'cleaning',
      'deep clean',
      'stain',
      'trash',
      'garbage',
      'sanitiz',
      'mould',
      'mold',
      'odor',
      'smell',
      'تنظيف',
      'نظافة',
      'عفن',
      'رائحة',
      'قمامة',
    ],
  },
];

const TRADE_BY_CATEGORY: Record<TicketCategory, { en: string; ar: string }> = {
  PLUMBING: { en: 'Licensed Plumber', ar: 'سباك معتمد' },
  ELECTRICAL: { en: 'Certified Electrician', ar: 'فني كهرباء معتمد' },
  HVAC: { en: 'HVAC Technician', ar: 'فني تكييف وتبريد' },
  APPLIANCE: { en: 'Appliance Technician', ar: 'فني صيانة أجهزة' },
  STRUCTURAL: { en: 'General Maintenance / Carpentry', ar: 'صيانة عامة / نجارة' },
  PEST: { en: 'Pest Control Specialist', ar: 'مختص مكافحة حشرات' },
  CLEANING: { en: 'Cleaning Crew', ar: 'فريق نظافة' },
  OTHER: { en: 'General Handyman', ar: 'فني صيانة عام' },
};

const HIGH_URGENCY_KEYWORDS = [
  'no water',
  'no ac',
  'not cooling',
  'hot',
  'overflow',
  'sewage',
  'broken lock',
  'wont lock',
  "won't lock",
  'cannot lock',
  'water heater',
  'refrigerator not',
  'refrigerator stopped',
  'fridge not',
  'fridge stopped',
  'stopped cooling',
  'warming up',
  'urgent',
  'asap',
  'emergency',
  'لا يعمل',
  'عاجل',
  'لا يبرد',
  'لا يغلق',
  'انقطاع الماء',
  'توقف التكييف',
];

const LOW_URGENCY_KEYWORDS = [
  'paint',
  'scratch',
  'cosmetic',
  'touch up',
  'loose handle',
  'squeak',
  'bulb',
  'filter',
  'routine',
  'inspection',
  'دهان',
  'خدش',
  'فحص',
  'صيانة دورية',
];

function summarizeText(title: string, description: string): string {
  const cleanTitle = title.trim();
  const cleanDesc = description.trim().replace(/\s+/g, ' ');
  if (cleanTitle && cleanDesc) {
    const firstSentence = cleanDesc.split(/[.!?؟\n]/)[0]?.trim() ?? '';
    if (firstSentence && firstSentence.toLowerCase() !== cleanTitle.toLowerCase()) {
      const combined = `${cleanTitle}: ${firstSentence}`;
      return combined.length > 130 ? `${combined.slice(0, 127)}...` : combined;
    }
  }
  const source = cleanTitle || cleanDesc || 'Maintenance issue reported';
  return source.length > 130 ? `${source.slice(0, 127)}...` : source;
}

export class RuleBasedTriageProvider implements TriageProvider {
  readonly id = 'rule-based-v1';

  async suggest(input: TriageInput): Promise<TriageResult> {
    const text = `${input.title} ${input.description}`.toLowerCase();
    const emergencyDict =
      input.emergencyKeywords && input.emergencyKeywords.length > 0
        ? input.emergencyKeywords
        : DEFAULT_EMERGENCY_KEYWORDS;

    const matchedEmergency = emergencyDict.filter((kw) =>
      text.includes(kw.trim().toLowerCase())
    );
    const safetyRisk = matchedEmergency.length > 0;

    let bestCategory: TicketCategory = 'OTHER';
    let bestScore = 0;
    const matchedKeywords = [...matchedEmergency];

    for (const entry of CATEGORY_DICTIONARY) {
      let score = 0;
      for (const kw of entry.keywords) {
        if (text.includes(kw.toLowerCase())) {
          score += kw.includes(' ') ? 2 : 1;
          matchedKeywords.push(kw);
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestCategory = entry.category;
      }
    }

    if (
      safetyRisk &&
      bestCategory === 'OTHER' &&
      (text.includes('gas') || text.includes('غاز'))
    ) {
      bestCategory = 'PLUMBING';
    }

    let suggestedUrgency: TicketUrgency = 'MEDIUM';
    if (safetyRisk) {
      suggestedUrgency = 'EMERGENCY';
    } else if (HIGH_URGENCY_KEYWORDS.some((kw) => text.includes(kw.toLowerCase()))) {
      suggestedUrgency = 'HIGH';
    } else if (LOW_URGENCY_KEYWORDS.some((kw) => text.includes(kw.toLowerCase()))) {
      suggestedUrgency = 'LOW';
    }

    const lang: LanguageCode =
      input.staffLanguage === 'ar' || input.language === 'ar' ? 'ar' : 'en';
    const trade = TRADE_BY_CATEGORY[bestCategory][lang];
    const uniqueKeywords = Array.from(new Set(matchedKeywords));
    const hasPhotos = (input.photos?.length ?? 0) > 0;
    const needsPhotoRequest = !hasPhotos && !safetyRisk && input.description.trim().length < 40;
    const baseConfidence = safetyRisk ? 0.96 : bestScore >= 3 ? 0.91 : bestScore >= 1 ? 0.8 : 0.55;

    const reasoning =
      lang === 'ar'
        ? safetyRisk
          ? `تم رصد كلمات خطورة عالية (${uniqueKeywords.slice(0, 3).join('، ')}) ولذلك تم تصنيف الطلب كحالة طارئة.`
          : uniqueKeywords.length > 0
            ? `تم مطابقة التصنيف عبر الكلمات المفتاحية: ${uniqueKeywords.slice(0, 4).join('، ')}.`
            : 'تم تطبيق القواعد الافتراضية بناءً على وصف المشكلة.'
        : safetyRisk
          ? `Detected emergency safety keyword(s) (${uniqueKeywords.slice(0, 3).join(', ')}); escalated to EMERGENCY.`
          : uniqueKeywords.length > 0
            ? `Matched rule keywords (${uniqueKeywords.slice(0, 4).join(', ')}).`
            : 'Applied deterministic default triage rule.';

    const clarifyingQuestion = needsPhotoRequest
      ? lang === 'ar'
        ? 'هل يمكنك إرفاق صورة واضحة للمشكلة لتحديد القطع المطلوبة؟'
        : 'Could you share a clear photo of the issue so our technician brings the right parts?'
      : undefined;

    return {
      suggestedCategory: bestCategory,
      suggestedUrgency,
      summary: summarizeText(input.title, input.description),
      safetyRisk,
      safetyReason: safetyRisk
        ? lang === 'ar'
          ? `كلمة خطورة محتملة: ${matchedEmergency[0]}`
          : `Potential hazard keyword detected: ${matchedEmergency[0]}`
        : undefined,
      suggestedTrade: trade,
      needsPhotoRequest,
      clarifyingQuestion,
      reasoning,
      confidence: Number(baseConfidence.toFixed(2)),
      provider: this.id,
      source: 'RULES',
      matchedKeywords: uniqueKeywords,
    };
  }
}

export class GeminiTriageProvider implements TriageProvider {
  readonly id = 'gemini-triage-v1';
  private fallbackProvider = new RuleBasedTriageProvider();

  async suggest(input: TriageInput): Promise<TriageResult> {
    const baseline = await this.fallbackProvider.suggest(input);
    const staffLang: LanguageCode = input.staffLanguage === 'ar' ? 'ar' : 'en';

    if (!input.organizationId || !input.actorId || input.forceOffline) {
      return baseline;
    }

    const titleRedacted = redactText(input.title);
    const descRedacted = redactText(input.description);
    const combinedTokenMap = { ...titleRedacted.tokenMap, ...descRedacted.tokenMap };

    const photosToPrep =
      input.imagesConsented === false ? [] : (input.photos ?? []).slice(0, 3);
    const preppedImages = await Promise.all(
      photosToPrep.map((url) => prepareImageForAi(url, 1024))
    );

    const { systemPrompt, userPrompt } = buildTriagePrompt({
      redactedTitle: titleRedacted.redactedText,
      redactedDescription: descRedacted.redactedText,
      staffLanguage: staffLang,
      photoCount: preppedImages.length,
    });

    const aiRes = await aiGateway.runStructured({
      organizationId: input.organizationId,
      actorId: input.actorId,
      feature: 'triage',
      promptVersion: TRIAGE_PROMPT_VERSION,
      language: staffLang,
      redactedSummary: `Triage: ${titleRedacted.redactedText.slice(0, 90)} (${preppedImages.length} photos)`,
      systemPrompt,
      userPrompt,
      responseJsonSchema: TRIAGE_JSON_SCHEMA,
      zodSchema: triageAiSchema,
      images: preppedImages,
      idempotent: true,
      requireConsentPersonalization: true,
      personalizationConsented: input.personalizationConsented,
      requireConsentImages: true,
      imagesConsented: input.imagesConsented,
      forceOffline: input.forceOffline,
    });

    if (!aiRes.ok || !aiRes.data) {
      return baseline;
    }

    // Strict safety floor: AI may upgrade to EMERGENCY / safetyRisk=true, NEVER downgrade rule-based safety floor.
    const finalSafetyRisk = baseline.safetyRisk || aiRes.data.safetyRisk;
    const finalUrgency: TicketUrgency = finalSafetyRisk
      ? 'EMERGENCY'
      : aiRes.data.urgency;

    return {
      suggestedCategory: aiRes.data.category,
      suggestedUrgency: finalUrgency,
      summary: unredactText(aiRes.data.summary, combinedTokenMap).slice(0, 140),
      safetyRisk: finalSafetyRisk,
      safetyReason: finalSafetyRisk
        ? aiRes.data.safetyReason || baseline.safetyReason
        : undefined,
      suggestedTrade: aiRes.data.suggestedTrade,
      needsPhotoRequest: aiRes.data.needsPhotoRequest,
      clarifyingQuestion: aiRes.data.clarifyingQuestion,
      reasoning: unredactText(aiRes.data.reasoning, combinedTokenMap),
      confidence: Number(aiRes.data.confidence.toFixed(2)),
      provider: this.id,
      source: 'AI',
      matchedKeywords: baseline.matchedKeywords,
    };
  }
}

export const ruleBasedTriageProvider: TriageProvider = new RuleBasedTriageProvider();
export const defaultTriageProvider: TriageProvider = new GeminiTriageProvider();
