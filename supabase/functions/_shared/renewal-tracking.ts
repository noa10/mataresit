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

// Migrations return amount; an older generated snapshot calls it renewal_amount.
type UpcomingRenewalRow = UpcomingRenewal & { renewal_amount?: number | null };

type UpcomingRenewalsClient = {
  rpc(name: "get_upcoming_renewals"): RpcResult<UpcomingRenewalRow[]>;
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
  return (data ?? []).map(({ renewal_amount, ...renewal }) => {
    if (renewal.amount == null && renewal_amount != null) {
      return { ...renewal, amount: renewal_amount };
    }
    return renewal;
  });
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

type UpcomingRenewalResult =
  | {
    user_id: string;
    status: "processed";
    days_until_renewal: number;
    reminder_scheduled: boolean;
  }
  | { user_id: string; status: "error"; error: string };

type RenewalBatchDependencies = {
  client: RenewalTrackingClient;
  getBillingPreferences(userId: string): Promise<{
    auto_renewal_enabled: boolean | null;
    reminder_days_before_renewal: number[];
  }>;
  scheduleReminderEmail(
    renewal: UpcomingRenewal,
    daysUntilRenewal: number,
  ): Promise<void>;
};

export async function processUpcomingRenewalBatch(
  renewals: readonly UpcomingRenewal[],
  { client, getBillingPreferences, scheduleReminderEmail }:
    RenewalBatchDependencies,
): Promise<UpcomingRenewalResult[]> {
  const results: UpcomingRenewalResult[] = [];

  for (const renewal of renewals) {
    try {
      // Get user's billing preferences
      const billingPrefs = await getBillingPreferences(renewal.user_id);

      if (!billingPrefs.auto_renewal_enabled) {
        console.log(
          `Auto-renewal disabled for user ${renewal.user_id}, skipping`,
        );
        continue;
      }

      // Check if we need to send reminder emails
      const daysUntilRenewal = Math.ceil(
        (new Date(renewal.next_renewal_date).getTime() - Date.now()) /
          (1000 * 60 * 60 * 24),
      );

      const shouldSendReminder = billingPrefs.reminder_days_before_renewal
        .includes(daysUntilRenewal);
      if (shouldSendReminder) {
        await scheduleReminderEmail(renewal, daysUntilRenewal);
      }

      // Update renewal tracking
      await updateRenewalTracking(client, renewal);

      results.push({
        user_id: renewal.user_id,
        status: "processed",
        days_until_renewal: daysUntilRenewal,
        reminder_scheduled: shouldSendReminder,
      });
    } catch (error) {
      console.error(
        `Error processing renewal for user ${renewal.user_id}:`,
        error,
      );
      results.push({
        user_id: renewal.user_id,
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return results;
}
