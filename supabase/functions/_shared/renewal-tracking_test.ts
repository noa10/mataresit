import {
  assertEquals,
  assertRejects,
} from "https://deno.land/std@0.168.0/testing/asserts.ts";
import {
  getUpcomingRenewals,
  processUpcomingRenewalBatch,
  type RenewalTrackingArgs,
  type UpcomingRenewal,
  updateRenewalTracking,
} from "./renewal-tracking.ts";

const required: UpcomingRenewal = {
  user_id: "25100000-0000-4000-8000-0000000000aa",
  stripe_subscription_id: "sub_test",
  current_period_start: "2026-01-01T00:00:00Z",
  current_period_end: "2026-02-01T00:00:00Z",
  current_tier: "pro",
  current_price_id: "price_test",
  next_renewal_date: "2026-02-01T00:00:00Z",
};

const renewal: UpcomingRenewal = {
  ...required,
  amount: 29.99,
  currency: "usd",
  payment_method_last_four: null,
  payment_method_brand: null,
};

Deno.test("reads upcoming renewals without assuming reminder display fields exist", async () => {
  const results = await getUpcomingRenewals({
    async rpc(name) {
      assertEquals(name, "get_upcoming_renewals");
      return { data: [required], error: null };
    },
  });
  assertEquals(results, [required]);
});

Deno.test("calls the canonical renewal RPC with the six required arguments", async () => {
  const calls: { name: string; args: RenewalTrackingArgs }[] = [];
  await updateRenewalTracking({
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: "25100000-0000-4000-8000-0000000000ab", error: null };
    },
  }, renewal);
  assertEquals(calls, [{
    name: "update_subscription_renewal_tracking",
    args: {
      p_user_id: renewal.user_id,
      p_stripe_subscription_id: renewal.stripe_subscription_id,
      p_current_period_start: renewal.current_period_start,
      p_current_period_end: renewal.current_period_end,
      p_current_tier: "pro",
      p_current_price_id: "price_test",
    },
  }]);
});

Deno.test("rejects a renewal write when the RPC returns an error", async () => {
  await assertRejects(
    () =>
      updateRenewalTracking({
        async rpc() {
          return { data: null, error: { message: "renewal tracking failed" } };
        },
      }, renewal),
    Error,
    "Failed to update renewal tracking: renewal tracking failed",
  );
});

Deno.test("normalizes the legacy reminder amount without overriding a canonical amount or zero", async () => {
  const results = await getUpcomingRenewals({
    async rpc() {
      return {
        data: [
          { ...required, amount: 29.99 },
          { ...required, renewal_amount: 29.99, currency: "myr" },
          { ...required, amount: null, renewal_amount: 31.5 },
          { ...required, amount: 0, renewal_amount: 29.99 },
          required,
        ],
        error: null,
      };
    },
  });

  assertEquals(results.map((row) => row.amount), [
    29.99,
    29.99,
    31.5,
    0,
    undefined,
  ]);
  assertEquals(results[1].currency, "myr");
});

Deno.test("a failed renewal write is reported per user and the next renewal is still processed", async () => {
  const first = {
    ...renewal,
    user_id: "user-first",
    stripe_subscription_id: "sub_first",
  };
  const second = {
    ...renewal,
    user_id: "user-second",
    stripe_subscription_id: "sub_second",
  };
  const attempts: string[] = [];

  const results = await processUpcomingRenewalBatch([first, second], {
    client: {
      async rpc(name, args) {
        assertEquals(name, "update_subscription_renewal_tracking");
        attempts.push(args.p_stripe_subscription_id);
        if (args.p_user_id === first.user_id) {
          return { data: null, error: { message: "unexpected write failure" } };
        }
        return { data: "25100000-0000-4000-8000-0000000000ab", error: null };
      },
    },
    async getBillingPreferences() {
      return { auto_renewal_enabled: true, reminder_days_before_renewal: [] };
    },
    async scheduleReminderEmail() {
      throw new Error("The test should not schedule a reminder");
    },
  });

  assertEquals(attempts, ["sub_first", "sub_second"]);
  assertEquals(results.length, 2);
  assertEquals(results[0], {
    user_id: first.user_id,
    status: "error",
    error: "Failed to update renewal tracking: unexpected write failure",
  });
  assertEquals(results[1].user_id, second.user_id);
  assertEquals(results[1].status, "processed");
});
