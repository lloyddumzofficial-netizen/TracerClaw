import { NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase";
import { getDodoProductId, getPaymentOffer } from "@/lib/paymentPlans";
import { getDodoClient, getSiteUrl } from "@/lib/dodo";
import { enforceRateLimit } from "@/lib/rateLimit";
import { getBearerToken, parseJsonRequest, stringField } from "@/lib/apiValidation";
import { isSupportedBillingCurrency } from "@/lib/localCurrency";
import { getUpscaleOffer } from "@/lib/standaloneUpscale";

const checkoutSchema = {
  plan: stringField({
    maxLength: 32,
    pattern: /^[a-z]+$/,
    normalize: (value) => value.trim().toLowerCase(),
    message: "Invalid plan",
  }),
  billingCurrency: stringField({
    required: false,
    maxLength: 3,
    pattern: /^[A-Z]{3}$/,
    normalize: (value) => value.trim().toUpperCase(),
    message: "Invalid billing currency",
  }),
};

export const runtime = "nodejs";

export async function POST(request) {
  try {
    const token = getBearerToken(request);
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { data: { user }, error: authErr } = await adminSupabase.auth.getUser(token);
    if (authErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rateLimit = await enforceRateLimit({
      namespace: "dodo-checkout",
      identifier: user.id,
      max: 10,
      window: "10 m",
      windowMs: 10 * 60_000,
    });
    if (!rateLimit.success) {
      return NextResponse.json({ error: "Too many checkout attempts. Please try again later." }, { status: 429 });
    }

    const parsed = await parseJsonRequest(request, checkoutSchema, { allowUnknown: false });
    if (!parsed.ok) return parsed.response;

    const upscaleOffer = getUpscaleOffer(parsed.data.plan, "dodo");
    const plan = upscaleOffer || getPaymentOffer("dodo", parsed.data.plan);
    const billingCurrency = parsed.data.billingCurrency || plan?.currency;
    if (!plan) {
      return NextResponse.json({ error: "Invalid plan" }, { status: 400 });
    }
    if (!isSupportedBillingCurrency(billingCurrency)) {
      return NextResponse.json({ error: "Unsupported billing currency" }, { status: 400 });
    }
    const productId = getDodoProductId(plan);
    if (!productId || !process.env.DODO_PAYMENTS_API_KEY ||
        (process.env.VERCEL_ENV === "production" && (
          !process.env.DODO_PAYMENTS_WEBHOOK_SECRET ||
          (process.env.DODO_PAYMENTS_ENVIRONMENT || "live_mode") !== "live_mode"
        ))) {
      return NextResponse.json({ error: "Card checkout is temporarily unavailable." }, { status: 503 });
    }
    if (upscaleOffer) {
      const { data: ready, error: readyError } = await adminSupabase.rpc("upscale_credit_catalog_ready");
      if (readyError || ready !== true) {
        return NextResponse.json({ error: "Upscale Credit card checkout is temporarily unavailable." }, { status: 503 });
      }
    }

    const { data: localPayment, error: insertErr } = await adminSupabase
      .from("dodo_payments")
      .insert({
        user_id: user.id,
        email: user.email,
        plan: plan.key,
        credits: plan.credits,
        amount: plan.amount,
        currency: plan.currency,
        provider_product_id: productId,
        catalog_version: plan.catalogVersion,
        requested_billing_currency: billingCurrency,
        status: "pending",
      })
      .select("*")
      .single();

    if (insertErr || !localPayment) {
      console.error("[Dodo Checkout] Failed to create local payment:", insertErr);
      return NextResponse.json({ error: "Failed to prepare checkout" }, { status: 500 });
    }

    const siteUrl = getSiteUrl(request);
    const returnPath = upscaleOffer ? "/upscale" : "/";
    const client = getDodoClient();
    const session = await client.checkoutSessions.create({
      product_cart: [{ product_id: productId, quantity: 1 }],
      billing_currency: billingCurrency,
      customer: {
        email: user.email,
        name: user.user_metadata?.full_name || user.email?.split("@")[0] || "DesaynClaw User",
      },
      metadata: {
        local_payment_id: localPayment.id,
        user_id: user.id,
        plan: plan.key,
        credits: String(plan.credits),
      },
      return_url: `${siteUrl}${returnPath}?topup=dodo-return&paymentId=${encodeURIComponent(localPayment.id)}`,
      cancel_url: `${siteUrl}${returnPath}?topup=dodo-cancelled&paymentId=${encodeURIComponent(localPayment.id)}`,
    });

    const checkoutUrl = session.checkout_url;
    if (!checkoutUrl || (upscaleOffer && !session.session_id)) {
      await adminSupabase
        .from("dodo_payments")
        .update({ status: "failed" })
        .eq("id", localPayment.id)
        .eq("user_id", user.id);
      return NextResponse.json({ error: "Dodo checkout did not return a checkout URL" }, { status: 502 });
    }

    const { error: linkError } = await adminSupabase
      .from("dodo_payments")
      .update({ dodo_checkout_session_id: session.session_id })
      .eq("id", localPayment.id)
      .eq("user_id", user.id);
    if (upscaleOffer && linkError) {
      console.error("[Dodo Checkout] Could not bind Upscale checkout:", linkError);
      return NextResponse.json({ error: "Could not prepare Upscale checkout. Please retry." }, { status: 503 });
    }

    return NextResponse.json({ checkoutUrl });
  } catch (error) {
    console.error("[Dodo Checkout] Error:", error);
    return NextResponse.json({ error: "Failed to create Dodo checkout." }, { status: 500 });
  }
}
