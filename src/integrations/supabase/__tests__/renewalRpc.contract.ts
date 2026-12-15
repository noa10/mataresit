import type { RenewalTrackingArgs } from '../../../../supabase/functions/_shared/renewal-tracking';
import type { Database as BrowserDatabase } from '../../../types/supabase';
import type { Database as SchemaSnapshot } from '../types';

// Canonical signature after 20261126030000 removes the legacy overload.
type Expected = {
  Args: {
    p_user_id: string;
    p_stripe_subscription_id: string;
    p_current_period_start: string;
    p_current_period_end: string;
    p_current_tier: 'free' | 'pro' | 'max';
    p_current_price_id: string;
    p_status?: string;
  };
  Returns: string;
};

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2)
  ? true
  : false;
type Assert<T extends true> = T;

export type BrowserMatchesSql = Assert<
  Equal<BrowserDatabase['public']['Functions']['update_subscription_renewal_tracking'], Expected>
>;
export type SnapshotMatchesSql = Assert<
  Equal<SchemaSnapshot['public']['Functions']['update_subscription_renewal_tracking'], Expected>
>;
export type EdgeMatchesSql = Assert<Equal<RenewalTrackingArgs, Expected['Args']>>;
