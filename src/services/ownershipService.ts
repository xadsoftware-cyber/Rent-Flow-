/**
 * Unit ownership and co-ownership service.
 * Enforces exact 100% total ownership shares per unit, preserves historical
 * ownership slices with endDate tracking, and emits ownership.changed events.
 */
import type { OwnerProfile, Ownership, User } from '@/src/domain/types';
import { todayIsoDate } from '@/src/lib/date';
import { TenantIsolationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  ownerRepository,
  ownershipRepository,
  unitRepository,
  userRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { notificationService } from './notificationService';
import { assertCan } from './permissionService';

export interface OwnershipShareInput {
  ownerId: string;
  sharePercent: number;
}

export interface EnrichedOwnershipItem {
  ownership: Ownership;
  owner: OwnerProfile | null;
}

export const ownershipService = {
  getUnitOwnerships(
    actor: User,
    unitId: string,
    includeHistorical = false
  ): EnrichedOwnershipItem[] {
    const unit = unitRepository.findById(unitId, actor.organizationId);
    if (!unit) {
      throw new TenantIsolationError('Unit not found in your organization.');
    }
    assertCan(actor, 'view', 'ownership', unit.buildingId);

    const rows = ownershipRepository.findAllByUnit(unitId, includeHistorical, actor.organizationId);
    const owners = ownerRepository.findAll(actor.organizationId);
    const ownerMap = new Map(owners.map((o) => [o.id, o]));

    return rows.map((ownership) => ({
      ownership,
      owner: ownerMap.get(ownership.ownerId) ?? null,
    }));
  },

  setUnitOwnerships(
    actor: User,
    unitId: string,
    shares: OwnershipShareInput[]
  ): EnrichedOwnershipItem[] {
    const unit = unitRepository.findById(unitId, actor.organizationId);
    if (!unit) {
      throw new TenantIsolationError('Unit not found in your organization.');
    }
    assertCan(actor, 'update', 'ownership', unit.buildingId);

    if (shares.length === 0) {
      throw new ValidationError('Assign at least one owner totaling 100%.');
    }

    const seenOwners = new Set<string>();
    let totalPercentBasisPoints = 0;

    for (const item of shares) {
      if (!item.ownerId) {
        throw new ValidationError('Select an owner for every ownership share row.');
      }
      if (seenOwners.has(item.ownerId)) {
        throw new ValidationError('Duplicate owner in co-ownership list. Combine into a single row.');
      }
      seenOwners.add(item.ownerId);

      const owner = ownerRepository.findById(item.ownerId, actor.organizationId);
      if (!owner) {
        throw new TenantIsolationError('Selected owner does not belong to your organization.');
      }
      if (owner.status !== 'ACTIVE') {
        throw new ValidationError(`Owner "${owner.fullName}" is inactive and cannot hold active shares.`);
      }

      if (!Number.isFinite(item.sharePercent) || item.sharePercent <= 0 || item.sharePercent > 100) {
        throw new ValidationError('Each ownership share percentage must be greater than 0 and up to 100.');
      }

      totalPercentBasisPoints += Math.round(item.sharePercent * 100);
    }

    if (totalPercentBasisPoints !== 10000) {
      const currentTotal = (totalPercentBasisPoints / 100).toFixed(2).replace(/\.00$/, '');
      throw new ValidationError(
        `Total ownership shares across all owners must equal exactly 100% (currently ${currentTotal}%).`
      );
    }

    const today = todayIsoDate();
    const previousActive = ownershipRepository.findAllByUnit(unitId, false, actor.organizationId);

    for (const prev of previousActive) {
      ownershipRepository.update(prev.id, { endDate: today }, actor.organizationId);
    }

    const created: Ownership[] = [];
    for (const item of shares) {
      const normalizedShare = Math.round(item.sharePercent * 100) / 100;
      const record = ownershipRepository.create(
        {
          id: generateId('own_sh'),
          organizationId: actor.organizationId,
          unitId,
          ownerId: item.ownerId,
          sharePercent: normalizedShare,
          startDate: today,
        },
        actor.organizationId
      );
      created.push(record);
    }

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'OWNERSHIP',
      entityId: unitId,
      before: {
        buildingId: unit.buildingId,
        shares: previousActive.map((s) => ({ ownerId: s.ownerId, sharePercent: s.sharePercent })),
      },
      after: {
        buildingId: unit.buildingId,
        shares: created.map((s) => ({ ownerId: s.ownerId, sharePercent: s.sharePercent })),
      },
    });

    eventBus.emit('ownership.changed', {
      organizationId: actor.organizationId,
      entityId: unitId,
      actorId: actor.id,
      data: {
        unitId,
        buildingId: unit.buildingId,
        unitNumber: unit.unitNumber,
        shares: created.map((s) => ({ ownerId: s.ownerId, sharePercent: s.sharePercent })),
      },
    });

    // Notify affected portal owners and agency admins
    const affectedOwnerUserIds = created
      .map((c) => ownerRepository.findById(c.ownerId, actor.organizationId)?.userId)
      .filter((id): id is string => Boolean(id));

    if (affectedOwnerUserIds.length > 0) {
      notificationService.notifyUsers({
        organizationId: actor.organizationId,
        actorId: actor.id,
        userIds: affectedOwnerUserIds,
        title: `Ownership updated for Unit ${unit.unitNumber}`,
        body: 'Your unit co-ownership allocation was updated by property management.',
        link: '/portal',
      });
    }

    const adminIds = userRepository
      .findAll(actor.organizationId)
      .filter((u) => u.role === 'AGENCY_ADMIN' && u.status === 'ACTIVE' && u.id !== actor.id)
      .map((u) => u.id);
    if (adminIds.length > 0) {
      notificationService.notifyUsers({
        organizationId: actor.organizationId,
        actorId: actor.id,
        userIds: adminIds,
        title: `Unit ${unit.unitNumber} ownership changed`,
        body: `Updated to ${created.length} owner(s) totaling 100%.`,
        link: `/units/${unitId}`,
      });
    }

    return this.getUnitOwnerships(actor, unitId, false);
  },
};
