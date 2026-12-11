import { createClient } from "npm:@supabase/supabase-js@2";
import { webhooks } from "npm:@polar-sh/sdk/2026-10";

const subscriptionEvents = new Set([
  "subscription.active",
  "subscription.updated",
  "subscription.canceled",
  "subscription.uncanceled",
  "subscription.revoked",
  "subscription.past_due",
]);

Deno.serve(async (request) => {
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const secret = Deno.env.get("POLAR_WEBHOOK_SECRET");
  if (!secret) return json({ error: "Webhook is not configured" }, 500);

  const rawBody = await request.text();
  let event: Record<string, any>;
  try {
    event = await webhooks.validateEvent(rawBody, {
      "webhook-id": request.headers.get("webhook-id") || "",
      "webhook-timestamp": request.headers.get("webhook-timestamp") || "",
      "webhook-signature": request.headers.get("webhook-signature") || "",
    }, secret) as Record<string, any>;
  } catch (error) {
    console.warn("Polar webhook signature verification failed", error);
    return json({ error: "Invalid webhook signature" }, 401);
  }

  try {
    const eventId = request.headers.get("webhook-id");
    const eventType = event.type;
    const data = event.data;
    if (!eventId || typeof eventType !== "string" || !data || typeof data !== "object") {
      return json({ error: "Malformed webhook event" }, 400);
    }

    const admin = createClient(requiredEnv("SUPABASE_URL"), requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const productId = typeof data.product_id === "string" ? data.product_id : data.product?.id;
    const orderId = typeof data.id === "string" && eventType.startsWith("order.") ? data.id : null;
    const metadata = data.metadata || {};
    const customerMetadata = data.customer?.metadata || {};
    const payerId = metadata.supabase_user_id || customerMetadata.supabase_user_id || data.customer?.external_id;
    const partnerId = typeof metadata.partner_user_id === "string" ? metadata.partner_user_id : null;
    const subscriptionId = eventType.startsWith("subscription.")
      ? (typeof data.id === "string" ? data.id : null)
      : (typeof data.subscription_id === "string" ? data.subscription_id : null);

    if (eventType === "checkout.expired") {
      if (typeof data.id === "string") {
        const { error } = await admin.rpc("release_polar_founder_reservation", { target_checkout: data.id });
        if (error) throw error;
      }
    } else if (eventType === "order.paid" && data.paid === true) {
      if (typeof payerId !== "string" || !orderId || typeof productId !== "string") {
        throw new Error("Paid order is missing payer, order, or product ID");
      }
      const founderProducts = new Set([
        Deno.env.get("POLAR_FOUNDER_SINGLE_PRODUCT_ID"),
        Deno.env.get("POLAR_FOUNDER_COUPLE_PRODUCT_ID"),
      ].filter(Boolean));
      const monthlyProducts = new Set([
        Deno.env.get("POLAR_MONTHLY_SINGLE_PRODUCT_ID"),
        Deno.env.get("POLAR_MONTHLY_COUPLE_PRODUCT_ID"),
      ].filter(Boolean));
      const legacyProductId = Deno.env.get("POLAR_PRODUCT_ID");
      const customerId = data.customer_id || data.customer?.id || null;

      if (founderProducts.has(productId)) {
        const reservationId = metadata.founder_reservation_id;
        if (typeof reservationId !== "string") throw new Error("Founder order has no seat reservation");
        const { error } = await admin.rpc("confirm_polar_founder_reservation", {
          target_reservation: reservationId,
          target_order: orderId,
          target_customer: customerId,
          target_product: productId,
        });
        if (error) throw error;
      } else if (monthlyProducts.has(productId)) {
        const partnerOnly = metadata.partner_only === "true";
        const expectedSeats = partnerId ? 2 : 1;
        if (typeof subscriptionId !== "string" || Number(metadata.seat_count) !== expectedSeats) {
          throw new Error("Monthly order does not match its subscribed seat count");
        }
        const beneficiaryId = typeof metadata.beneficiary_user_id === "string" ? metadata.beneficiary_user_id : payerId;
        if (partnerOnly && (beneficiaryId === payerId || partnerId)) throw new Error("Partner-only order has invalid beneficiary metadata");
        const beneficiaries = partnerOnly ? [beneficiaryId] : [payerId, ...(partnerId ? [partnerId] : [])];
        for (const beneficiary of beneficiaries) {
          const { error } = await admin.from("entitlements").upsert({
            user_id: beneficiary,
            plan: "pro",
            active: true,
            provider: "polar",
            provider_customer_id: customerId,
            provider_subscription_id: subscriptionId,
            provider_order_id: orderId,
            provider_product_id: productId,
            provider_owner_user_id: payerId,
            billing_type: "subscription",
            current_period_end: data.subscription?.current_period_end || null,
            updated_at: new Date().toISOString(),
          }, { onConflict: "user_id" });
          if (error) throw error;
        }
      } else if (legacyProductId && productId === legacyProductId) {
        // Keep already-open checkouts from the previous one-time product valid.
        const { data: refundedOrder, error: refundLookupError } = await admin.from("payment_events")
          .select("event_id").eq("provider", "polar").eq("order_id", orderId)
          .eq("event_type", "order.refunded").maybeSingle();
        if (refundLookupError) throw refundLookupError;
        if (!refundedOrder) {
          const { error } = await admin.from("entitlements").upsert({
            user_id: payerId,
            plan: "pro",
            active: true,
            provider: "polar",
            provider_customer_id: customerId,
            provider_subscription_id: null,
            provider_order_id: orderId,
            provider_product_id: productId,
            provider_owner_user_id: payerId,
            billing_type: "one_time",
            current_period_end: null,
            updated_at: new Date().toISOString(),
          }, { onConflict: "user_id" });
          if (error) throw error;
        }
      } else {
        return json({ received: true, ignored: true });
      }
    } else if (eventType === "order.refunded" && orderId) {
      if (typeof data.subscription_id !== "string") {
        const { error: spotError } = await admin.from("polar_founder_spots").delete().eq("order_id", orderId);
        if (spotError) throw spotError;
        const { error } = await admin.from("entitlements")
          .update({ plan: "free", active: false, current_period_end: null, updated_at: new Date().toISOString() })
          .eq("provider", "polar").eq("provider_order_id", orderId).eq("billing_type", "one_time");
        if (error) throw error;
      }
    } else if (subscriptionEvents.has(eventType) && typeof data.id === "string") {
      const allowedProducts = new Set([
        Deno.env.get("POLAR_MONTHLY_SINGLE_PRODUCT_ID"),
        Deno.env.get("POLAR_MONTHLY_COUPLE_PRODUCT_ID"),
      ].filter(Boolean));
      if (typeof productId === "string" && allowedProducts.has(productId)) {
        const status = data.status;
        const periodEnd = typeof data.current_period_end === "string" ? data.current_period_end : null;
        const hasTimeRemaining = !!periodEnd && new Date(periodEnd).getTime() > Date.now();
        const active = eventType !== "subscription.revoked" && (
          ["active", "trialing", "past_due"].includes(status) ||
          (status === "canceled" && data.cancel_at_period_end === true && hasTimeRemaining)
        );
        const eventPayerId = metadata.supabase_user_id || customerMetadata.supabase_user_id || data.customer?.external_id;
        const recipients = new Set<string>();
        const partnerOnly = metadata.partner_only === "true";
        const beneficiaryId = typeof metadata.beneficiary_user_id === "string" ? metadata.beneficiary_user_id : null;
        if (!partnerOnly && typeof eventPayerId === "string") recipients.add(eventPayerId);
        if (partnerOnly && beneficiaryId) recipients.add(beneficiaryId);
        if (typeof partnerId === "string") recipients.add(partnerId);
        const { data: existingEntitlements, error: existingError } = await admin.from("entitlements")
          .select("user_id,provider_owner_user_id").eq("provider", "polar").eq("provider_subscription_id", data.id);
        if (existingError) throw existingError;
        for (const entitlement of existingEntitlements || []) recipients.add(entitlement.user_id);
        if (!recipients.size) return json({ received: true, ignored: true });
        for (const beneficiary of recipients) {
          const { error } = await admin.from("entitlements").update({
            plan: active ? "pro" : "free",
            active,
            provider_customer_id: data.customer_id || data.customer?.id || null,
            provider_subscription_id: data.id,
            provider_product_id: productId,
            provider_owner_user_id: typeof eventPayerId === "string" ? eventPayerId : null,
            billing_type: "subscription",
            current_period_end: periodEnd,
            updated_at: new Date().toISOString(),
          }).eq("provider", "polar").eq("provider_subscription_id", data.id).eq("user_id", beneficiary);
          if (error) throw error;
        }
      }
    }

    const { error: eventError } = await admin.from("payment_events").insert({
      provider: "polar",
      event_id: eventId,
      event_type: eventType,
      order_id: orderId,
      user_id: typeof payerId === "string" ? payerId : null,
      payload: productId ? { product_id: productId } : {},
    });
    if (eventError?.code === "23505") return json({ received: true, duplicate: true });
    if (eventError) throw eventError;
    return json({ received: true });
  } catch (error) {
    console.error("Polar webhook processing failed", error);
    return json({ error: "Webhook processing failed" }, 500);
  }
});

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name} function secret.`);
  return value;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
