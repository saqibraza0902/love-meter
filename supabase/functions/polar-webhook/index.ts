import { createClient } from "npm:@supabase/supabase-js@2";
import { webhooks } from "npm:@polar-sh/sdk/2026-10";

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
    const order = event.data;
    if (!eventId || typeof eventType !== "string" || !order || typeof order !== "object") {
      return json({ error: "Malformed webhook event" }, 400);
    }

    const orderMetadata = order.metadata || {};
    const customerMetadata = order.customer?.metadata || {};
    const userId = orderMetadata.supabase_user_id || customerMetadata.supabase_user_id || order.customer?.external_id;
    const orderId = typeof order.id === "string" ? order.id : null;
    const productId = typeof order.product_id === "string" ? order.product_id : order.product?.id;
    const admin = createClient(
      requiredEnv("SUPABASE_URL"),
      requiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
      { auth: { persistSession: false, autoRefreshToken: false } },
    );

    if (eventType === "order.paid" && order.paid === true) {
      const expectedProductId = requiredEnv("POLAR_PRODUCT_ID");
      if (productId !== expectedProductId) return json({ received: true, ignored: true });
      if (typeof userId !== "string" || !orderId) throw new Error("Paid order is missing user or order ID");
      const { data: refundedOrder, error: refundLookupError } = await admin.from("payment_events")
        .select("event_id")
        .eq("provider", "polar")
        .eq("order_id", orderId)
        .eq("event_type", "order.refunded")
        .maybeSingle();
      if (refundLookupError) throw refundLookupError;
      if (!refundedOrder) {
        const { error } = await admin.from("entitlements").upsert({
          user_id: userId,
          plan: "pro",
          active: true,
          provider: "polar",
          provider_customer_id: order.customer_id || order.customer?.id || null,
          provider_subscription_id: order.subscription_id || null,
          provider_order_id: orderId,
          provider_product_id: productId || null,
          billing_type: order.subscription_id ? "subscription" : "one_time",
          current_period_end: order.subscription?.current_period_end || null,
          updated_at: new Date().toISOString(),
        }, { onConflict: "user_id" });
        if (error) throw error;
      }
    } else if (eventType === "order.refunded" && orderId && productId === Deno.env.get("POLAR_PRODUCT_ID")) {
      const { error } = await admin.from("entitlements")
        .update({ plan: "free", active: false, current_period_end: null, updated_at: new Date().toISOString() })
        .eq("provider", "polar")
        .eq("provider_order_id", orderId);
      if (error) throw error;
    }

    const { error: eventError } = await admin.from("payment_events").insert({
      provider: "polar",
      event_id: eventId,
      event_type: eventType,
      order_id: orderId,
      user_id: typeof userId === "string" ? userId : null,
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
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
