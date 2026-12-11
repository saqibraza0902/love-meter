import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let reservationId: string | null = null;
  try {
    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const token = authorization.slice("Bearer ".length);
    const supabaseUrl = requiredEnv("SUPABASE_URL");
    const anonKey = requiredEnv("SUPABASE_ANON_KEY");
    const admin = createClient(supabaseUrl, requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const authClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await authClient.auth.getUser(token);
    if (authError || !user) return json({ error: "Unauthorized" }, 401);

    let includePartner = false;
    let partnerOnly = false;
    try {
      const body = await request.json();
      includePartner = body?.includePartner === true;
      partnerOnly = body?.partnerOnly === true;
    } catch { /* An empty request defaults to one seat. */ }
    if (includePartner && partnerOnly) return json({ error: "Choose either a partner-only purchase or a two-person purchase." }, 400);

    const { data: membership, error: membershipError } = await authClient.from("couple_members")
      .select("couple_id").eq("user_id", user.id).is("left_at", null).maybeSingle();
    if (membershipError || ((includePartner || partnerOnly) && !membership)) {
      return json({ error: "Pair with your partner before buying access for both people." }, 400);
    }
    if ((includePartner || partnerOnly) && membership) {
      const { data: couple, error } = await admin.from("couples").select("status").eq("id", membership.couple_id).maybeSingle();
      if (error) throw error;
      if (couple?.status !== "active") return json({ error: "An active couple is required to buy access for your partner." }, 403);
    }
    let partnerId: string | null = null;
    if ((includePartner || partnerOnly) && membership) {
      const { data: members, error } = await authClient.from("couple_members").select("user_id")
        .eq("couple_id", membership.couple_id).is("left_at", null);
      if (error || !members || members.length !== 2) return json({ error: "Your active couple could not be verified." }, 403);
      partnerId = members.find((member) => member.user_id !== user.id)?.user_id || null;
      if (!partnerId) return json({ error: "Your active partner could not be found." }, 403);
    }
    const coveredUsers = partnerOnly ? [partnerId!] : partnerId ? [user.id, partnerId] : [user.id];
    const { data: existingEntitlements, error: entitlementError } = await admin.from("entitlements")
      .select("user_id").in("user_id", coveredUsers).eq("active", true);
    if (entitlementError) throw entitlementError;
    if (existingEntitlements?.length) return json({ error: "One of the selected people already has Pro access." }, 409);
    if (partnerOnly) {
      const { data: payerEntitlement, error } = await admin.from("entitlements")
        .select("user_id").eq("user_id", user.id).eq("active", true).maybeSingle();
      if (error) throw error;
      if (!payerEntitlement) return json({ error: "Partner-only checkout is available when your own Pro access is active." }, 409);
    }

    const environment = (Deno.env.get("POLAR_ENVIRONMENT") || "sandbox").trim().toLowerCase();
    if (environment !== "sandbox" && environment !== "production") return json({ error: "POLAR_ENVIRONMENT must be sandbox or production." }, 503);
    if (environment === "production" && Deno.env.get("POLAR_LIVE_PAYMENTS_ENABLED") !== "true") {
      return json({ error: "Live checkout is disabled. Set POLAR_LIVE_PAYMENTS_ENABLED=true to deliberately enable it." }, 503);
    }

    const seatCount = includePartner ? 2 : 1;
    const beneficiaryId = partnerOnly ? partnerId! : user.id;
    const reservationPartnerId = includePartner ? partnerId : null;
    const accessToken = requiredEnv("POLAR_ACCESS_TOKEN");
    const apiBase = environment === "sandbox" ? "https://sandbox-api.polar.sh/v1" : "https://api.polar.sh/v1";

    // Reopen an existing checkout when the payer retries the same selection.
    // The reservation is intentionally held until Polar expires or completes it.
    let pendingQuery = admin.from("polar_founder_reservations")
      .select("id,checkout_id,expires_at")
      .eq("payer_user_id", user.id)
      .eq("beneficiary_user_id", beneficiaryId)
      .eq("seat_count", seatCount)
      .eq("status", "pending")
      .gt("expires_at", new Date().toISOString());
    pendingQuery = reservationPartnerId
      ? pendingQuery.eq("partner_user_id", reservationPartnerId)
      : pendingQuery.is("partner_user_id", null);
    const { data: pendingReservation, error: pendingLookupError } = await pendingQuery.maybeSingle();
    if (pendingLookupError) throw pendingLookupError;
    if (pendingReservation?.checkout_id) {
      const existingResponse = await fetch(`${apiBase}/checkouts/${pendingReservation.checkout_id}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const existingCheckout = await existingResponse.json();
      if (existingResponse.ok && existingCheckout.status === "open" && typeof existingCheckout.url === "string") {
        return json({ url: existingCheckout.url, offer: "founder", seatCount, resumed: true });
      }
      if (existingResponse.ok && ["confirmed", "succeeded"].includes(existingCheckout.status)) {
        return json({ error: "This checkout is already processing. Refresh your Pro status in a moment before starting another checkout." }, 409);
      }
      if (!existingResponse.ok && existingResponse.status !== 404) {
        console.error("Polar existing checkout lookup failed", existingResponse.status, existingCheckout);
        return json({ error: "Your previous checkout could not be checked. Please retry shortly." }, 502);
      }
      if (!existingResponse.ok || ["expired", "failed"].includes(existingCheckout.status)) {
        const { error } = await admin.from("polar_founder_reservations")
          .update({ status: "released" }).eq("id", pendingReservation.id).eq("status", "pending");
        if (error) throw error;
      }
    }

    const { data: reservationData, error: reservationError } = await admin.rpc("reserve_polar_founder_spots", {
      target_payer: user.id,
      target_beneficiary: beneficiaryId,
      target_partner: reservationPartnerId,
      requested_seats: seatCount,
    });
    if (reservationError) {
      console.error("Founder seat reservation failed", reservationError);
      if (reservationError.message?.includes("already open")) {
        return json({
          error: "You already have an unfinished Polar checkout for you or your partner. Close or finish that checkout first; once Polar expires it, you can start a new checkout with the partner option selected. If you complete the solo purchase, use “Pay for my partner” afterward.",
        }, 409);
      }
      return json({ error: reservationError.message || "The founder offer could not be reserved." }, 409);
    }
    const reservation = Array.isArray(reservationData) ? reservationData[0] : reservationData;
    reservationId = reservation?.reservation_id || null;
    const offer = reservationId ? "founder" : "monthly";
    const productSecret = offer === "founder"
      ? (seatCount === 2 ? "POLAR_FOUNDER_COUPLE_PRODUCT_ID" : "POLAR_FOUNDER_SINGLE_PRODUCT_ID")
      : (seatCount === 2 ? "POLAR_MONTHLY_COUPLE_PRODUCT_ID" : "POLAR_MONTHLY_SINGLE_PRODUCT_ID");
    const productId = Deno.env.get(productSecret);
    if (!productId) {
      if (reservationId) await admin.from("polar_founder_reservations").update({ status: "released" }).eq("id", reservationId);
      return json({ error: `Missing ${productSecret} function secret.` }, 503);
    }

    const productResponse = await fetch(`${apiBase}/products/${productId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const product = await productResponse.json();
    const expectedRecurring = offer === "monthly";
    const expectedAmount = offer === "founder" ? seatCount * 400 : seatCount * 250;
    const hasExpectedPrice = Array.isArray(product?.prices) && product.prices.some((price: any) =>
      price.price_amount === expectedAmount && String(price.price_currency).toLowerCase() === "eur" && price.is_archived !== true,
    );
    if (!productResponse.ok || product.is_archived === true || product.is_recurring !== expectedRecurring || !hasExpectedPrice) {
      console.error("Polar product verification failed", productResponse.status, productId, {
        archived: product?.is_archived,
        recurring: product?.is_recurring,
        prices: product?.prices,
      });
      if (reservationId) await admin.from("polar_founder_reservations").update({ status: "released" }).eq("id", reservationId);
      return json({ error: `The configured ${offer} Polar product must be active, ${expectedRecurring ? "monthly recurring" : "one-time"}, and priced at €${(expectedAmount / 100).toFixed(2)} EUR.` }, 503);
    }

    const returnPage = new URL("/functions/v1/polar-return", supabaseUrl);
    if (returnPage.protocol !== "https:") throw new Error("SUPABASE_URL must use HTTPS for Polar redirects.");
    const metadata: Record<string, string> = {
      supabase_user_id: user.id,
      beneficiary_user_id: beneficiaryId,
      offer,
      seat_count: String(seatCount),
    };
    if (reservationPartnerId) metadata.partner_user_id = reservationPartnerId;
    if (partnerOnly) metadata.partner_only = "true";
    if (reservationId) metadata.founder_reservation_id = reservationId;

    const checkoutResponse = await fetch(`${apiBase}/checkouts/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        product_id: productId,
        external_customer_id: user.id,
        customer_email: user.email,
        metadata,
        success_url: `${returnPage.toString()}?flow=success&checkout_id={CHECKOUT_ID}`,
        return_url: `${returnPage.toString()}?flow=cancelled`,
      }),
    });
    const checkout = await checkoutResponse.json();
    if (!checkoutResponse.ok) {
      console.error("Polar checkout request failed", checkoutResponse.status, checkout);
      if (reservationId) await admin.from("polar_founder_reservations").update({ status: "released" }).eq("id", reservationId);
      return json({ error: "Checkout could not be created." }, 502);
    }
    if (typeof checkout.url !== "string") throw new Error("Polar did not return a checkout URL");
    if (reservationId) {
      const { error } = await admin.from("polar_founder_reservations").update({
        checkout_id: checkout.id,
        expires_at: checkout.expires_at || new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      }).eq("id", reservationId);
      if (error) throw error;
    }
    return json({ url: checkout.url, offer, seatCount, remainingFounderSpots: reservation?.remaining_spots ?? null });
  } catch (error) {
    console.error("Polar checkout failed", error);
    return json({ error: error instanceof Error ? error.message : "Checkout failed." }, 500);
  }
});

function requiredEnv(name: string) {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing ${name} function secret.`);
  return value;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
