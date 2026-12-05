/**
 * Pluggable Maintenance Triage Provider abstraction.
 * RuleBasedTriageProvider handles bilingual English + Arabic keyword classification
 * and emergency safety detection without external API calls. Step 6 can swap in a
 * Gemini-backed provider implementing the same TriageProvider interface.
 */
import type { TicketCategory, TicketUrgency } from '@/src/domain/types';
import { DEFAULT_EMERGENCY_KEYWORDS } from '@/src/lib/maintenanceSettings';

export interface TriageInput {
  title: string;
  description: string;
  photos?: string[];
  language?: string;
  emergencyKeywords?: string[];
}

export interface TriageResult {
  suggestedCategory: TicketCategory;
  suggestedUrgency: TicketUrgency;
  summary: string;
  safetyRisk: boolean;
  confidence: number;
  provider: string;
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
    category: 'APPLIANCE',
    keywords: [
      'fridge',
      'refrigerator',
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
      'باب',
      'قفل',
      'نافذة',
      'زجاج',
      'جدار',
      'سقف',
      'تشقق',
      'بلاط',
      'دهان',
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
  'fridge not',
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

    // Specific boost: if gas leak / smell gas is matched and no stronger match, categorize appropriately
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

    const baseConfidence = safetyRisk ? 0.96 : bestScore >= 3 ? 0.91 : bestScore >= 1 ? 0.8 : 0.55;

    return {
      suggestedCategory: bestCategory,
      suggestedUrgency,
      summary: summarizeText(input.title, input.description),
      safetyRisk,
      confidence: Number(baseConfidence.toFixed(2)),
      provider: this.id,
      matchedKeywords: Array.from(new Set(matchedKeywords)),
    };
  }
}

export const defaultTriageProvider: TriageProvider = new RuleBasedTriageProvider();
