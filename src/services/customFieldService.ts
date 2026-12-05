/**
 * CustomField service managing dynamic field definitions for Buildings and Units,
 * including type-safe validation and key normalization.
 */
import type {
  CustomFieldDefinition,
  CustomFieldEntity,
  CustomFieldType,
  CustomFieldValues,
  User,
} from '@/src/domain/types';
import { ValidationError } from '@/src/lib/errors';
import { generateId } from '@/src/lib/id';
import { customFieldRepository } from '@/src/repositories';
import { auditService } from './auditService';
import { eventBus } from './eventBus';
import { assertCan } from './permissionService';

export interface CreateCustomFieldInput {
  entity: CustomFieldEntity;
  label: string;
  key?: string;
  type: CustomFieldType;
  options?: string[];
  required: boolean;
}

function slugifyKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export const customFieldService = {
  listDefinitions(actor: User, entity?: CustomFieldEntity): CustomFieldDefinition[] {
    if (actor.role !== 'AGENCY_ADMIN' && actor.role !== 'BUILDING_MANAGER') {
      return [];
    }
    return customFieldRepository.findAll(entity, actor.organizationId);
  },

  createDefinition(actor: User, input: CreateCustomFieldInput): CustomFieldDefinition {
    assertCan(actor, 'create', 'custom_field');
    const label = input.label.trim();
    if (!label) {
      throw new ValidationError('Field label is required.');
    }

    const key = slugifyKey(input.key?.trim() || label);
    if (!key) {
      throw new ValidationError('Field key must contain alphanumeric characters.');
    }

    const existing = customFieldRepository.findAll(input.entity, actor.organizationId);
    if (existing.some((f) => f.key === key)) {
      throw new ValidationError(`A custom field with key "${key}" already exists for ${input.entity}.`);
    }

    const options =
      input.type === 'select'
        ? (input.options ?? []).map((o) => o.trim()).filter(Boolean)
        : [];

    if (input.type === 'select' && options.length === 0) {
      throw new ValidationError('Select custom fields require at least one option.');
    }

    const created = customFieldRepository.create(
      {
        id: generateId('cfd'),
        organizationId: actor.organizationId,
        entity: input.entity,
        key,
        label,
        type: input.type,
        options,
        required: input.required,
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'CREATE',
      entity: 'CUSTOM_FIELD',
      entityId: created.id,
      before: null,
      after: { ...created },
    });

    eventBus.emit('custom_field.created', {
      organizationId: actor.organizationId,
      entityId: created.id,
      actorId: actor.id,
      data: { entity: created.entity, key: created.key, type: created.type },
    });

    return created;
  },

  updateDefinition(
    actor: User,
    id: string,
    patch: Partial<Pick<CreateCustomFieldInput, 'label' | 'options' | 'required' | 'type'>>
  ): CustomFieldDefinition {
    assertCan(actor, 'update', 'custom_field');
    const current = customFieldRepository.findById(id, actor.organizationId);
    if (!current) {
      throw new ValidationError('Custom field definition not found.');
    }

    const nextType = patch.type ?? current.type;
    const nextOptions =
      nextType === 'select'
        ? (patch.options ?? current.options).map((o) => o.trim()).filter(Boolean)
        : [];

    if (nextType === 'select' && nextOptions.length === 0) {
      throw new ValidationError('Select custom fields require at least one option.');
    }

    const nextLabel = patch.label !== undefined ? patch.label.trim() : current.label;
    if (!nextLabel) {
      throw new ValidationError('Field label cannot be empty.');
    }

    const updated = customFieldRepository.update(
      id,
      {
        label: nextLabel,
        type: nextType,
        options: nextOptions,
        required: patch.required ?? current.required,
      },
      actor.organizationId
    );

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'UPDATE',
      entity: 'CUSTOM_FIELD',
      entityId: updated.id,
      before: { ...current },
      after: { ...updated },
    });

    eventBus.emit('custom_field.updated', {
      organizationId: actor.organizationId,
      entityId: updated.id,
      actorId: actor.id,
      data: { key: updated.key, label: updated.label },
    });

    return updated;
  },

  deleteDefinition(actor: User, id: string): void {
    assertCan(actor, 'delete', 'custom_field');
    const current = customFieldRepository.findById(id, actor.organizationId);
    if (!current) {
      throw new ValidationError('Custom field definition not found.');
    }

    customFieldRepository.delete(id, actor.organizationId);

    auditService.record({
      organizationId: actor.organizationId,
      actorId: actor.id,
      action: 'DELETE',
      entity: 'CUSTOM_FIELD',
      entityId: id,
      before: { ...current },
      after: null,
    });

    eventBus.emit('custom_field.deleted', {
      organizationId: actor.organizationId,
      entityId: id,
      actorId: actor.id,
      data: { key: current.key, entity: current.entity },
    });
  },

  validateAndNormalizeValues(
    organizationId: string,
    entity: CustomFieldEntity,
    rawValues: CustomFieldValues
  ): CustomFieldValues {
    const definitions = customFieldRepository.findAll(entity, organizationId);
    const normalized: CustomFieldValues = {};

    for (const def of definitions) {
      const raw = rawValues[def.key];

      if (def.type === 'boolean') {
        if (raw === undefined || raw === null || raw === '') {
          if (def.required) {
            throw new ValidationError(`${def.label} is required.`);
          }
          normalized[def.key] = false;
        } else if (typeof raw === 'boolean') {
          normalized[def.key] = raw;
        } else if (raw === 'true' || raw === 'false') {
          normalized[def.key] = raw === 'true';
        } else {
          throw new ValidationError(`${def.label} must be true or false.`);
        }
        continue;
      }

      const isEmpty = raw === undefined || raw === null || String(raw).trim() === '';
      if (isEmpty) {
        if (def.required) {
          throw new ValidationError(`${def.label} is required.`);
        }
        normalized[def.key] = '';
        continue;
      }

      if (def.type === 'number') {
        const num = Number(raw);
        if (!Number.isFinite(num)) {
          throw new ValidationError(`${def.label} must be a valid number.`);
        }
        normalized[def.key] = num;
      } else if (def.type === 'date') {
        const str = String(raw).trim();
        const parsed = Date.parse(str);
        if (Number.isNaN(parsed) || !/^\d{4}-\d{2}-\d{2}/.test(str)) {
          throw new ValidationError(`${def.label} must be a valid date (YYYY-MM-DD).`);
        }
        normalized[def.key] = str.slice(0, 10);
      } else if (def.type === 'select') {
        const str = String(raw).trim();
        if (!def.options.includes(str)) {
          throw new ValidationError(`${def.label} must be one of: ${def.options.join(', ')}.`);
        }
        normalized[def.key] = str;
      } else {
        normalized[def.key] = String(raw).trim();
      }
    }

    return normalized;
  },
};
