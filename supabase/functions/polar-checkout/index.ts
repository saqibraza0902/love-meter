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
    if (!authorization?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);
    const token = authorization.slice("Bearer ".length);
    const supabaseUrl = requiredEnv("SUPABASE_URL");
    const authClient = createClient(supabaseUrl, requiredEnv("SUPABASE_ANON_KEY"), {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authError } = await authClient.auth.getUser(token);
    if (authError || !user) return json({ error: "Unauthorized" }, 401);

    const productId = requiredEnv("POLAR_PRODUCT_ID");
    const accessToken = requiredEnv("POLAR_ACCESS_TOKEN");
    const environment = (Deno.env.get("POLAR_ENVIRONMENT") || "sandbox").trim().toLowerCase();
    if (environment !== "sandbox" && environment !== "production") {
      return json({ error: "POLAR_ENVIRONMENT must be sandbox or production." }, 503);
    }
    if (environment === "production" && Deno.env.get("POLAR_LIVE_PAYMENTS_ENABLED") !== "true") {
      return json({ error: "Live checkout is disabled. Set POLAR_LIVE_PAYMENTS_ENABLED=true to deliberately enable it." }, 503);
    }
    const apiBase = environment === "sandbox"
      ? "https://sandbox-api.polar.sh/v1"
      : "https://api.polar.sh/v1";
    const productResponse = await fetch(`${apiBase}/products/${productId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const product = await productResponse.json();
    if (!productResponse.ok) {
      console.error("Polar product lookup failed", productResponse.status, product);
      return json({ error: "The Pro product could not be verified." }, 502);
    }
    if (product.is_recurring !== false || product.is_archived === true) {
      console.error("Configured Polar product must be an active one-time product", productId);
      return json({ error: "The configured Pro product must be active and non-recurring." }, 503);
    }

    const returnPage = new URL("/functions/v1/polar-return", supabaseUrl);
    if (returnPage.protocol !== "https:") throw new Error("SUPABASE_URL must use HTTPS for Polar redirects.");
    const checkoutResponse = await fetch(`${apiBase}/checkouts/`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        product_id: productId,
        external_customer_id: user.id,
        customer_email: user.email,
        metadata: { supabase_user_id: user.id },
        success_url: `${returnPage.toString()}?flow=success&checkout_id={CHECKOUT_ID}`,
        return_url: `${returnPage.toString()}?flow=cancelled`,
      }),
    });
    const checkout = await checkoutResponse.json();
    if (!checkoutResponse.ok) {
      console.error("Polar checkout request failed", checkoutResponse.status, checkout);
      return json({ error: "Checkout could not be created." }, 502);
    }
    if (typeof checkout.url !== "string") throw new Error("Polar did not return a checkout URL");
    return json({ url: checkout.url });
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
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
