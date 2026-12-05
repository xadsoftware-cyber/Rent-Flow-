/**
 * MockPay External Payment Gateway Module.
 * Simulates an external provider (like Stripe / Telr / Network International):
 * - Maintains its own separate LocalStorage store (`rentflow_mock_gateway_v1`).
 * - Never writes directly to RentFlow's application database tables.
 * - Communicates outcomes strictly via HMAC-SHA256 signed webhook payloads
 *   dispatched to `webhookHandlerService.handleWebhook(rawBody, signature)`.
 */
import type { CurrencyCode, PaymentMethod } from '@/src/domain/types';
import { generateId, generateToken } from '@/src/lib/id';
import { isValidCardExpiry, isValidCvc, normalizeCardDigits, passesLuhn } from '@/src/lib/luhn';
import type {
  CreateCheckoutSessionInput,
  PaymentGateway,
  ProviderCheckoutSession,
} from './paymentGateway';
import { webhookHandlerService } from './webhookHandlerService';

const MOCK_GATEWAY_STORAGE_KEY = 'rentflow_mock_gateway_v1';
const MOCK_WEBHOOK_SECRET = 'rf_mockpay_whsec_9a8c7b6d5e4f3a2b1c';

interface MockGatewayStore {
  sessions: ProviderCheckoutSession[];
  paymentsByRef: Record<
    string,
    {
      gatewayRef: string;
      sessionId: string;
      organizationId: string;
      invoiceId: string;
      amountMinor: number;
      currency: CurrencyCode;
      refundedMinor: number;
    }
  >;
}

export interface MockWebhookPayload {
  eventId: string;
  type:
    | 'checkout.completed'
    | 'checkout.failed'
    | 'checkout.pending'
    | 'checkout.expired'
    | 'refund.completed';
  createdAt: string;
  data: {
    sessionId: string;
    organizationId: string;
    invoiceId: string;
    amountMinor: number;
    currency: CurrencyCode;
    method: PaymentMethod;
    gatewayRef?: string;
    reference?: string;
    failureReason?: string;
    refundReason?: string;
    refundId?: string;
    actorId?: string;
  };
}

export type CardSubmitOutcome =
  | { kind: 'completed'; gatewayRef: string }
  | { kind: 'pending'; gatewayRef: string }
  | { kind: 'failed'; failureReason: string };

const pendingTimers = new Map<string, number>();

function readMockStore(): MockGatewayStore {
  try {
    const raw = window.localStorage.getItem(MOCK_GATEWAY_STORAGE_KEY);
    if (!raw) return { sessions: [], paymentsByRef: {} };
    const parsed = JSON.parse(raw) as MockGatewayStore;
    return {
      sessions: parsed.sessions ?? [],
      paymentsByRef: parsed.paymentsByRef ?? {},
    };
  } catch {
    return { sessions: [], paymentsByRef: {} };
  }
}

function writeMockStore(store: MockGatewayStore): void {
  window.localStorage.setItem(MOCK_GATEWAY_STORAGE_KEY, JSON.stringify(store));
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signMockWebhookPayload(rawBody: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    enc.encode(MOCK_WEBHOOK_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await globalThis.crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  return `v1=${toHex(sigBuffer)}`;
}

async function dispatchSignedWebhook(
  payload: MockWebhookPayload
): Promise<{ accepted: boolean; duplicate?: boolean; reason?: string }> {
  const rawBody = JSON.stringify(payload);
  const signature = await signMockWebhookPayload(rawBody);
  return webhookHandlerService.handleWebhook(rawBody, signature);
}

function saveProviderSession(session: ProviderCheckoutSession): void {
  const store = readMockStore();
  const idx = store.sessions.findIndex((s) => s.id === session.id);
  if (idx === -1) {
    store.sessions.push(session);
  } else {
    store.sessions[idx] = session;
  }
  writeMockStore(store);
}

function getProviderSessionSync(sessionId: string): ProviderCheckoutSession | null {
  const store = readMockStore();
  return store.sessions.find((s) => s.id === sessionId) ?? null;
}

export interface TestCardInfo {
  label: string;
  number: string;
  expiry: string;
  cvc: string;
  outcome: string;
}

export const MOCK_TEST_CARDS: TestCardInfo[] = [
  {
    label: 'Instant Success',
    number: '4242 4242 4242 4242',
    expiry: '12/29',
    cvc: '424',
    outcome: 'Completes immediately and posts receipt & ledger',
  },
  {
    label: 'Declined Card',
    number: '4000 0000 0000 0002',
    expiry: '12/29',
    cvc: '123',
    outcome: 'Fails with reason: card_declined',
  },
  {
    label: 'Insufficient Funds',
    number: '4000 0000 0000 9995',
    expiry: '12/29',
    cvc: '995',
    outcome: 'Fails with reason: insufficient_funds',
  },
  {
    label: '3DS Pending (10s)',
    number: '4000 0000 0000 3220',
    expiry: '12/29',
    cvc: '322',
    outcome: 'Starts PENDING_CONFIRMATION, succeeds after 10 seconds',
  },
];

export const mockGateway: PaymentGateway = {
  async createCheckoutSession(input: CreateCheckoutSessionInput): Promise<ProviderCheckoutSession> {
    const bankRef = `MP-${input.invoiceNumber.replace(/[^A-Z0-9]/gi, '')}-${input.sessionId
      .slice(-5)
      .toUpperCase()}`;

    const session: ProviderCheckoutSession = {
      id: input.sessionId,
      organizationId: input.organizationId,
      organizationName: input.organizationName,
      invoiceId: input.invoiceId,
      invoiceNumber: input.invoiceNumber,
      amountMinor: input.amountMinor,
      currency: input.currency,
      method: input.method,
      status: 'OPEN',
      checkoutUrl: `/mock-gateway/${input.sessionId}`,
      bankTransferReference: bankRef,
      expiresAt: input.expiresAt,
      createdAt: new Date().toISOString(),
    };

    saveProviderSession(session);
    return session;
  },

  async getSession(sessionId: string): Promise<ProviderCheckoutSession | null> {
    return getProviderSessionSync(sessionId);
  },

  async verifyWebhookSignature(rawBody: string, signature: string): Promise<boolean> {
    if (!signature || !signature.startsWith('v1=')) {
      return false;
    }
    const expected = await signMockWebhookPayload(rawBody);
    return constantTimeEquals(expected, signature.trim());
  },

  async refund(
    paymentGatewayRef: string,
    amountMinor: number,
    refundReason: string = 'Customer refund requested'
  ): Promise<{ refundId: string }> {
    const store = readMockStore();
    const record = store.paymentsByRef[paymentGatewayRef];
    if (!record) {
      throw new Error(`MockPay reference "${paymentGatewayRef}" not found.`);
    }
    const refundable = record.amountMinor - record.refundedMinor;
    if (amountMinor <= 0 || amountMinor > refundable) {
      throw new Error('Refund amount exceeds remaining MockPay captured balance.');
    }

    const refundId = generateId('mp_ref');
    record.refundedMinor += amountMinor;
    writeMockStore(store);

    await dispatchSignedWebhook({
      eventId: generateToken('mpevt'),
      type: 'refund.completed',
      createdAt: new Date().toISOString(),
      data: {
        sessionId: record.sessionId,
        organizationId: record.organizationId,
        invoiceId: record.invoiceId,
        amountMinor,
        currency: record.currency,
        method: 'CARD',
        gatewayRef: paymentGatewayRef,
        refundId,
        refundReason,
      },
    });

    return { refundId };
  },
};

/**
 * Additional provider actions triggered strictly from the hosted MockPay page
 * (`/mock-gateway/:sessionId`) or pending verification timers.
 */
export const mockGatewayActions = {
  clearAllMockState(): void {
    pendingTimers.forEach((timerId) => window.clearTimeout(timerId));
    pendingTimers.clear();
    window.localStorage.removeItem(MOCK_GATEWAY_STORAGE_KEY);
  },

  async submitCardPayment(
    sessionId: string,
    cardInput: { number: string; expiry: string; cvc: string; cardholderName: string }
  ): Promise<CardSubmitOutcome> {
    const session = getProviderSessionSync(sessionId);
    if (!session) {
      throw new Error('MockPay checkout session was not found.');
    }
    if (session.status !== 'OPEN') {
      throw new Error(`Checkout session is already ${session.status}.`);
    }
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      await this.expireSession(sessionId);
      throw new Error('Checkout session has expired.');
    }

    const digits = normalizeCardDigits(cardInput.number);
    if (!cardInput.cardholderName.trim()) {
      throw new Error('Cardholder name is required.');
    }
    if (!passesLuhn(digits)) {
      throw new Error('Card number failed Luhn check.');
    }
    if (!isValidCardExpiry(cardInput.expiry)) {
      throw new Error('Card expiry must be a valid future MM/YY date.');
    }
    if (!isValidCvc(cardInput.cvc)) {
      throw new Error('CVC must be 3 or 4 digits.');
    }

    // Never store card digits/expiry/CVC anywhere after validation
    if (digits === '4000000000000002' || digits === '4000000000009995') {
      const reason =
        digits === '4000000000000002' ? 'card_declined' : 'insufficient_funds';
      const updated: ProviderCheckoutSession = {
        ...session,
        status: 'FAILED',
        failureReason: reason,
      };
      saveProviderSession(updated);

      await dispatchSignedWebhook({
        eventId: generateToken('mpevt'),
        type: 'checkout.failed',
        createdAt: new Date().toISOString(),
        data: {
          sessionId: session.id,
          organizationId: session.organizationId,
          invoiceId: session.invoiceId,
          amountMinor: session.amountMinor,
          currency: session.currency,
          method: 'CARD',
          failureReason: reason,
        },
      });

      return { kind: 'failed', failureReason: reason };
    }

    const gatewayRef = `mp_txn_${generateToken('pay').slice(-10)}`;

    if (digits === '4000000000003220') {
      const pendingAt = Date.now() + 10_000;
      const updated: ProviderCheckoutSession = {
        ...session,
        status: 'PENDING_CONFIRMATION',
        method: 'CARD',
        gatewayRef,
        pendingCompletionAt: pendingAt,
      };
      saveProviderSession(updated);

      await dispatchSignedWebhook({
        eventId: generateToken('mpevt'),
        type: 'checkout.pending',
        createdAt: new Date().toISOString(),
        data: {
          sessionId: session.id,
          organizationId: session.organizationId,
          invoiceId: session.invoiceId,
          amountMinor: session.amountMinor,
          currency: session.currency,
          method: 'CARD',
          gatewayRef,
          reference: `3DS-${session.invoiceNumber}`,
        },
      });

      const timer = window.setTimeout(() => {
        pendingTimers.delete(session.id);
        void this.completePendingSession(session.id);
      }, 10_000);
      pendingTimers.set(session.id, timer);

      return { kind: 'pending', gatewayRef };
    }

    // Default / 4242 4242 4242 4242 -> immediate success
    await this.finalizeSuccess(session, 'CARD', gatewayRef, `CARD-${digits.slice(-4)}`);
    return { kind: 'completed', gatewayRef };
  },

  async initiateBankTransferPending(sessionId: string): Promise<ProviderCheckoutSession> {
    const session = getProviderSessionSync(sessionId);
    if (!session) throw new Error('MockPay checkout session was not found.');
    if (session.status !== 'OPEN' && session.status !== 'PENDING_CONFIRMATION') {
      throw new Error(`Checkout session is already ${session.status}.`);
    }
    const gatewayRef = session.gatewayRef ?? `mp_bt_${generateToken('bt').slice(-10)}`;
    const updated: ProviderCheckoutSession = {
      ...session,
      status: 'PENDING_CONFIRMATION',
      method: 'BANK_TRANSFER',
      gatewayRef,
    };
    saveProviderSession(updated);

    await dispatchSignedWebhook({
      eventId: generateToken('mpevt'),
      type: 'checkout.pending',
      createdAt: new Date().toISOString(),
      data: {
        sessionId: updated.id,
        organizationId: updated.organizationId,
        invoiceId: updated.invoiceId,
        amountMinor: updated.amountMinor,
        currency: updated.currency,
        method: 'BANK_TRANSFER',
        gatewayRef,
        reference: updated.bankTransferReference,
      },
    });

    return updated;
  },

  async simulateBankConfirmation(sessionId: string): Promise<ProviderCheckoutSession> {
    const session = getProviderSessionSync(sessionId);
    if (!session) throw new Error('MockPay checkout session was not found.');
    if (session.status === 'COMPLETED') return session;
    const gatewayRef = session.gatewayRef ?? `mp_bt_${generateToken('bt').slice(-10)}`;
    return this.finalizeSuccess(
      session,
      'BANK_TRANSFER',
      gatewayRef,
      session.bankTransferReference ?? gatewayRef
    );
  },

  async completePendingSession(sessionId: string): Promise<ProviderCheckoutSession | null> {
    const session = getProviderSessionSync(sessionId);
    if (!session || session.status !== 'PENDING_CONFIRMATION') {
      return session;
    }
    const gatewayRef = session.gatewayRef ?? `mp_txn_${generateToken('pay').slice(-10)}`;
    return this.finalizeSuccess(
      session,
      session.method,
      gatewayRef,
      session.method === 'BANK_TRANSFER'
        ? session.bankTransferReference ?? gatewayRef
        : `3DS-${session.invoiceNumber}`
    );
  },

  async syncPendingIfElapsed(sessionId: string): Promise<boolean> {
    const session = getProviderSessionSync(sessionId);
    if (
      session &&
      session.status === 'PENDING_CONFIRMATION' &&
      session.pendingCompletionAt &&
      Date.now() >= session.pendingCompletionAt
    ) {
      await this.completePendingSession(sessionId);
      return true;
    }
    return false;
  },

  async cancelOrExpireSession(sessionId: string): Promise<void> {
    const session = getProviderSessionSync(sessionId);
    if (!session || session.status !== 'OPEN') return;
    await this.expireSession(sessionId);
  },

  async expireSession(sessionId: string): Promise<void> {
    const session = getProviderSessionSync(sessionId);
    if (!session || session.status === 'COMPLETED' || session.status === 'EXPIRED') return;
    saveProviderSession({ ...session, status: 'EXPIRED' });

    await dispatchSignedWebhook({
      eventId: generateToken('mpevt'),
      type: 'checkout.expired',
      createdAt: new Date().toISOString(),
      data: {
        sessionId: session.id,
        organizationId: session.organizationId,
        invoiceId: session.invoiceId,
        amountMinor: session.amountMinor,
        currency: session.currency,
        method: session.method,
      },
    });
  },

  async finalizeSuccess(
    session: ProviderCheckoutSession,
    method: PaymentMethod,
    gatewayRef: string,
    reference: string
  ): Promise<ProviderCheckoutSession> {
    const updated: ProviderCheckoutSession = {
      ...session,
      method,
      status: 'COMPLETED',
      gatewayRef,
      pendingCompletionAt: undefined,
    };
    const store = readMockStore();
    const idx = store.sessions.findIndex((s) => s.id === session.id);
    if (idx === -1) store.sessions.push(updated);
    else store.sessions[idx] = updated;

    store.paymentsByRef[gatewayRef] = {
      gatewayRef,
      sessionId: session.id,
      organizationId: session.organizationId,
      invoiceId: session.invoiceId,
      amountMinor: session.amountMinor,
      currency: session.currency,
      refundedMinor: 0,
    };
    writeMockStore(store);

    await dispatchSignedWebhook({
      eventId: generateToken('mpevt'),
      type: 'checkout.completed',
      createdAt: new Date().toISOString(),
      data: {
        sessionId: session.id,
        organizationId: session.organizationId,
        invoiceId: session.invoiceId,
        amountMinor: session.amountMinor,
        currency: session.currency,
        method,
        gatewayRef,
        reference,
      },
    });

    return updated;
  },

  /**
   * Exposed for documentation/QA tests: generates a signed webhook or intentionally
   * passes a tampered signature to verify WebhookHandler rejection + logging.
   */
  async sendCustomSignedWebhook(
    payload: MockWebhookPayload,
    overrideSignature?: string
  ): Promise<{ accepted: boolean; duplicate?: boolean; reason?: string }> {
    const rawBody = JSON.stringify(payload);
    const signature = overrideSignature ?? (await signMockWebhookPayload(rawBody));
    return webhookHandlerService.handleWebhook(rawBody, signature);
  },
};
