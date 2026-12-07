/**
 * Lease Document Extraction Service.
 * - Client-side PDF (first 5 pages via pdfjs-dist) & JPG/PNG upload up to 10 MB
 * - Exif-stripped <=1024px image prep + Gemini structured extraction via AiGateway
 * - Arabic-Indic numeral normalization, ambiguous-date detection, rent/deposit mismatch warnings
 * - Scoped fuzzy matching against units & tenants
 * - Confirms ONLY into a DRAFT lease via leaseService.createDraftLease + attaches document
 */
import {
  aiGateway,
  buildExtractionPrompt,
  EXTRACTION_JSON_SCHEMA,
  EXTRACTION_PROMPT_VERSION,
  leaseExtractionAiSchema,
  normalizeArabicIndicDigits,
  prepareImageForAi,
} from '@/src/ai';
import type {
  Building,
  CurrencyCode,
  Document,
  ExtractedLeaseField,
  ExtractionJob,
  Lease,
  LeaseFrequency,
  TenantProfile,
  Unit,
  User,
} from '@/src/domain/types';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { minorDecimals, toMinorUnits } from '@/src/lib/money';
import {
  buildingRepository,
  documentRepository,
  extractionJobRepository,
  organizationRepository,
  tenantRepository,
  unitRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { leaseService } from './leaseService';
import { peopleService } from './peopleService';
import { assertCan } from './permissionService';

export const MAX_EXTRACTION_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTRACTION_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

export interface ExtractionUploadInput {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  ocrOrTextHint?: string;
  forceOffline?: boolean;
}

export interface ExtractionConfirmInput {
  unitId: string;
  tenantId?: string;
  createTenantIfMissing?: {
    fullName: string;
    email: string;
    phone: string;
    nationalId: string;
  };
  startDate: string;
  endDate: string;
  rentAmountMinor: number;
  frequency: LeaseFrequency;
  dueDay: number;
  securityDepositMinor: number;
  gracePeriodDays: number;
  autoRenew: boolean;
  notes: string;
  verifiedKeys: string[];
}

export interface FuzzyMatchResult {
  matchedUnit: Unit | null;
  matchedBuilding: Building | null;
  unitMatchReason?: string;
  matchedTenant: TenantProfile | null;
  tenantMatchReason?: string;
  candidateUnits: Array<{ unit: Unit; buildingName: string; score: number }>;
  candidateTenants: Array<{ tenant: TenantProfile; score: number }>;
}

const ALL_FIELD_KEYS = [
  'tenantFullName',
  'tenantEmail',
  'tenantPhone',
  'tenantNationalId',
  'unitReference',
  'buildingName',
  'startDate',
  'endDate',
  'monthlyRent',
  'currency',
  'billingCycle',
  'securityDeposit',
  'noticeDays',
  'autoRenew',
  'paymentTermsText',
  'specialClauses',
] as const;

function emptyField(value: string | number | boolean | null = null, confidence = 0, sourceSnippet = ''): ExtractedLeaseField {
  return { value, confidence, sourceSnippet };
}

function normalizeString(v: string | number | boolean | null | undefined): string {
  if (v === null || v === undefined) return '';
  return normalizeArabicIndicDigits(String(v)).trim();
}

function normalizeDateCandidate(raw: string): {
  iso: string | null;
  ambiguous: boolean;
  warning?: string;
} {
  const clean = normalizeArabicIndicDigits(raw).trim();
  if (!clean) return { iso: null, ambiguous: false };
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return { iso: clean, ambiguous: false };
  }
  const slash = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(clean);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    const y = Number(slash[3]);
    if (a <= 12 && b <= 12 && a !== b) {
      return {
        iso: `${y}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`,
        ambiguous: true,
        warning: `Date "${clean}" is ambiguous (DD/MM vs MM/DD); verify day and month.`,
      };
    }
    if (a > 12 && b <= 12) {
      return {
        iso: `${y}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`,
        ambiguous: false,
      };
    }
    if (b > 12 && a <= 12) {
      return {
        iso: `${y}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`,
        ambiguous: false,
      };
    }
  }
  return { iso: clean, ambiguous: false };
}

function deterministicRegexExtractFromText(
  hintText: string,
  orgCurrency: string
): {
  fields: Record<string, ExtractedLeaseField>;
  warnings: string[];
  ambiguousDates: string[];
} {
  const normalized = normalizeArabicIndicDigits(hintText || '');
  const fields: Record<string, ExtractedLeaseField> = {};
  for (const key of ALL_FIELD_KEYS) {
    fields[key] = emptyField(null, 0, '');
  }

  const emailMatch = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(normalized);
  if (emailMatch) {
    fields.tenantEmail = emptyField(emailMatch[0], 0.85, emailMatch[0]);
  }
  const phoneMatch = /(?:\+|00)\d{1,3}[\s.-]?\d{1,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}/.exec(normalized);
  if (phoneMatch) {
    fields.tenantPhone = emptyField(phoneMatch[0], 0.8, phoneMatch[0]);
  }
  const idMatch = /\b784[-\s]?\d{4}[-\s]?\d{7}[-\s]?\d\b/.exec(normalized);
  if (idMatch) {
    fields.tenantNationalId = emptyField(idMatch[0], 0.88, idMatch[0]);
  }

  const dates = normalized.match(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{4})\b/g) ?? [];
  const ambiguousDates: string[] = [];
  const warnings: string[] = [];

  if (dates[0]) {
    const parsed = normalizeDateCandidate(dates[0]);
    fields.startDate = emptyField(parsed.iso, parsed.ambiguous ? 0.52 : 0.78, dates[0]);
    if (parsed.ambiguous && parsed.warning) {
      ambiguousDates.push(dates[0]);
      warnings.push(parsed.warning);
    }
  }
  if (dates[1]) {
    const parsed = normalizeDateCandidate(dates[1]);
    fields.endDate = emptyField(parsed.iso, parsed.ambiguous ? 0.52 : 0.78, dates[1]);
    if (parsed.ambiguous && parsed.warning) {
      ambiguousDates.push(dates[1]);
      warnings.push(parsed.warning);
    }
  }

  const rentMatch = /(?:monthly\s*rent|rent|الإيجار(?:\s*الشهري)?)\s*[:\-]?\s*(?:AED|SAR|USD|EUR|GBP)?\s*([\d,]+(?:\.\d+)?)/i.exec(normalized);
  if (rentMatch) {
    fields.monthlyRent = emptyField(Number(rentMatch[1].replace(/,/g, '')), 0.72, rentMatch[0]);
  }
  const depMatch = /(?:security\s*deposit|deposit|التأمين)\s*[:\-]?\s*(?:AED|SAR|USD|EUR|GBP)?\s*([\d,]+(?:\.\d+)?)/i.exec(normalized);
  if (depMatch) {
    fields.securityDeposit = emptyField(Number(depMatch[1].replace(/,/g, '')), 0.72, depMatch[0]);
  }

  const unitMatch = /(?:unit|apartment|apt|شقة|وحدة)\s*(?:#|:|-)?\s*([A-Za-z0-9-]{1,12})/i.exec(normalized);
  if (unitMatch) {
    fields.unitReference = emptyField(unitMatch[1], 0.76, unitMatch[0]);
  }

  const tenantLine = /(?:tenant|lessee|المستأجر)\s*[:\-]\s*([^\n\r,]+)/i.exec(normalized);
  if (tenantLine) {
    fields.tenantFullName = emptyField(tenantLine[1].trim(), 0.76, tenantLine[0]);
  }

  const bldLine = /(?:building|property|المبنى|البرج)\s*[:\-]\s*([^\n\r,]+)/i.exec(normalized);
  if (bldLine) {
    fields.buildingName = emptyField(bldLine[1].trim(), 0.74, bldLine[0]);
  }

  fields.currency = emptyField(orgCurrency, 0.7, orgCurrency);
  fields.billingCycle = emptyField(
    /quarter|ربع/i.test(normalized)
      ? 'QUARTERLY'
      : /annual|yearly|سنو/i.test(normalized)
        ? 'ANNUAL'
        : 'MONTHLY',
    0.72,
    'Frequency heuristic'
  );

  return { fields, warnings, ambiguousDates };
}

function computeMismatchWarnings(
  fields: Record<string, ExtractedLeaseField>,
  existingWarnings: string[]
): string[] {
  const warnings = [...existingWarnings];

  const startStr = normalizeString(fields.startDate?.value);
  const endStr = normalizeString(fields.endDate?.value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(startStr) && /^\d{4}-\d{2}-\d{2}$/.test(endStr)) {
    if (endStr <= startStr) {
      warnings.push(`End date (${endStr}) is not after start date (${startStr}).`);
    }
  }

  const rentVal = Number(fields.monthlyRent?.value ?? 0);
  const depVal = Number(fields.securityDeposit?.value ?? 0);
  if (rentVal > 0 && depVal > rentVal * 3) {
    warnings.push(
      `Security deposit (${depVal}) is more than 3x monthly rent (${rentVal}); please verify.`
    );
  }
  if (rentVal <= 0) {
    warnings.push('Monthly rent could not be verified automatically; please enter manually.');
  }

  return Array.from(new Set(warnings));
}

async function renderPdfPagesToDataUrls(pdfDataUrl: string, maxPages = 5): Promise<string[]> {
  if (typeof document === 'undefined') {
    return [];
  }
  try {
    const pdfjs = await import('pdfjs-dist');
    // Configure worker via vite URL or disable worker fallback cleanly
    try {
      const workerUrl = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    } catch {
      // Fallback: pdfjs handles inline worker if workerSrc fails
    }

    const base64 = pdfDataUrl.split(',')[1] ?? '';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }

    const loadingTask = pdfjs.getDocument({ data: bytes });
    const pdf = await loadingTask.promise;
    const count = Math.min(maxPages, pdf.numPages);
    const pages: string[] = [];

    for (let p = 1; p <= count; p += 1) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      await page.render({ canvasContext: ctx, viewport, canvas } as never).promise;
      pages.push(canvas.toDataURL('image/jpeg', 0.85));
    }
    return pages;
  } catch {
    return [];
  }
}

function similarityScore(a: string, b: string): number {
  const s1 = normalizeArabicIndicDigits(a).toLowerCase().trim();
  const s2 = normalizeArabicIndicDigits(b).toLowerCase().trim();
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  if (s1.includes(s2) || s2.includes(s1)) return 0.85;
  const t1 = new Set(s1.split(/[\s\-_]+/).filter(Boolean));
  const t2 = new Set(s2.split(/[\s\-_]+/).filter(Boolean));
  let overlap = 0;
  for (const tok of t1) {
    if (t2.has(tok)) overlap += 1;
  }
  return overlap / Math.max(t1.size, t2.size, 1);
}

export const extractionService = {
  listJobs(actor: User): ExtractionJob[] {
    assertCan(actor, 'view', 'lease_extraction');
    return extractionJobRepository.findAll(actor.organizationId);
  },

  getJob(actor: User, jobId: string): ExtractionJob {
    assertCan(actor, 'view', 'lease_extraction');
    const job = extractionJobRepository.findById(jobId, actor.organizationId);
    if (!job) {
      throw new TenantIsolationError('Extraction job not found in active organization.');
    }
    return job;
  },

  getScopedUnitsAndTenants(actor: User): {
    units: Unit[];
    buildings: Building[];
    tenants: TenantProfile[];
  } {
    assertCan(actor, 'view', 'lease_extraction');
    const allBuildings = buildingRepository.findAll(actor.organizationId);
    const allowedBlds =
      actor.role === 'BUILDING_MANAGER'
        ? new Set(actor.assignedBuildingIds)
        : null;
    const buildings = allowedBlds
      ? allBuildings.filter((b) => allowedBlds.has(b.id))
      : allBuildings;
    const allowedIds = new Set(buildings.map((b) => b.id));
    const units = unitRepository
      .findAll(actor.organizationId)
      .filter((u) => !u.archived && allowedIds.has(u.buildingId));
    const tenants = tenantRepository.findAll(actor.organizationId);
    return { units, buildings, tenants };
  },

  matchEntitiesForJob(actor: User, fields: Record<string, ExtractedLeaseField>): FuzzyMatchResult {
    const { units, buildings, tenants } = this.getScopedUnitsAndTenants(actor);
    const bldMap = new Map(buildings.map((b) => [b.id, b]));

    const unitRef = normalizeString(fields.unitReference?.value);
    const bldRef = normalizeString(fields.buildingName?.value);
    const tenantName = normalizeString(fields.tenantFullName?.value);
    const tenantEmail = normalizeString(fields.tenantEmail?.value).toLowerCase();
    const tenantNatId = normalizeString(fields.tenantNationalId?.value);

    const scoredUnits = units
      .map((u) => {
        const b = bldMap.get(u.buildingId);
        const uScore = unitRef ? similarityScore(u.unitNumber, unitRef) : 0;
        const bScore = bldRef && b ? similarityScore(b.name, bldRef) : 0;
        const total = unitRef && bldRef ? uScore * 0.7 + bScore * 0.3 : uScore || bScore * 0.4;
        return {
          unit: u,
          buildingName: b?.name ?? '',
          score: Number(total.toFixed(2)),
        };
      })
      .sort((a, b) => b.score - a.score);

    const bestUnit = scoredUnits[0] && scoredUnits[0].score >= 0.55 ? scoredUnits[0] : null;

    const scoredTenants = tenants
      .map((t) => {
        if (tenantEmail && t.email.toLowerCase() === tenantEmail) {
          return { tenant: t, score: 1 };
        }
        if (tenantNatId && t.nationalId && t.nationalId.replace(/\s+/g, '') === tenantNatId.replace(/\s+/g, '')) {
          return { tenant: t, score: 0.98 };
        }
        const nameScore = tenantName ? similarityScore(t.fullName, tenantName) : 0;
        return { tenant: t, score: Number(nameScore.toFixed(2)) };
      })
      .sort((a, b) => b.score - a.score);

    const bestTenant = scoredTenants[0] && scoredTenants[0].score >= 0.55 ? scoredTenants[0] : null;

    return {
      matchedUnit: bestUnit?.unit ?? null,
      matchedBuilding: bestUnit ? bldMap.get(bestUnit.unit.buildingId) ?? null : null,
      unitMatchReason: bestUnit
        ? `Matched unit ${bestUnit.unit.unitNumber} (${Math.round(bestUnit.score * 100)}%)`
        : undefined,
      matchedTenant: bestTenant?.tenant ?? null,
      tenantMatchReason: bestTenant
        ? `Matched ${bestTenant.tenant.fullName} (${Math.round(bestTenant.score * 100)}%)`
        : undefined,
      candidateUnits: scoredUnits.slice(0, 8),
      candidateTenants: scoredTenants.slice(0, 8),
    };
  },

  async runExtraction(actor: User, input: ExtractionUploadInput): Promise<ExtractionJob> {
    assertCan(actor, 'create', 'lease_extraction');
    const cleanName = input.fileName.trim();
    if (!cleanName) {
      throw new ValidationError('Document file name is required.');
    }
    if (!ALLOWED_EXTRACTION_MIMES.has(input.mimeType)) {
      throw new ValidationError('Only PDF, JPG, or PNG lease documents are supported.');
    }
    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
      throw new ValidationError('Uploaded document appears empty.');
    }
    if (input.sizeBytes > MAX_EXTRACTION_FILE_BYTES) {
      throw new ValidationError('Lease document exceeds the 10 MB size limit.');
    }

    const org = organizationRepository.findById(actor.organizationId);
    const orgCurrency = org?.currency ?? 'AED';
    const nowIso = new Date().toISOString();

    const jobId = generateId('ext');
    // Render PDF first 5 pages OR prepare image
    let rawPageUrls: string[] = [];
    if (input.mimeType === 'application/pdf') {
      rawPageUrls = await renderPdfPagesToDataUrls(input.dataUrl, 5);
    } else {
      rawPageUrls = [input.dataUrl];
    }

    const preppedImages = await Promise.all(
      rawPageUrls.slice(0, 5).map((url) => prepareImageForAi(url, 1024))
    );

    const prompt = buildExtractionPrompt({
      fileName: cleanName,
      pageCount: preppedImages.length,
      ocrOrTextHint: input.ocrOrTextHint,
    });

    const aiRes =
      preppedImages.length > 0 || input.ocrOrTextHint
        ? await aiGateway.runStructured({
            organizationId: actor.organizationId,
            actorId: actor.id,
            feature: 'extraction',
            promptVersion: EXTRACTION_PROMPT_VERSION,
            language: actor.language,
            redactedSummary: `Lease extraction: ${cleanName} (${preppedImages.length} pages)`,
            systemPrompt: prompt.systemPrompt,
            userPrompt: prompt.userPrompt,
            responseJsonSchema: EXTRACTION_JSON_SCHEMA,
            zodSchema: leaseExtractionAiSchema,
            images: preppedImages,
            idempotent: true,
            requireConsentPersonalization: true,
            personalizationConsented: actor.aiPersonalization ?? true,
            requireConsentImages: true,
            imagesConsented: actor.aiShareImages ?? true,
            forceOffline: input.forceOffline,
          })
        : {
            ok: false,
            source: 'FALLBACK' as const,
            status: 'FALLBACK' as const,
            fallbackReason: 'Could not render PDF pages for AI extraction',
            latencyMs: 0,
          };

    let fields: Record<string, ExtractedLeaseField> = {};
    let warnings: string[] = [];
    let ambiguousDates: string[] = [];
    let status: ExtractionJob['status'] = 'COMPLETE';
    let source: ExtractionJob['source'] = 'AI';
    let errorMessage: string | undefined;

    if (aiRes.ok && aiRes.data) {
      const d = aiRes.data;
      for (const key of ALL_FIELD_KEYS) {
        const rawField = d[key];
        let val = rawField.value;
        if (typeof val === 'string') {
          val = normalizeArabicIndicDigits(val).trim();
        }
        fields[key] = {
          value: val,
          confidence: Number(rawField.confidence.toFixed(2)),
          sourceSnippet: rawField.sourceSnippet,
        };
      }
      ambiguousDates = d.ambiguousDates ?? [];
      warnings = [...(d.warnings ?? [])];

      // Post-check dates for DD/MM vs MM/DD ambiguity & Arabic-Indic normalization
      for (const dateKey of ['startDate', 'endDate'] as const) {
        const strVal = normalizeString(fields[dateKey]?.value);
        if (strVal) {
          const parsed = normalizeDateCandidate(strVal);
          if (parsed.iso) {
            fields[dateKey].value = parsed.iso;
          }
          if (parsed.ambiguous) {
            fields[dateKey].confidence = Math.min(fields[dateKey].confidence, 0.55);
            ambiguousDates.push(strVal);
            if (parsed.warning) warnings.push(parsed.warning);
          }
        }
      }
      warnings = computeMismatchWarnings(fields, warnings);
    } else {
      source = 'FALLBACK';
      status = 'FAILED';
      errorMessage = aiRes.fallbackReason || 'AI extraction offline; using heuristic/manual fallback.';
      const fallback = deterministicRegexExtractFromText(input.ocrOrTextHint ?? '', orgCurrency);
      fields = fallback.fields;
      ambiguousDates = fallback.ambiguousDates;
      warnings = computeMismatchWarnings(fields, [
        ...fallback.warnings,
        'AI offline — review all fields or switch to manual lease creation.',
      ]);
    }

    const match = this.matchEntitiesForJob(actor, fields);

    const job = extractionJobRepository.create(
      {
        id: jobId,
        organizationId: actor.organizationId,
        uploadedBy: actor.id,
        fileName: cleanName,
        mimeType: input.mimeType,
        sizeBytes: Math.round(input.sizeBytes),
        previewDataUrl: preppedImages[0]
          ? `data:${preppedImages[0].mimeType};base64,${preppedImages[0].dataBase64}`
          : input.mimeType.startsWith('image/')
            ? input.dataUrl
            : undefined,
        status,
        source,
        fields,
        warnings,
        ambiguousDates: Array.from(new Set(ambiguousDates)),
        matchedUnitId: match.matchedUnit?.id,
        matchedTenantId: match.matchedTenant?.id,
        manualCorrectionCount: 0,
        errorMessage,
        createdAt: nowIso,
      },
      actor.organizationId
    );

    eventBus.emit('ai.extraction_completed', {
      organizationId: actor.organizationId,
      entityId: job.id,
      actorId: actor.id,
      data: {
        fileName: job.fileName,
        status: job.status,
        source: job.source,
        warningCount: job.warnings.length,
      },
    });

    return job;
  },

  updateJobReview(
    actor: User,
    jobId: string,
    patch: {
      fields?: Record<string, ExtractedLeaseField>;
      matchedUnitId?: string;
      matchedTenantId?: string;
      manualCorrectionCount?: number;
    }
  ): ExtractionJob {
    assertCan(actor, 'create', 'lease_extraction');
    const existing = this.getJob(actor, jobId);
    if (existing.status === 'CONFIRMED') {
      throw new ValidationError('Confirmed extraction jobs are locked.');
    }
    const nextFields = patch.fields ?? existing.fields;
    return extractionJobRepository.update(
      jobId,
      {
        fields: nextFields,
        matchedUnitId: patch.matchedUnitId ?? existing.matchedUnitId,
        matchedTenantId: patch.matchedTenantId ?? existing.matchedTenantId,
        manualCorrectionCount:
          patch.manualCorrectionCount ?? existing.manualCorrectionCount,
        warnings: computeMismatchWarnings(nextFields, existing.warnings),
      },
      actor.organizationId
    );
  },

  confirmToDraftLease(
    actor: User,
    jobId: string,
    input: ExtractionConfirmInput
  ): { job: ExtractionJob; lease: Lease; attachedDocument: Document | null } {
    assertCan(actor, 'create', 'lease');
    const job = this.getJob(actor, jobId);
    if (job.status === 'CONFIRMED') {
      throw new ValidationError('This extraction job has already created a draft lease.');
    }

    const unit = unitRepository.findById(input.unitId, actor.organizationId);
    if (!unit) {
      throw new TenantIsolationError('Selected unit not found in active organization.');
    }
    if (actor.role === 'BUILDING_MANAGER' && !actor.assignedBuildingIds.includes(unit.buildingId)) {
      throw new AuthorizationError('You do not manage the building for the selected unit.');
    }

    // Require "Verified" checkbox for every low-confidence (< 0.75) field present or ambiguous date
    const verifiedSet = new Set(input.verifiedKeys);
    const unverifiedCritical: string[] = [];
    for (const [key, f] of Object.entries(job.fields)) {
      if (f.value !== null && f.value !== '' && f.confidence < 0.75 && !verifiedSet.has(key)) {
        unverifiedCritical.push(key);
      }
    }
    if (job.ambiguousDates.length > 0 && (!verifiedSet.has('startDate') || !verifiedSet.has('endDate'))) {
      if (!verifiedSet.has('startDate')) unverifiedCritical.push('startDate');
      if (!verifiedSet.has('endDate')) unverifiedCritical.push('endDate');
    }
    if (unverifiedCritical.length > 0) {
      throw new ValidationError(
        `Please review and tick "Verified" on flagged low-confidence/ambiguous field(s): ${Array.from(new Set(unverifiedCritical)).join(', ')}`
      );
    }

    let targetTenantId = input.tenantId;
    if (!targetTenantId && input.createTenantIfMissing) {
      const createdTenant = peopleService.createTenant(actor, {
        fullName: input.createTenantIfMissing.fullName,
        email: input.createTenantIfMissing.email,
        phone: input.createTenantIfMissing.phone,
        nationalId: input.createTenantIfMissing.nationalId || 'PENDING-VERIFICATION',
        nationality: 'UAE',
        emergencyContactName: input.createTenantIfMissing.fullName,
        emergencyContactPhone: input.createTenantIfMissing.phone,
        notes: `Created from lease extraction (${job.fileName}).`,
      });
      targetTenantId = createdTenant.id;
    }

    if (!targetTenantId) {
      throw new ValidationError('Select or create a tenant profile before creating the draft lease.');
    }

    // Always creates ONLY a DRAFT lease — never activates or generates invoices automatically!
    const lease = leaseService.createDraftLease(actor, {
      unitId: input.unitId,
      tenantId: targetTenantId,
      startDate: input.startDate,
      endDate: input.endDate,
      rentAmountMinor: input.rentAmountMinor,
      frequency: input.frequency,
      dueDay: input.dueDay,
      securityDepositMinor: input.securityDepositMinor,
      gracePeriodDays: input.gracePeriodDays,
      autoRenew: input.autoRenew,
      notes: input.notes,
    });

    let attachedDocument: Document | null = null;
    if (job.previewDataUrl) {
      const approxBytes = Math.max(1024, Math.round((job.previewDataUrl.length * 3) / 4));
      attachedDocument = documentRepository.create(
        {
          id: generateId('doc'),
          organizationId: actor.organizationId,
          entityType: 'LEASE',
          entityId: lease.id,
          name: job.fileName,
          mimeType: job.mimeType.startsWith('image/') ? job.mimeType : 'image/jpeg',
          sizeBytes: Math.min(approxBytes, 4 * 1024 * 1024),
          dataUrl: job.previewDataUrl,
          uploadedBy: actor.id,
          createdAt: new Date().toISOString(),
        },
        actor.organizationId
      );
    }

    const updatedJob = extractionJobRepository.update(
      job.id,
      {
        status: 'CONFIRMED',
        matchedUnitId: unit.id,
        matchedTenantId: targetTenantId,
        createdLeaseId: lease.id,
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'EXTRACTION_JOB',
      entityId: job.id,
      before: { status: job.status },
      after: {
        status: 'CONFIRMED',
        createdLeaseId: lease.id,
        unitId: unit.id,
        tenantId: targetTenantId,
        manualCorrectionCount: job.manualCorrectionCount,
      },
    });

    eventBus.emit('ai.extraction_confirmed', {
      organizationId: actor.organizationId,
      entityId: job.id,
      actorId: actor.id,
      data: {
        leaseId: lease.id,
        unitId: unit.id,
        tenantId: targetTenantId,
        manualCorrectionCount: job.manualCorrectionCount,
      },
    });

    return { job: updatedJob, lease, attachedDocument };
  },

  /**
   * Generates a sample realistic lease contract PNG (English or Arabic) for demo & testing.
   */
  generateSampleLeaseDocument(
    language: 'en' | 'ar',
    variant: 'standard' | 'ambiguous' = 'standard',
    currency = 'AED'
  ): { fileName: string; mimeType: string; sizeBytes: number; dataUrl: string; textSummary: string } {
    const isAr = language === 'ar';
    const isAmb = variant === 'ambiguous';
    const textLines = isAr
      ? [
          'عقد إيجار سكني قياسي - دبي',
          'المبنى: برج المرسى تاور',
          'الوحدة: 101',
          'المستأجر: طارق العتيبي',
          'البريد الإلكتروني: tariq.otaibi@example.ae',
          'الهاتف: +971 50 441 8820',
          'الهوية الوطنية: 784-1990-4412398-1',
          isAmb ? 'تاريخ البداية: 03/04/2026' : 'تاريخ البداية: 2026-05-01',
          isAmb ? 'تاريخ الانتهاء: 02/04/2027' : 'تاريخ الانتهاء: 2027-04-30',
          `الإيجار الشهري: ٨٬٥٠٠ ${currency}`,
          `مبلغ التأمين: ١٧٬٠٠٠ ${currency}`,
          'دورة الفوترة: شهري | فترة الإشعار: ٦٠ يوماً',
          'التجديد التلقائي: نعم | شروط الدفع: تحويل بنكي قبل اليوم الخامس من كل شهر',
        ]
      : [
          'STANDARD RESIDENTIAL LEASE AGREEMENT',
          'Building: Marina Pearl Tower',
          'Unit: 101',
          'Tenant: Khalid Al-Mansoor',
          'Email: khalid.mansoor@example.ae',
          'Phone: +971 50 778 2219',
          'National ID: 784-1988-5512904-2',
          isAmb ? 'Start Date: 03/04/2026' : 'Start Date: 2026-06-01',
          isAmb ? 'End Date: 02/04/2027' : 'End Date: 2027-05-31',
          `Monthly Rent: ${currency} 9,500`,
          isAmb ? `Security Deposit: ${currency} 42,000` : `Security Deposit: ${currency} 19,000`,
          'Billing Cycle: MONTHLY | Notice Period: 60 days',
          'Auto Renew: YES | Payment Terms: Due on day 5 via bank transfer or card.',
          'Special Clauses: Pets allowed with written approval; parking bay P2-14 included.',
        ];

    const textSummary = textLines.join('\n');

    if (typeof document === 'undefined') {
      const fakePngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      return {
        fileName: `sample_lease_${language}_${variant}.png`,
        mimeType: 'image/png',
        sizeBytes: 2048,
        dataUrl: `data:image/png;base64,${fakePngBase64}`,
        textSummary,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 1120;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, canvas.width, 96);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px sans-serif';
      ctx.textAlign = isAr ? 'right' : 'left';
      ctx.fillText(textLines[0], isAr ? 910 : 48, 58);

      ctx.fillStyle = '#1e293b';
      ctx.font = '20px sans-serif';
      let y = 160;
      for (let i = 1; i < textLines.length; i += 1) {
        ctx.fillText(textLines[i], isAr ? 910 : 48, y);
        y += 58;
      }

      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.strokeRect(48, 920, 864, 140);
      ctx.font = '16px sans-serif';
      ctx.fillStyle = '#475569';
      ctx.fillText(
        isAr ? 'توقيع المؤجر / الوكالة: _______________   توقيع المستأجر: _______________' : 'Agency Signature: _____________________    Tenant Signature: _____________________',
        isAr ? 880 : 72,
        1000
      );
    }

    const dataUrl = canvas.toDataURL('image/png');
    return {
      fileName: `sample_lease_${language}_${variant}.png`,
      mimeType: 'image/png',
      sizeBytes: Math.round((dataUrl.length * 3) / 4),
      dataUrl,
      textSummary,
    };
  },

  parseMajorToMinor(majorValue: number, currency: string): number {
    const cur = (currency || 'AED') as CurrencyCode;
    return toMinorUnits(Number.isFinite(majorValue) ? majorValue : 0, cur);
  },
};
