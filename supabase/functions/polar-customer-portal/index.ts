import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const authorization = request.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in to manage your subscription." }, 401);
    const supabaseUrl = requiredEnv("SUPABASE_URL");
    const client = createClient(supabaseUrl, requiredEnv("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await client.auth.getUser(authorization.slice(7));
    if (authError || !user) return json({ error: "Sign in to manage your subscription." }, 401);

    const { data: entitlement, error } = await client.from("entitlements")
      .select("active,provider,billing_type,provider_owner_user_id")
      .eq("user_id", user.id).maybeSingle();
    if (error) throw error;
    if (!entitlement?.active || entitlement.provider !== "polar" || entitlement.billing_type !== "subscription" || entitlement.provider_owner_user_id !== user.id) {
      return json({ error: "Only the account paying for this subscription can manage or cancel it." }, 403);
    }

    const environment = (Deno.env.get("POLAR_ENVIRONMENT") || "sandbox").trim().toLowerCase();
    if (environment !== "sandbox" && environment !== "production") return json({ error: "POLAR_ENVIRONMENT must be sandbox or production." }, 503);
    const apiBase = environment === "sandbox" ? "https://sandbox-api.polar.sh/v1" : "https://api.polar.sh/v1";
    const returnUrl = new URL("/functions/v1/polar-return?flow=portal", supabaseUrl);
    const response = await fetch(`${apiBase}/customer-sessions/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${requiredEnv("POLAR_ACCESS_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ external_customer_id: user.id, return_url: returnUrl.toString() }),
    });
    const session = await response.json();
    if (!response.ok || typeof session.customer_portal_url !== "string") {
      console.error("Polar customer portal session creation failed", response.status, session);
      return json({ error: "Subscription management could not be opened." }, 502);
    }
    return json({ url: session.customer_portal_url });
  } catch (error) {
    console.error("Polar customer portal failed", error);
    return json({ error: error instanceof Error ? error.message : "Subscription management could not be opened." }, 500);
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
