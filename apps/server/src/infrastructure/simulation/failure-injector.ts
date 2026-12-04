import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.js';

export type SimulatedDependency = 'email' | 'refund';

/**
 * Decides whether a simulated external call (SMTP send, payment-provider refund) fails, to
 * demonstrate retries locally. Rates come from EMAIL_FAILURE_RATE / REFUND_FAILURE_RATE.
 * Tests replace this provider with a deterministic one instead of relying on randomness.
 */
@Injectable()
export class FailureInjector {
  private readonly rates: Record<SimulatedDependency, number>;

  constructor(config: ConfigService<Env, true>) {
    this.rates = {
      email: config.get('EMAIL_FAILURE_RATE', { infer: true }),
      refund: config.get('REFUND_FAILURE_RATE', { infer: true }),
    };
  }

  shouldFail(dependency: SimulatedDependency): boolean {
    const rate = this.rates[dependency];
    return rate > 0 && Math.random() < rate;
  }
}

export class SimulatedFailureError extends Error {
  constructor(dependency: SimulatedDependency) {
    super(`Simulated ${dependency} failure (temporary)`);
    this.name = 'SimulatedFailureError';
  }
}
