/**
 * Authentication, session hydration, password reset, and invite acceptance service.
 * Enforces organization suspension checks and binds active repository tenant scope.
 */
import type { LanguageCode, Organization, User } from '@/src/domain/types';
import { AuthorizationError, ValidationError } from '@/src/lib/errors';
import { hashPassword, verifyPassword } from '@/src/lib/hash';
import { generateId, generateToken } from '@/src/lib/id';
import {
  inviteRepository,
  notificationRepository,
  organizationRepository,
  ownerRepository,
  passwordResetRepository,
  tenantRepository,
  userRepository,
  vendorRepository,
} from '@/src/repositories';
import { ensureDatabaseInitialized } from '@/src/repositories/seedData';
import { readSession, writeSession } from '@/src/repositories/storageEngine';
import { setActiveTenantOrganizationId } from '@/src/repositories/tenantScope';
import { auditService } from './auditService';
import { eventBus } from './eventBus';

export interface AuthSessionResult {
  user: User;
  organization: Organization | null;
}

export interface InviteContextInfo {
  inviteId: string;
  email: string;
  role: User['role'];
  organizationName: string;
  organizationId: string;
  expired: boolean;
  accepted: boolean;
}

export const authService = {
  hydrateSession(): { session: AuthSessionResult | null; error: string | null } {
    ensureDatabaseInitialized();
    const stored = readSession();
    if (!stored) {
      setActiveTenantOrganizationId(null);
      return { session: null, error: null };
    }

    const user = userRepository.findByIdForAuth(stored.userId);
    if (!user || user.status !== 'ACTIVE') {
      writeSession(null);
      setActiveTenantOrganizationId(null);
      return { session: null, error: null };
    }

    if (user.role === 'SUPER_ADMIN') {
      setActiveTenantOrganizationId('platform');
      return { session: { user, organization: null }, error: null };
    }

    const org = organizationRepository.findById(user.organizationId);
    if (!org) {
      writeSession(null);
      setActiveTenantOrganizationId(null);
      return { session: null, error: 'Your organization record could not be found.' };
    }

    if (org.status === 'SUSPENDED') {
      writeSession(null);
      setActiveTenantOrganizationId(null);
      return {
        session: null,
        error: `Your organization "${org.name}" is currently suspended. Please contact your platform administrator.`,
      };
    }

    setActiveTenantOrganizationId(org.id);
    return { session: { user, organization: org }, error: null };
  },

  login(email: string, password: string): AuthSessionResult {
    ensureDatabaseInitialized();
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !password) {
      throw new ValidationError('Email and password are required.');
    }

    const user = userRepository.findByEmailForAuth(trimmedEmail);
    if (!user) {
      throw new ValidationError('Invalid email or password.');
    }

    if (user.status === 'INVITED') {
      throw new AuthorizationError(
        'Your invitation has not been accepted yet. Please open your invite link to set your password.'
      );
    }

    if (user.status === 'DISABLED') {
      throw new AuthorizationError('Your account has been disabled by an administrator.');
    }

    if (!verifyPassword(password, user.passwordHash)) {
      throw new ValidationError('Invalid email or password.');
    }

    let org: Organization | null = null;
    if (user.role !== 'SUPER_ADMIN') {
      org = organizationRepository.findById(user.organizationId);
      if (!org) {
        throw new AuthorizationError('Organization not found.');
      }
      if (org.status === 'SUSPENDED') {
        throw new AuthorizationError(
          `Your organization "${org.name}" is currently suspended. Login is blocked until reactivated.`
        );
      }
    }

    const tenantScope = user.role === 'SUPER_ADMIN' ? 'platform' : user.organizationId;
    setActiveTenantOrganizationId(tenantScope);
    writeSession({
      userId: user.id,
      organizationId: tenantScope,
      issuedAt: new Date().toISOString(),
    });

    return { user, organization: org };
  },

  logout(): void {
    writeSession(null);
    setActiveTenantOrganizationId(null);
  },

  updateUserLocalePreferences(actor: User, patch: { language?: LanguageCode }): User {
    if (patch.language !== 'en' && patch.language !== 'ar') {
      return actor;
    }
    return userRepository.update(actor.id, { language: patch.language }, actor.organizationId);
  },

  requestPasswordReset(email: string): { token: string; resetPath: string; email: string } {
    ensureDatabaseInitialized();
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      throw new ValidationError('Please enter your account email address.');
    }

    const user = userRepository.findByEmailForAuth(normalized);
    if (!user || user.status === 'DISABLED') {
      throw new ValidationError('No active account found with that email address.');
    }

    const token = generateToken('rst');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    passwordResetRepository.create({
      id: generateId('pwd'),
      organizationId: user.organizationId,
      userId: user.id,
      email: user.email,
      token,
      expiresAt,
      usedAt: null,
    });

    return {
      token,
      resetPath: `/reset-password/${token}`,
      email: user.email,
    };
  },

  getResetTokenStatus(token: string): { valid: boolean; email?: string; reason?: string } {
    ensureDatabaseInitialized();
    const record = passwordResetRepository.findByToken(token);
    if (!record) {
      return { valid: false, reason: 'Reset link is invalid or does not exist.' };
    }
    if (record.usedAt) {
      return { valid: false, reason: 'This password reset link has already been used.' };
    }
    if (new Date(record.expiresAt).getTime() < Date.now()) {
      return { valid: false, reason: 'This password reset link has expired.' };
    }
    return { valid: true, email: record.email };
  },

  completePasswordReset(token: string, newPassword: string): void {
    ensureDatabaseInitialized();
    if (newPassword.length < 8) {
      throw new ValidationError('Password must be at least 8 characters long.');
    }

    const record = passwordResetRepository.findByToken(token);
    if (!record || record.usedAt || new Date(record.expiresAt).getTime() < Date.now()) {
      throw new ValidationError('This password reset link is invalid or expired.');
    }

    userRepository.updatePasswordForAuth(record.userId, hashPassword(newPassword));
    passwordResetRepository.markUsed(record.id, new Date().toISOString());
  },

  getInviteContext(token: string): InviteContextInfo | null {
    ensureDatabaseInitialized();
    const invite = inviteRepository.findByToken(token);
    if (!invite) {
      return null;
    }
    const org = organizationRepository.findById(invite.organizationId);
    return {
      inviteId: invite.id,
      email: invite.email,
      role: invite.role,
      organizationId: invite.organizationId,
      organizationName: org?.name ?? 'Organization',
      expired: new Date(invite.expiresAt).getTime() < Date.now(),
      accepted: invite.acceptedAt !== null,
    };
  },

  acceptInvite(token: string, name: string, password: string, phone = ''): AuthSessionResult {
    ensureDatabaseInitialized();
    const cleanName = name.trim();
    if (!cleanName) {
      throw new ValidationError('Full name is required.');
    }
    if (password.length < 8) {
      throw new ValidationError('Password must be at least 8 characters long.');
    }

    const invite = inviteRepository.findByToken(token);
    if (!invite) {
      throw new ValidationError('Invitation link is invalid.');
    }
    if (invite.acceptedAt) {
      throw new ValidationError('This invitation has already been accepted.');
    }
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      throw new ValidationError('This invitation has expired.');
    }

    const org = organizationRepository.findById(invite.organizationId);
    if (!org) {
      throw new ValidationError('Target organization no longer exists.');
    }
    if (org.status === 'SUSPENDED') {
      throw new AuthorizationError(
        `Your organization "${org.name}" is currently suspended and cannot accept new sessions.`
      );
    }

    setActiveTenantOrganizationId(org.id);

    const existingUser = userRepository.findByEmailForAuth(invite.email);
    const passwordHash = hashPassword(password);
    let user: User;

    if (existingUser && existingUser.organizationId === org.id) {
      user = userRepository.update(
        existingUser.id,
        {
          name: cleanName,
          phone: phone.trim() || existingUser.phone,
          role: invite.role,
          assignedBuildingIds: invite.assignedBuildingIds,
          passwordHash,
          status: 'ACTIVE',
        },
        org.id
      );
    } else {
      user = userRepository.create(
        {
          id: generateId('usr'),
          organizationId: org.id,
          name: cleanName,
          email: invite.email,
          phone: phone.trim(),
          role: invite.role,
          passwordHash,
          status: 'ACTIVE',
          assignedBuildingIds: invite.assignedBuildingIds,
          language: 'en',
          createdAt: new Date().toISOString(),
        },
        org.id
      );
    }

    const acceptedAt = new Date().toISOString();
    inviteRepository.markAccepted(invite.id, acceptedAt);

    // Link portal userId back onto matching Tenant, Owner, or Vendor profile
    if (invite.profileType === 'TENANT' || invite.role === 'TENANT') {
      const targetTenant = invite.profileId
        ? tenantRepository.findById(invite.profileId, org.id)
        : tenantRepository.findByEmail(user.email, org.id);
      if (targetTenant && !targetTenant.userId) {
        tenantRepository.update(targetTenant.id, { userId: user.id }, org.id);
      }
    } else if (invite.profileType === 'OWNER' || invite.role === 'OWNER') {
      const targetOwner = invite.profileId
        ? ownerRepository.findById(invite.profileId, org.id)
        : ownerRepository.findByEmail(user.email, org.id);
      if (targetOwner && !targetOwner.userId) {
        ownerRepository.update(targetOwner.id, { userId: user.id }, org.id);
      }
    } else if (invite.profileType === 'VENDOR' || invite.role === 'VENDOR') {
      const targetVendor = invite.profileId
        ? vendorRepository.findById(invite.profileId, org.id)
        : vendorRepository.findByEmail(user.email, org.id);
      if (targetVendor && !targetVendor.userId) {
        vendorRepository.update(targetVendor.id, { userId: user.id }, org.id);
      }
    }

    auditService.record({
      organizationId: org.id,
      actorId: user.id,
      action: 'ACCEPT_INVITE',
      entity: 'USER',
      entityId: user.id,
      before: { status: 'INVITED', email: user.email },
      after: {
        status: 'ACTIVE',
        role: user.role,
        name: user.name,
        profileType: invite.profileType ?? null,
        profileId: invite.profileId ?? null,
      },
    });

    eventBus.emit('user.accepted_invite', {
      organizationId: org.id,
      entityId: user.id,
      actorId: user.id,
      data: {
        email: user.email,
        role: user.role,
        inviteId: invite.id,
        profileType: invite.profileType ?? null,
        profileId: invite.profileId ?? null,
      },
    });

    // Welcome notification + notify agency admins
    notificationRepository.create(
      {
        id: generateId('ntf'),
        organizationId: org.id,
        userId: user.id,
        title: `Welcome to ${org.name}`,
        body: 'Your account is active. You can review your records anytime from your workspace.',
        link:
          user.role === 'OWNER' || user.role === 'TENANT' || user.role === 'VENDOR'
            ? '/portal'
            : '/dashboard',
        read: false,
        createdAt: acceptedAt,
      },
      org.id
    );

    const admins = userRepository
      .findAll(org.id)
      .filter((u) => u.role === 'AGENCY_ADMIN' && u.status === 'ACTIVE' && u.id !== user.id);
    for (const admin of admins) {
      notificationRepository.create(
        {
          id: generateId('ntf'),
          organizationId: org.id,
          userId: admin.id,
          title: 'Invitation accepted',
          body: `${user.name} (${user.role}) activated their portal account.`,
          link: '/settings/users',
          read: false,
          createdAt: acceptedAt,
        },
        org.id
      );
    }

    writeSession({
      userId: user.id,
      organizationId: org.id,
      issuedAt: acceptedAt,
    });

    return { user, organization: org };
  },
};
