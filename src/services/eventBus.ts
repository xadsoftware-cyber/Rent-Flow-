/**
 * Typed Domain EventBus service.
 * Emits clean JSON event payloads and persists them for the admin event log.
 * In later steps, subscribers forward these payloads as outgoing n8n webhooks.
 */
import type { DomainEvent, DomainEventType, User } from '@/src/domain/types';
import { generateId } from '@/src/lib/id';
import { domainEventRepository } from '@/src/repositories';
import { assertCan } from './permissionService';

export type EventSubscriber = (event: DomainEvent) => void;

const subscribers = new Map<string, Set<EventSubscriber>>();

export interface EmitEventInput {
  organizationId: string;
  entityId: string;
  actorId: string;
  data: Record<string, unknown>;
}

export const eventBus = {
  subscribe(eventType: DomainEventType | '*', listener: EventSubscriber): () => void {
    const existing = subscribers.get(eventType) ?? new Set<EventSubscriber>();
    existing.add(listener);
    subscribers.set(eventType, existing);
    return () => {
      existing.delete(listener);
    };
  },

  emit(type: DomainEventType, input: EmitEventInput): DomainEvent {
    const timestamp = new Date().toISOString();
    const eventId = generateId('evt');
    const event: DomainEvent = {
      id: eventId,
      organizationId: input.organizationId,
      type,
      createdAt: timestamp,
      payload: {
        eventId,
        organizationId: input.organizationId,
        entityId: input.entityId,
        actorId: input.actorId,
        timestamp,
        data: input.data,
      },
    };

    domainEventRepository.create(event, input.organizationId);

    const exact = subscribers.get(type);
    exact?.forEach((fn) => fn(event));
    const wildcard = subscribers.get('*');
    wildcard?.forEach((fn) => fn(event));

    return event;
  },

  listEvents(actor: User, typeFilter?: string): DomainEvent[] {
    assertCan(actor, 'view', 'event_log');
    const all = domainEventRepository.findAll(actor.organizationId);
    if (!typeFilter || typeFilter === 'ALL') {
      return all;
    }
    return all.filter((e) => e.type === typeFilter);
  },
};
