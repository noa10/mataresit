// SQL changes to this contract must also be reflected in the web database types.
type SubscriptionTier = "free" | "pro" | "max";

export type RenewalTrackingArgs = {
  p_user_id: string;
  p_stripe_subscription_id: string;
  p_current_period_start: string;
  p_current_period_end: string;
  p_current_tier: SubscriptionTier;
  p_current_price_id: string;
  p_status?: string;
};

export type UpcomingRenewal = {
  user_id: string;
  stripe_subscription_id: string;
  current_period_start: string;
  current_period_end: string;
  current_tier: SubscriptionTier;
  current_price_id: string;
  next_renewal_date: string;
  // Older installations may not send the same reminder-display fields.
  amount?: number | null;
  currency?: string | null;
  payment_method_last_four?: string | null;
  payment_method_brand?: string | null;
};

type RpcResult<T> = PromiseLike<
  { data: T | null; error: { message: string } | null }
>;

type UpcomingRenewalsClient = {
  rpc(name: "get_upcoming_renewals"): RpcResult<UpcomingRenewal[]>;
};

type RenewalTrackingClient = {
  rpc(
    name: "update_subscription_renewal_tracking",
    args: RenewalTrackingArgs,
  ): RpcResult<string>;
};

export async function getUpcomingRenewals(
  client: UpcomingRenewalsClient,
): Promise<UpcomingRenewal[]> {
  const { data, error } = await client.rpc("get_upcoming_renewals");
  if (error) {
    throw new Error(`Failed to get upcoming renewals: ${error.message}`);
  }
  return data ?? [];
}

export async function updateRenewalTracking(
  client: RenewalTrackingClient,
  renewal: UpcomingRenewal,
): Promise<void> {
  // With no explicit status, the canonical SQL function defaults to 'active'.
  const { error } = await client.rpc("update_subscription_renewal_tracking", {
    p_user_id: renewal.user_id,
    p_stripe_subscription_id: renewal.stripe_subscription_id,
    p_current_period_start: renewal.current_period_start,
    p_current_period_end: renewal.current_period_end,
    p_current_tier: renewal.current_tier,
    p_current_price_id: renewal.current_price_id,
  });
  if (error) {
    throw new Error(`Failed to update renewal tracking: ${error.message}`);
  }
}
