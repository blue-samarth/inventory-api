import { randomUUID } from 'node:crypto';

export type PaymentOutcome = 'SUCCESS' | 'FAILED';

/** Simulated gateway: succeeds unless failure is requested, and failure simulation is ignored in production. */
export function resolvePaymentOutcome(simulateFailure: boolean | undefined, nodeEnv: string): PaymentOutcome {
  return simulateFailure === true && nodeEnv !== 'production' ? 'FAILED' : 'SUCCESS';
}

export function generatePaymentReference(): string {
  return `SIM-${randomUUID().slice(0, 8)}`;
}
