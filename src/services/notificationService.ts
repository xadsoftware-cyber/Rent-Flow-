/**
 * Notification & NotificationPreference service.
 * Manages in-app notification inbox delivery, deduplication, unread counters,
 * and per-tenant / per-owner channel, language, and quiet-hour preferences.
 */
import type {
  Notification,
  NotificationChannels,
  NotificationPreference,
  NotificationProfileType,
  User,
} from '@/src/domain/types';
import { AuthorizationError, ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import {
  notificationPreferenceRepository,
  notificationRepository,
  ownerRepository,
  tenantRepository,
  vendorRepository,
} from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { assertCan } from './permissionService';

export interface SaveNotificationPreferenceInput {
  profileType: NotificationProfileType;
  profileId: string;
  channels: NotificationChannels;
  language: 'en' | 'ar';
  quietHoursStart: string;
  quietHoursEnd: string;
}

export interface DispatchNotificationInput {
  organizationId: string;
  actorId: string;
  userIds: string[];
  title: string;
  body: string;
  link: string;
  dedupeKey?: string;
  scheduledFor?: string;
}

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

function assertCanAccessProfilePreference(
  actor: User,
  profileType: NotificationProfileType,
  profileId: string,
  write: boolean
): string | undefined {
  if (actor.role === 'TENANT') {
    if (profileType !== 'TENANT') {
      throw new AuthorizationError('Tenants can only access their own notification preferences.');
    }
    const tenant = tenantRepository.findById(profileId, actor.organizationId);
    if (!tenant || tenant.userId !== actor.id) {
      throw new AuthorizationError('You do not have permission to access this profile.');
    }
    return tenant.userId;
  }

  if (actor.role === 'OWNER') {
    if (profileType !== 'OWNER') {
      throw new AuthorizationError('Owners can only access their own notification preferences.');
    }
    const owner = ownerRepository.findById(profileId, actor.organizationId);
    if (!owner || owner.userId !== actor.id) {
      throw new AuthorizationError('You do not have permission to access this profile.');
    }
    return owner.userId;
  }

  if (actor.role === 'VENDOR') {
    if (profileType !== 'VENDOR') {
      throw new AuthorizationError('Vendors can only access their own notification preferences.');
    }
    const vendor = vendorRepository.findById(profileId, actor.organizationId);
    if (!vendor || vendor.userId !== actor.id) {
      throw new AuthorizationError('You do not have permission to access this profile.');
    }
    return vendor.userId;
  }

  const permResource =
    profileType === 'TENANT' ? 'tenant' : profileType === 'OWNER' ? 'owner' : 'vendor';
  assertCan(actor, write ? 'update' : 'view', permResource);

  if (profileType === 'TENANT') {
    const tenant = tenantRepository.findById(profileId, actor.organizationId);
    if (!tenant) {
      throw new ValidationError('Tenant profile not found.');
    }
    return tenant.userId;
  }

  if (profileType === 'VENDOR') {
    const vendor = vendorRepository.findById(profileId, actor.organizationId);
    if (!vendor) {
      throw new ValidationError('Vendor profile not found.');
    }
    return vendor.userId;
  }

  const owner = ownerRepository.findById(profileId, actor.organizationId);
  if (!owner) {
    throw new ValidationError('Owner profile not found.');
  }
  return owner.userId;
}

export const notificationService = {
  listForUser(actor: User): Notification[] {
    if (!actor || actor.status !== 'ACTIVE') return [];
    return notificationRepository.findAllForUser(actor.id, actor.organizationId);
  },

  unreadCount(actor: User): number {
    return this.listForUser(actor).filter((n) => !n.read).length;
  },

  markRead(actor: User, notificationId: string): Notification {
    return notificationRepository.markRead(notificationId, actor.id, actor.organizationId);
  },

  markAllRead(actor: User): void {
    notificationRepository.markAllRead(actor.id, actor.organizationId);
  },

  notifyUsers(input: DispatchNotificationInput): Notification[] {
    const uniqueUserIds = Array.from(new Set(input.userIds.filter(Boolean)));
    const created: Notification[] = [];
    const now = new Date().toISOString();

    for (const userId of uniqueUserIds) {
      if (input.dedupeKey) {
        const existing = notificationRepository.findByDedupeKey(
          userId,
          input.dedupeKey,
          input.organizationId
        );
        if (existing) {
          continue;
        }
      }

      const item = notificationRepository.create(
        {
          id: generateId('ntf'),
          organizationId: input.organizationId,
          userId,
          title: input.title,
          body: input.body,
          link: input.link,
          read: false,
          dedupeKey: input.dedupeKey,
          scheduledFor: input.scheduledFor,
          createdAt: now,
        },
        input.organizationId
      );
      created.push(item);

      eventBus.emit('notification.created', {
        organizationId: input.organizationId,
        entityId: item.id,
        actorId: input.actorId,
        data: {
          userId,
          title: item.title,
          link: item.link,
          dedupeKey: input.dedupeKey ?? null,
        },
      });
    }

    return created;
  },

  getPreference(
    actor: User,
    profileType: NotificationProfileType,
    profileId: string
  ): NotificationPreference {
    const linkedUserId = assertCanAccessProfilePreference(actor, profileType, profileId, false);
    const existing = notificationPreferenceRepository.findByProfile(
      profileType,
      profileId,
      actor.organizationId
    );
    if (existing) {
      return existing;
    }

    return {
      id: `npf_default_${profileType.toLowerCase()}_${profileId}`,
      organizationId: actor.organizationId,
      userId: linkedUserId,
      profileType,
      profileId,
      channels: {
        email: true,
        whatsapp: false,
        sms: false,
        inApp: true,
      },
      language: 'en',
      quietHoursStart: '22:00',
      quietHoursEnd: '08:00',
    };
  },

  savePreference(
    actor: User,
    input: SaveNotificationPreferenceInput
  ): NotificationPreference {
    const linkedUserId = assertCanAccessProfilePreference(
      actor,
      input.profileType,
      input.profileId,
      true
    );

    if (!HHMM_REGEX.test(input.quietHoursStart) || !HHMM_REGEX.test(input.quietHoursEnd)) {
      throw new ValidationError('Quiet hours must use valid 24-hour HH:MM format.');
    }

    const before = notificationPreferenceRepository.findByProfile(
      input.profileType,
      input.profileId,
      actor.organizationId
    );

    const saved = notificationPreferenceRepository.upsert(
      {
        id: before?.id ?? generateId('npf'),
        organizationId: actor.organizationId,
        userId: linkedUserId,
        profileType: input.profileType,
        profileId: input.profileId,
        channels: {
          email: Boolean(input.channels.email),
          whatsapp: Boolean(input.channels.whatsapp),
          sms: Boolean(input.channels.sms),
          inApp: Boolean(input.channels.inApp),
        },
        language: input.language === 'ar' ? 'ar' : 'en',
        quietHoursStart: input.quietHoursStart,
        quietHoursEnd: input.quietHoursEnd,
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: before ? 'UPDATE' : 'CREATE',
      entity: 'NOTIFICATION_PREFERENCE',
      entityId: saved.id,
      before: before
        ? {
            channels: before.channels,
            language: before.language,
            quietHoursStart: before.quietHoursStart,
            quietHoursEnd: before.quietHoursEnd,
          }
        : null,
      after: {
        profileType: saved.profileType,
        profileId: saved.profileId,
        channels: saved.channels,
        language: saved.language,
        quietHoursStart: saved.quietHoursStart,
        quietHoursEnd: saved.quietHoursEnd,
      },
    });

    return saved;
  },
};
