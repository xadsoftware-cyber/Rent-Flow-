/**
 * Architectural AI Boundary Guard.
 * Enforces that /src/ai NEVER imports repositories, @google/genai, or any mutating service.
 * Runs at app startup and inside the Admin AI Test Console.
 */

export interface AiBoundaryViolation {
  file: string;
  importSpecifier: string;
  reason: string;
}

export interface AiBoundaryCheckResult {
  passed: boolean;
  filesChecked: number;
  violations: AiBoundaryViolation[];
}

const FORBIDDEN_PATTERNS: Array<{ test: RegExp; reason: string }> = [
  {
    test: /(?:^|\/)repositories(?:\/|$)/,
    reason: '/src/ai must never import repositories directly.',
  },
  {
    test: /^@google\/genai(?:\/|$)/,
    reason: '@google/genai SDK must stay strictly on the server proxy (/server.ts).',
  },
  {
    test: /services\/(?:billingService|ledgerService|leaseService|payoutService|statementService|maintenanceService|approvalService|vendorJobService|depositSettlementService|tenantService|ownerService|vendorService|buildingService|unitService|ownershipService|authService|schedulerService|notificationService|exportService|integrityService|collectionService|extractionService)/,
    reason: '/src/ai must never import mutating application services.',
  },
];

function extractImportSpecifiers(sourceCode: string): string[] {
  const specs: string[] = [];
  const staticRe = /^\s*import\s+(?:type\s+)?(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]/gm;
  let match: RegExpExecArray | null = staticRe.exec(sourceCode);
  while (match !== null) {
    specs.push(match[1]);
    match = staticRe.exec(sourceCode);
  }
  const dynamicRe = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  match = dynamicRe.exec(sourceCode);
  while (match !== null) {
    specs.push(match[1]);
    match = dynamicRe.exec(sourceCode);
  }
  return specs;
}

export function checkAiSourcesForViolations(
  sourcesByPath: Record<string, string>
): AiBoundaryCheckResult {
  const violations: AiBoundaryViolation[] = [];
  const entries = Object.entries(sourcesByPath);

  for (const [file, code] of entries) {
    const specs = extractImportSpecifiers(code);
    for (const spec of specs) {
      for (const rule of FORBIDDEN_PATTERNS) {
        if (rule.test.test(spec)) {
          violations.push({
            file,
            importSpecifier: spec,
            reason: rule.reason,
          });
        }
      }
    }
  }

  return {
    passed: violations.length === 0,
    filesChecked: entries.length,
    violations,
  };
}

let cachedViteSources: Record<string, string> | null = null;

function loadAiModuleSourcesFromVite(): Record<string, string> | null {
  if (cachedViteSources) return cachedViteSources;
  try {
    const globFn = (import.meta as unknown as {
      glob?: (
        pattern: string,
        opts: { query: string; import: string; eager: boolean }
      ) => Record<string, string>;
    }).glob;
    if (typeof globFn === 'function') {
      cachedViteSources = globFn('/src/ai/**/*.ts', {
        query: '?raw',
        import: 'default',
        eager: true,
      });
      return cachedViteSources;
    }
  } catch {
    return null;
  }
  return null;
}

export function checkAiModuleBoundary(
  overrideSources?: Record<string, string>
): AiBoundaryCheckResult {
  const sources = overrideSources ?? loadAiModuleSourcesFromVite();
  if (!sources || Object.keys(sources).length === 0) {
    return {
      passed: true,
      filesChecked: 0,
      violations: [],
    };
  }
  return checkAiSourcesForViolations(sources);
}

export function assertAiModuleBoundary(
  overrideSources?: Record<string, string>
): AiBoundaryCheckResult {
  const result = checkAiModuleBoundary(overrideSources);
  if (!result.passed) {
    const details = result.violations
      .map((v) => `${v.file} -> "${v.importSpecifier}" (${v.reason})`)
      .join('; ');
    throw new Error(`AI Architectural Boundary Violation: ${details}`);
  }
  return result;
}
