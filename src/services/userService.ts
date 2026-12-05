/**
 * User and Invite management service scoped strictly to the active organization.
 * Handles team listing, inviting new users with role/building assignments,
 * role updates, and account enable/disable actions.
 */
import type { Invite, Role, User, UserStatus } from '@/src/domain/types';
import { ValidationError } from '@/src/lib/errors';
import { hashPassword } from '@/src/lib/hash';
import { generateId, generateToken } from '@/src/lib/id';
import { buildingRepository, inviteRepository, userRepository } from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { assertCan } from './permissionService';

export interface InviteUserInput {
  email: string;
  name?: string;
  role: Exclude<Role, 'SUPER_ADMIN'>;
  assignedBuildingIds?: string[];
}

export const userService = {
  listUsers(actor: User): User[] {
    assertCan(actor, 'view', 'user');
    return userRepository.findAll(actor.organizationId);
  },

  listManagersForBuildingAssignment(actor: User): User[] {
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'BUILDING_MANAGER') {
      return [];
    }
    return userRepository
      .findAll(actor.organizationId)
      .filter((u) => u.role === 'BUILDING_MANAGER' && u.status === 'ACTIVE');
  },

  getUserMapForOrganization(actor: User): Map<string, User> {
    const users = userRepository.findAll(actor.organizationId);
    return new Map(users.map((u) => [u.id, u]));
  },

  listInvites(actor: User): Invite[] {
    assertCan(actor, 'view', 'user');
    return inviteRepository.findAll(actor.organizationId);
  },

  inviteUser(
    actor: User,
    input: InviteUserInput
  ): { user: User; invite: Invite; invitePath: string } {
    assertCan(actor, 'manage_users', 'user');

    const email = input.email.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new ValidationError('Please enter a valid email address.');
    }

    const existing = userRepository.findByEmailForAuth(email);
    if (existing) {
      throw new ValidationError(`A user with email "${email}" already exists.`);
    }

    const assignedBuildingIds =
      input.role === 'BUILDING_MANAGER' ? input.assignedBuildingIds ?? [] : [];

    const now = new Date().toISOString();
    const user = userRepository.create(
      {
        id: generateId('usr'),
        organizationId: actor.organizationId,
        name: input.name?.trim() || email.split('@')[0],
        email,
        phone: '',
        role: input.role,
        passwordHash: hashPassword(generateToken('tmp')),
        status: 'INVITED',
        assignedBuildingIds,
        language: 'en',
        createdAt: now,
      },
      actor.organizationId
    );

    const token = generateToken('inv');
    const invite = inviteRepository.create(
      {
        id: generateId('inv'),
        organizationId: actor.organizationId,
        email,
        role: input.role,
        token,
        assignedBuildingIds,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        acceptedAt: null,
      },
      actor.organizationId
    );

    // Sync manager assignment onto buildings
    if (input.role === 'BUILDING_MANAGER' && assignedBuildingIds.length > 0) {
      for (const bId of assignedBuildingIds) {
        const b = buildingRepository.findById(bId, actor.organizationId);
        if (b && !b.managerIds.includes(user.id)) {
          buildingRepository.update(
            b.id,
            { managerIds: [...b.managerIds, user.id] },
            actor.organizationId
          );
        }
      }
    }

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'INVITE',
      entity: 'USER',
      entityId: user.id,
      before: null,
      after: { email: user.email, role: user.role, assignedBuildingIds },
    });

    eventBus.emit('user.invited', {
      organizationId: actor.organizationId,
      entityId: user.id,
      actorId: actor.id,
      data: { email: user.email, role: user.role, inviteId: invite.id },
    });

    return {
      user,
      invite,
      invitePath: `/invite/${token}`,
    };
  },

  updateUser(
    actor: User,
    userId: string,
    patch: {
      role?: Exclude<Role, 'SUPER_ADMIN'>;
      status?: Extract<UserStatus, 'ACTIVE' | 'DISABLED'>;
      assignedBuildingIds?: string[];
      name?: string;
    }
  ): User {
    assertCan(actor, 'manage_users', 'user');
    const existing = userRepository.findById(userId, actor.organizationId);
    if (!existing) {
      throw new ValidationError('User not found in your organization.');
    }
    if (existing.id === actor.id && patch.status === 'DISABLED') {
      throw new ValidationError('You cannot disable your own active administrator account.');
    }
    if (existing.id === actor.id && patch.role && patch.role !== actor.role) {
      throw new ValidationError('You cannot downgrade your own administrator role.');
    }

    const nextRole = patch.role ?? existing.role;
    const nextAssignedBuildings =
      nextRole === 'BUILDING_MANAGER'
        ? patch.assignedBuildingIds ?? existing.assignedBuildingIds
        : [];

    const updated = userRepository.update(
      userId,
      {
        role: nextRole,
        status: patch.status ?? existing.status,
        assignedBuildingIds: nextAssignedBuildings,
        name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
      },
      actor.organizationId
    );

    // Keep building.managerIds consistent with user.assignedBuildingIds
    const allBuildings = buildingRepository.findAll(actor.organizationId);
    for (const b of allBuildings) {
      const shouldHave = nextRole === 'BUILDING_MANAGER' && nextAssignedBuildings.includes(b.id);
      const currentlyHas = b.managerIds.includes(userId);
      if (shouldHave && !currentlyHas) {
        buildingRepository.update(
          b.id,
          { managerIds: [...b.managerIds, userId] },
          actor.organizationId
        );
      } else if (!shouldHave && currentlyHas) {
        buildingRepository.update(
          b.id,
          { managerIds: b.managerIds.filter((id) => id !== userId) },
          actor.organizationId
        );
      }
    }

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'USER',
      entityId: updated.id,
      before: {
        role: existing.role,
        status: existing.status,
        assignedBuildingIds: existing.assignedBuildingIds,
      },
      after: {
        role: updated.role,
        status: updated.status,
        assignedBuildingIds: updated.assignedBuildingIds,
      },
    });

    eventBus.emit('user.updated', {
      organizationId: actor.organizationId,
      entityId: updated.id,
      actorId: actor.id,
      data: { role: updated.role, status: updated.status },
    });

    return updated;
  },
};
