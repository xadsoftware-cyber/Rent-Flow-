/**
 * Provider-agnostic PaymentGateway interface contract.
 * Replace MockGateway with Stripe, Telr, Network International, or PayTabs
 * by implementing these 4 async methods and verifying webhooks identically.
 */
import type { CurrencyCode, PaymentMethod } from '@/src/domain/types';

export interface CreateCheckoutSessionInput {
  sessionId: string;
  organizationId: string;
  organizationName: string;
  invoiceId: string;
  invoiceNumber: string;
  amountMinor: number;
  currency: CurrencyCode;
  method: PaymentMethod;
  expiresAt: string;
  returnBaseUrl?: string;
}

export interface ProviderCheckoutSession {
  id: string;
  organizationId: string;
  organizationName: string;
  invoiceId: string;
  invoiceNumber: string;
  amountMinor: number;
  currency: CurrencyCode;
  method: PaymentMethod;
  status: 'OPEN' | 'COMPLETED' | 'FAILED' | 'EXPIRED' | 'PENDING_CONFIRMATION';
  checkoutUrl: string;
  bankTransferReference?: string;
  failureReason?: string;
  gatewayRef?: string;
  pendingCompletionAt?: number;
  expiresAt: string;
  createdAt: string;
}

export interface PaymentGateway {
  createCheckoutSession(input: CreateCheckoutSessionInput): Promise<ProviderCheckoutSession>;
  getSession(sessionId: string): Promise<ProviderCheckoutSession | null>;
  verifyWebhookSignature(rawBody: string, signature: string): Promise<boolean>;
  refund(
    paymentGatewayRef: string,
    amountMinor: number,
    refundReason?: string
  ): Promise<{ refundId: string }>;
}
