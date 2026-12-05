/**
 * Unit business service.
 * Handles wizard creation, bulk generation with duplicate detection, plan unit-limit
 * enforcement, archive/restore, custom field validation, and CSV export.
 */
import type {
  Building,
  CurrencyCode,
  CustomFieldDefinition,
  CustomFieldValues,
  Floor,
  Unit,
  UnitStatus,
  UnitType,
  User,
} from '@/src/domain/types';
import { buildCsv } from '@/src/lib/csv';
import {
  AuthorizationError,
  TenantIsolationError,
  UnitLimitError,
  ValidationError,
} from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { fromMinorUnits } from '@/src/lib/money';
import {
  buildingRepository,
  floorRepository,
  organizationRepository,
  unitRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { customFieldService } from './customFieldService';
import { eventBus } from './eventBus';
import { assertCan, can } from './permissionService';

export interface SaveUnitInput {
  buildingId: string;
  floorId: string;
  unitNumber: string;
  type: UnitType;
  bedrooms: number;
  bathrooms: number;
  areaSqft: number;
  furnished: boolean;
  baseRentMinor: number;
  status: UnitStatus;
  customFields: CustomFieldValues;
  photos: string[];
}

export interface BulkAddPreviewItem {
  unitNumber: string;
  isDuplicate: boolean;
  reason?: string;
}

export interface BulkAddInput {
  buildingId: string;
  floorId: string;
  prefix: string;
  startNumber: number;
  endNumber: number;
  type: UnitType;
  bedrooms: number;
  bathrooms: number;
  areaSqft: number;
  furnished: boolean;
  baseRentMinor: number;
  status: UnitStatus;
  customFields: CustomFieldValues;
  skipDuplicates: boolean;
}

function normalizeUnitNumber(value: string): string {
  return value.trim().toLowerCase();
}

export const unitService = {
  listUnits(actor: User): Unit[] {
    assertCan(actor, 'view', 'unit');
    const all = unitRepository.findAll(actor.organizationId);
    if (actor.role === 'BUILDING_MANAGER') {
      const allowed = new Set(actor.assignedBuildingIds);
      return all.filter((u) => allowed.has(u.buildingId));
    }
    return all;
  },

  getUnitById(actor: User, unitId: string): Unit {
    assertCan(actor, 'view', 'unit');
    const unit = unitRepository.findById(unitId, actor.organizationId);
    if (!unit) {
      throw new TenantIsolationError('Unit not found in your organization.');
    }
    if (!can(actor, 'view', 'unit', unit.buildingId)) {
      throw new AuthorizationError('You do not have access to this building unit.');
    }
    return unit;
  },

  getQuotaStatus(actor: User): { current: number; limit: number; plan: string; remaining: number } {
    const org = organizationRepository.findById(actor.organizationId);
    const current = unitRepository.countActive(actor.organizationId);
    const limit = org?.unitLimit ?? 0;
    return {
      current,
      limit,
      plan: org?.plan ?? 'STARTER',
      remaining: Math.max(0, limit - current),
    };
  },

  assertWithinUnitLimit(organizationId: string, additionalCount: number): void {
    const org = organizationRepository.findById(organizationId);
    if (!org) {
      throw new ValidationError('Organization not found.');
    }
    const current = unitRepository.countActive(organizationId);
    if (current + additionalCount > org.unitLimit) {
      throw new UnitLimitError(org.plan, org.unitLimit, current, additionalCount);
    }
  },

  assertUniqueUnitNumber(
    organizationId: string,
    buildingId: string,
    unitNumber: string,
    excludeUnitId?: string
  ): void {
    const normalized = normalizeUnitNumber(unitNumber);
    if (!normalized) {
      throw new ValidationError('Unit number is required.');
    }
    const existingUnits = unitRepository.findAllByBuilding(buildingId, organizationId);
    const conflict = existingUnits.find(
      (u) => u.id !== excludeUnitId && normalizeUnitNumber(u.unitNumber) === normalized
    );
    if (conflict) {
      throw new ValidationError(
        conflict.archived
          ? `Unit "${unitNumber.trim()}" already exists in this building (currently archived). Restore it instead or choose another unit number.`
          : `Unit "${unitNumber.trim()}" already exists in this building.`
      );
    }
  },

  createUnit(actor: User, input: SaveUnitInput): Unit {
    assertCan(actor, 'create', 'unit', input.buildingId);

    const building = buildingRepository.findById(input.buildingId, actor.organizationId);
    if (!building) {
      throw new TenantIsolationError('Selected building was not found in your organization.');
    }
    const floor = floorRepository.findById(input.floorId, actor.organizationId);
    if (!floor || floor.buildingId !== building.id) {
      throw new ValidationError('Selected floor does not belong to the chosen building.');
    }

    this.assertWithinUnitLimit(actor.organizationId, 1);
    this.assertUniqueUnitNumber(actor.organizationId, building.id, input.unitNumber);

    if (input.areaSqft <= 0) {
      throw new ValidationError('Area (sq ft) must be greater than zero.');
    }
    if (input.baseRentMinor < 0) {
      throw new ValidationError('Base rent cannot be negative.');
    }

    const customFields = customFieldService.validateAndNormalizeValues(
      actor.organizationId,
      'UNIT',
      input.customFields
    );

    const unit = unitRepository.create(
      {
        id: generateId('unt'),
        organizationId: actor.organizationId,
        buildingId: building.id,
        floorId: floor.id,
        unitNumber: input.unitNumber.trim(),
        type: input.type,
        bedrooms: Math.max(0, Math.floor(input.bedrooms)),
        bathrooms: Math.max(1, Math.floor(input.bathrooms)),
        areaSqft: Math.round(input.areaSqft),
        furnished: input.furnished,
        baseRentMinor: Math.round(input.baseRentMinor),
        status: input.status,
        customFields,
        photos: input.photos,
        archived: false,
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'UNIT',
      entityId: unit.id,
      before: null,
      after: {
        buildingId: unit.buildingId,
        floorId: unit.floorId,
        unitNumber: unit.unitNumber,
        type: unit.type,
        status: unit.status,
        baseRentMinor: unit.baseRentMinor,
      },
    });

    eventBus.emit('unit.created', {
      organizationId: actor.organizationId,
      entityId: unit.id,
      actorId: actor.id,
      data: {
        buildingId: unit.buildingId,
        floorId: unit.floorId,
        unitNumber: unit.unitNumber,
        type: unit.type,
        status: unit.status,
      },
    });

    return unit;
  },

  previewBulkUnits(
    actor: User,
    buildingId: string,
    prefix: string,
    startNumber: number,
    endNumber: number
  ): BulkAddPreviewItem[] {
    if (!buildingId || endNumber < startNumber) {
      return [];
    }
    if (endNumber - startNumber > 200) {
      return [];
    }
    const existingUnits = unitRepository.findAllByBuilding(buildingId, actor.organizationId);
    const existingSet = new Set(existingUnits.map((u) => normalizeUnitNumber(u.unitNumber)));

    const items: BulkAddPreviewItem[] = [];
    for (let n = startNumber; n <= endNumber; n++) {
      const unitNumber = `${prefix.trim()}${n}`;
      const isDuplicate = existingSet.has(normalizeUnitNumber(unitNumber));
      items.push({
        unitNumber,
        isDuplicate,
        reason: isDuplicate ? 'Already exists in building' : undefined,
      });
    }
    return items;
  },

  bulkCreateUnits(actor: User, input: BulkAddInput): Unit[] {
    assertCan(actor, 'create', 'unit', input.buildingId);

    const building = buildingRepository.findById(input.buildingId, actor.organizationId);
    if (!building) {
      throw new TenantIsolationError('Selected building was not found.');
    }
    const floor = floorRepository.findById(input.floorId, actor.organizationId);
    if (!floor || floor.buildingId !== building.id) {
      throw new ValidationError('Selected floor does not belong to the chosen building.');
    }

    if (!Number.isInteger(input.startNumber) || !Number.isInteger(input.endNumber)) {
      throw new ValidationError('Start and end unit numbers must be whole integers.');
    }
    if (input.endNumber < input.startNumber) {
      throw new ValidationError('End number must be greater than or equal to start number.');
    }
    if (input.endNumber - input.startNumber + 1 > 100) {
      throw new ValidationError('Bulk add supports up to 100 units per batch.');
    }
    if (input.areaSqft <= 0) {
      throw new ValidationError('Area (sq ft) must be greater than zero.');
    }

    const customFields = customFieldService.validateAndNormalizeValues(
      actor.organizationId,
      'UNIT',
      input.customFields
    );

    const preview = this.previewBulkUnits(
      actor,
      building.id,
      input.prefix,
      input.startNumber,
      input.endNumber
    );
    const duplicates = preview.filter((p) => p.isDuplicate);
    if (duplicates.length > 0 && !input.skipDuplicates) {
      throw new ValidationError(
        `Duplicate unit numbers detected (${duplicates
          .slice(0, 5)
          .map((d) => d.unitNumber)
          .join(', ')}${duplicates.length > 5 ? '...' : ''}). Enable "Skip duplicates" or adjust the range.`
      );
    }

    const toCreate = preview.filter((p) => !p.isDuplicate);
    if (toCreate.length === 0) {
      throw new ValidationError('No non-duplicate units remain to create.');
    }

    // Check organization unit limit BEFORE creating anything
    this.assertWithinUnitLimit(actor.organizationId, toCreate.length);

    const now = new Date().toISOString();
    const newUnits: Unit[] = toCreate.map((item) => ({
      id: generateId('unt'),
      organizationId: actor.organizationId,
      buildingId: building.id,
      floorId: floor.id,
      unitNumber: item.unitNumber,
      type: input.type,
      bedrooms: Math.max(0, Math.floor(input.bedrooms)),
      bathrooms: Math.max(1, Math.floor(input.bathrooms)),
      areaSqft: Math.round(input.areaSqft),
      furnished: input.furnished,
      baseRentMinor: Math.round(input.baseRentMinor),
      status: input.status,
      customFields: { ...customFields },
      photos: [],
      archived: false,
      createdAt: now,
    }));

    const created = unitRepository.createMany(newUnits, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'UNIT',
      entityId: building.id,
      before: null,
      after: {
        bulkCount: created.length,
        buildingId: building.id,
        floorId: floor.id,
        unitNumbers: created.map((u) => u.unitNumber),
      },
    });

    eventBus.emit('unit.bulk_created', {
      organizationId: actor.organizationId,
      entityId: building.id,
      actorId: actor.id,
      data: {
        buildingId: building.id,
        floorId: floor.id,
        count: created.length,
        unitIds: created.map((u) => u.id),
      },
    });

    return created;
  },

  updateUnit(actor: User, unitId: string, input: SaveUnitInput): Unit {
    const existing = this.getUnitById(actor, unitId);
    assertCan(actor, 'update', 'unit', existing.buildingId);
    assertCan(actor, 'update', 'unit', input.buildingId);

    const building = buildingRepository.findById(input.buildingId, actor.organizationId);
    if (!building) {
      throw new TenantIsolationError('Building not found.');
    }
    const floor = floorRepository.findById(input.floorId, actor.organizationId);
    if (!floor || floor.buildingId !== building.id) {
      throw new ValidationError('Selected floor does not belong to the chosen building.');
    }

    this.assertUniqueUnitNumber(actor.organizationId, building.id, input.unitNumber, unitId);

    if (input.areaSqft <= 0) {
      throw new ValidationError('Area (sq ft) must be greater than zero.');
    }
    if (input.baseRentMinor < 0) {
      throw new ValidationError('Base rent cannot be negative.');
    }

    const customFields = customFieldService.validateAndNormalizeValues(
      actor.organizationId,
      'UNIT',
      input.customFields
    );

    const updated = unitRepository.update(
      unitId,
      {
        buildingId: building.id,
        floorId: floor.id,
        unitNumber: input.unitNumber.trim(),
        type: input.type,
        bedrooms: Math.max(0, Math.floor(input.bedrooms)),
        bathrooms: Math.max(1, Math.floor(input.bathrooms)),
        areaSqft: Math.round(input.areaSqft),
        furnished: input.furnished,
        baseRentMinor: Math.round(input.baseRentMinor),
        status: input.status,
        customFields,
        photos: input.photos,
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'UNIT',
      entityId: unitId,
      before: {
        unitNumber: existing.unitNumber,
        status: existing.status,
        baseRentMinor: existing.baseRentMinor,
        buildingId: existing.buildingId,
      },
      after: {
        unitNumber: updated.unitNumber,
        status: updated.status,
        baseRentMinor: updated.baseRentMinor,
        buildingId: updated.buildingId,
      },
    });

    eventBus.emit('unit.updated', {
      organizationId: actor.organizationId,
      entityId: unitId,
      actorId: actor.id,
      data: {
        buildingId: updated.buildingId,
        unitNumber: updated.unitNumber,
        status: updated.status,
        previousStatus: existing.status,
      },
    });

    return updated;
  },

  duplicateUnit(actor: User, sourceUnitId: string, newUnitNumber: string): Unit {
    const source = this.getUnitById(actor, sourceUnitId);
    return this.createUnit(actor, {
      buildingId: source.buildingId,
      floorId: source.floorId,
      unitNumber: newUnitNumber,
      type: source.type,
      bedrooms: source.bedrooms,
      bathrooms: source.bathrooms,
      areaSqft: source.areaSqft,
      furnished: source.furnished,
      baseRentMinor: source.baseRentMinor,
      status: 'VACANT',
      customFields: { ...source.customFields },
      photos: [...source.photos],
    });
  },

  archiveUnit(actor: User, unitId: string): Unit {
    const existing = this.getUnitById(actor, unitId);
    assertCan(actor, 'archive', 'unit', existing.buildingId);

    const updated = unitRepository.update(unitId, { archived: true }, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'ARCHIVE',
      entity: 'UNIT',
      entityId: unitId,
      before: { archived: false, unitNumber: existing.unitNumber, buildingId: existing.buildingId },
      after: { archived: true, unitNumber: updated.unitNumber, buildingId: updated.buildingId },
    });

    eventBus.emit('unit.archived', {
      organizationId: actor.organizationId,
      entityId: unitId,
      actorId: actor.id,
      data: { buildingId: updated.buildingId, unitNumber: updated.unitNumber },
    });

    return updated;
  },

  restoreUnit(actor: User, unitId: string): Unit {
    const existing = this.getUnitById(actor, unitId);
    assertCan(actor, 'archive', 'unit', existing.buildingId);

    this.assertWithinUnitLimit(actor.organizationId, 1);

    const updated = unitRepository.update(unitId, { archived: false }, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'RESTORE',
      entity: 'UNIT',
      entityId: unitId,
      before: { archived: true, unitNumber: existing.unitNumber, buildingId: existing.buildingId },
      after: { archived: false, unitNumber: updated.unitNumber, buildingId: updated.buildingId },
    });

    eventBus.emit('unit.restored', {
      organizationId: actor.organizationId,
      entityId: unitId,
      actorId: actor.id,
      data: { buildingId: updated.buildingId, unitNumber: updated.unitNumber },
    });

    return updated;
  },

  exportUnitsCsv(
    actor: User,
    units: Unit[],
    buildings: Building[],
    floors: Floor[],
    customFields: CustomFieldDefinition[],
    currency: CurrencyCode
  ): string {
    assertCan(actor, 'export', 'unit');
    const buildingMap = new Map(buildings.map((b) => [b.id, b.name]));
    const floorMap = new Map(floors.map((f) => [f.id, f.label]));

    const headers = [
      'Unit Number',
      'Building',
      'Floor',
      'Type',
      'Status',
      'Bedrooms',
      'Bathrooms',
      'Area (sqft)',
      'Furnished',
      `Base Rent (${currency})`,
      'Archived',
      ...customFields.map((cf) => cf.label),
    ];

    const rows = units.map((u) => [
      u.unitNumber,
      buildingMap.get(u.buildingId) ?? u.buildingId,
      floorMap.get(u.floorId) ?? u.floorId,
      u.type,
      u.status,
      u.bedrooms,
      u.bathrooms,
      u.areaSqft,
      u.furnished ? 'Yes' : 'No',
      fromMinorUnits(u.baseRentMinor, currency),
      u.archived ? 'Yes' : 'No',
      ...customFields.map((cf) => {
        const val = u.customFields[cf.key];
        if (val === undefined || val === null) return '';
        if (typeof val === 'boolean') return val ? 'Yes' : 'No';
        return val;
      }),
    ]);

    return buildCsv(headers, rows);
  },
};
