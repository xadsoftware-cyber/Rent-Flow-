/**
 * Building and Floor business service.
 * Enforces building manager scoping, manager-building assignment sync,
 * custom field validation, non-empty floor deletion protection, and audit/event logging.
 */
import type { Building, CustomFieldValues, Floor, User } from '@/src/domain/types';
import { AuthorizationError, TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  buildingRepository,
  floorRepository,
  unitRepository,
  userRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { customFieldService } from './customFieldService';
import { eventBus } from './eventBus';
import { assertCan, can } from './permissionService';

export interface SaveBuildingInput {
  name: string;
  address: string;
  city: string;
  managerIds: string[];
  amenities: string[];
  photos: string[];
  customFields: CustomFieldValues;
}

function syncManagersForBuilding(
  organizationId: string,
  buildingId: string,
  managerIds: string[]
): void {
  const users = userRepository.findAll(organizationId).filter((u) => u.role === 'BUILDING_MANAGER');
  for (const mgr of users) {
    const shouldAssign = managerIds.includes(mgr.id);
    const isAssigned = mgr.assignedBuildingIds.includes(buildingId);
    if (shouldAssign && !isAssigned) {
      userRepository.update(
        mgr.id,
        { assignedBuildingIds: [...mgr.assignedBuildingIds, buildingId] },
        organizationId
      );
    } else if (!shouldAssign && isAssigned) {
      userRepository.update(
        mgr.id,
        { assignedBuildingIds: mgr.assignedBuildingIds.filter((id) => id !== buildingId) },
        organizationId
      );
    }
  }
}

export const buildingService = {
  listBuildings(actor: User, includeArchived = true): Building[] {
    assertCan(actor, 'view', 'building');
    let buildings = buildingRepository.findAll(actor.organizationId);

    if (actor.role === 'BUILDING_MANAGER') {
      const assigned = new Set(actor.assignedBuildingIds);
      buildings = buildings.filter((b) => assigned.has(b.id));
    }

    if (!includeArchived) {
      buildings = buildings.filter((b) => b.status === 'ACTIVE');
    }

    return buildings;
  },

  getBuildingById(actor: User, buildingId: string): Building {
    assertCan(actor, 'view', 'building');
    const building = buildingRepository.findById(buildingId, actor.organizationId);
    if (!building) {
      throw new TenantIsolationError('Building not found in your organization.');
    }
    if (!can(actor, 'view', 'building', building.id)) {
      throw new AuthorizationError('You are not assigned to manage this building.');
    }
    return building;
  },

  createBuilding(actor: User, input: SaveBuildingInput): Building {
    assertCan(actor, 'create', 'building');
    const name = input.name.trim();
    const address = input.address.trim();
    const city = input.city.trim();

    if (!name || !address || !city) {
      throw new ValidationError('Building name, address, and city are required.');
    }

    const customFields = customFieldService.validateAndNormalizeValues(
      actor.organizationId,
      'BUILDING',
      input.customFields
    );

    const building = buildingRepository.create(
      {
        id: generateId('bld'),
        organizationId: actor.organizationId,
        name,
        address,
        city,
        managerIds: input.managerIds,
        amenities: input.amenities.map((a) => a.trim()).filter(Boolean),
        photos: input.photos,
        customFields,
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      },
      actor.organizationId
    );

    // Create default Ground/1st Floor so immediate unit creation works cleanly
    floorRepository.create(
      {
        id: generateId('flr'),
        organizationId: actor.organizationId,
        buildingId: building.id,
        number: 1,
        label: 'Floor 1',
      },
      actor.organizationId
    );

    syncManagersForBuilding(actor.organizationId, building.id, input.managerIds);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'BUILDING',
      entityId: building.id,
      before: null,
      after: { name: building.name, city: building.city, address: building.address },
    });

    eventBus.emit('building.created', {
      organizationId: actor.organizationId,
      entityId: building.id,
      actorId: actor.id,
      data: { name: building.name, city: building.city },
    });

    return building;
  },

  updateBuilding(actor: User, buildingId: string, input: SaveBuildingInput): Building {
    const existing = this.getBuildingById(actor, buildingId);
    assertCan(actor, 'update', 'building', buildingId);

    const name = input.name.trim();
    const address = input.address.trim();
    const city = input.city.trim();

    if (!name || !address || !city) {
      throw new ValidationError('Building name, address, and city are required.');
    }

    const customFields = customFieldService.validateAndNormalizeValues(
      actor.organizationId,
      'BUILDING',
      input.customFields
    );

    const nextManagers = actor.role === 'AGENCY_ADMIN' ? input.managerIds : existing.managerIds;

    const updated = buildingRepository.update(
      buildingId,
      {
        name,
        address,
        city,
        managerIds: nextManagers,
        amenities: input.amenities.map((a) => a.trim()).filter(Boolean),
        photos: input.photos,
        customFields,
      },
      actor.organizationId
    );

    if (actor.role === 'AGENCY_ADMIN') {
      syncManagersForBuilding(actor.organizationId, buildingId, nextManagers);
    }

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'BUILDING',
      entityId: buildingId,
      before: { name: existing.name, city: existing.city, address: existing.address },
      after: { name: updated.name, city: updated.city, address: updated.address },
    });

    eventBus.emit('building.updated', {
      organizationId: actor.organizationId,
      entityId: buildingId,
      actorId: actor.id,
      data: { name: updated.name, city: updated.city },
    });

    return updated;
  },

  archiveBuilding(actor: User, buildingId: string): Building {
    const existing = this.getBuildingById(actor, buildingId);
    assertCan(actor, 'archive', 'building', buildingId);

    const updated = buildingRepository.update(
      buildingId,
      { status: 'ARCHIVED' },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'ARCHIVE',
      entity: 'BUILDING',
      entityId: buildingId,
      before: { status: existing.status, name: existing.name },
      after: { status: 'ARCHIVED', name: updated.name },
    });

    eventBus.emit('building.archived', {
      organizationId: actor.organizationId,
      entityId: buildingId,
      actorId: actor.id,
      data: { name: updated.name },
    });

    return updated;
  },

  restoreBuilding(actor: User, buildingId: string): Building {
    const existing = this.getBuildingById(actor, buildingId);
    assertCan(actor, 'archive', 'building', buildingId);

    const updated = buildingRepository.update(
      buildingId,
      { status: 'ACTIVE' },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'RESTORE',
      entity: 'BUILDING',
      entityId: buildingId,
      before: { status: existing.status, name: existing.name },
      after: { status: 'ACTIVE', name: updated.name },
    });

    eventBus.emit('building.restored', {
      organizationId: actor.organizationId,
      entityId: buildingId,
      actorId: actor.id,
      data: { name: updated.name },
    });

    return updated;
  },

  listFloors(actor: User, buildingId: string): Floor[] {
    this.getBuildingById(actor, buildingId);
    return floorRepository.findAllByBuilding(buildingId, actor.organizationId);
  },

  listAllAccessibleFloors(actor: User): Floor[] {
    assertCan(actor, 'view', 'floor');
    const floors = floorRepository.findAll(actor.organizationId);
    if (actor.role === 'BUILDING_MANAGER') {
      const allowed = new Set(actor.assignedBuildingIds);
      return floors.filter((f) => allowed.has(f.buildingId));
    }
    return floors;
  },

  addFloor(actor: User, buildingId: string, label: string, explicitNumber?: number): Floor {
    this.getBuildingById(actor, buildingId);
    assertCan(actor, 'create', 'floor', buildingId);

    const cleanLabel = label.trim();
    if (!cleanLabel) {
      throw new ValidationError('Floor label is required.');
    }

    const existing = floorRepository.findAllByBuilding(buildingId, actor.organizationId);
    const nextNumber =
      explicitNumber !== undefined
        ? explicitNumber
        : existing.length > 0
          ? Math.max(...existing.map((f) => f.number)) + 1
          : 1;

    const floor = floorRepository.create(
      {
        id: generateId('flr'),
        organizationId: actor.organizationId,
        buildingId,
        number: nextNumber,
        label: cleanLabel,
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'FLOOR',
      entityId: floor.id,
      before: null,
      after: { buildingId, number: floor.number, label: floor.label },
    });

    eventBus.emit('floor.created', {
      organizationId: actor.organizationId,
      entityId: floor.id,
      actorId: actor.id,
      data: { buildingId, number: floor.number, label: floor.label },
    });

    return floor;
  },

  renameFloor(actor: User, floorId: string, label: string): Floor {
    const existing = floorRepository.findById(floorId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Floor not found in your organization.');
    }
    assertCan(actor, 'update', 'floor', existing.buildingId);

    const cleanLabel = label.trim();
    if (!cleanLabel) {
      throw new ValidationError('Floor label cannot be empty.');
    }

    const updated = floorRepository.update(floorId, { label: cleanLabel }, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'FLOOR',
      entityId: floorId,
      before: { label: existing.label, buildingId: existing.buildingId },
      after: { label: updated.label, buildingId: updated.buildingId },
    });

    eventBus.emit('floor.updated', {
      organizationId: actor.organizationId,
      entityId: floorId,
      actorId: actor.id,
      data: { buildingId: existing.buildingId, label: updated.label },
    });

    return updated;
  },

  reorderFloors(actor: User, buildingId: string, orderedFloorIds: string[]): Floor[] {
    this.getBuildingById(actor, buildingId);
    assertCan(actor, 'update', 'floor', buildingId);

    const current = floorRepository.findAllByBuilding(buildingId, actor.organizationId);
    const byId = new Map(current.map((f) => [f.id, f]));

    const reordered: Floor[] = orderedFloorIds
      .map((id, idx) => {
        const floor = byId.get(id);
        return floor ? { ...floor, number: idx + 1 } : null;
      })
      .filter((f): f is Floor => f !== null);

    floorRepository.updateMany(reordered, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'FLOOR',
      entityId: buildingId,
      before: { order: current.map((f) => ({ id: f.id, number: f.number })) },
      after: { order: reordered.map((f) => ({ id: f.id, number: f.number })) },
    });

    return reordered;
  },

  deleteFloor(actor: User, floorId: string): void {
    const existing = floorRepository.findById(floorId, actor.organizationId);
    if (!existing) {
      throw new TenantIsolationError('Floor not found in your organization.');
    }
    assertCan(actor, 'delete', 'floor', existing.buildingId);

    const unitsOnFloor = unitRepository.findAllByFloor(floorId, actor.organizationId);
    if (unitsOnFloor.length > 0) {
      throw new ValidationError(
        `Cannot remove "${existing.label}" because it still contains ${unitsOnFloor.length} unit(s). Move or remove those units first.`
      );
    }

    floorRepository.delete(floorId, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'DELETE',
      entity: 'FLOOR',
      entityId: floorId,
      before: { label: existing.label, buildingId: existing.buildingId },
      after: null,
    });

    eventBus.emit('floor.deleted', {
      organizationId: actor.organizationId,
      entityId: floorId,
      actorId: actor.id,
      data: { buildingId: existing.buildingId, label: existing.label },
    });
  },
};
