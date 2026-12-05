export class DomainError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

export class AuthorizationError extends DomainError {
  constructor(message = 'You do not have permission to perform this action.') {
    super('FORBIDDEN', message);
    this.name = 'AuthorizationError';
  }
}

export class TenantIsolationError extends DomainError {
  constructor(message = 'Resource not found in active organization.') {
    super('TENANT_ISOLATION', message);
    this.name = 'TenantIsolationError';
  }
}

export class ValidationError extends DomainError {
  constructor(message: string) {
    super('VALIDATION_ERROR', message);
    this.name = 'ValidationError';
  }
}

export class UnitLimitError extends DomainError {
  public readonly plan: string;
  public readonly limit: number;
  public readonly current: number;

  constructor(plan: string, limit: number, current: number, attempted = 1) {
    super(
      'UNIT_LIMIT_EXCEEDED',
      `Your ${plan} plan allows up to ${limit} active units (currently ${current}). Adding ${attempted} would exceed your plan limit. Upgrade your plan to continue.`
    );
    this.name = 'UnitLimitError';
    this.plan = plan;
    this.limit = limit;
    this.current = current;
  }
}
