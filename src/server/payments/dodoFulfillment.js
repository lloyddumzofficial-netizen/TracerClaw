import { adminSupabase } from "@/lib/supabase";
import { getDodoClient } from "@/lib/dodo";
import { getCreditPlan, getLegacyDodoProductId } from "@/lib/paymentPlans";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email";
import { verifyDodoPayment } from "@/server/payments/verifyDodoPayment";
import { getUpscaleOffer } from "@/lib/standaloneUpscale";

export function resolveDodoPaymentReference(payment) {
  const metadataId = payment?.metadata?.local_payment_id;
  if (metadataId) return { column: "id", value: metadataId };
  if (payment?.checkout_session_id) {
    return { column: "dodo_checkout_session_id", value: payment.checkout_session_id };
  }
  return null;
}

async function loadCompletePayment(payment) {
  if (Array.isArray(payment?.product_cart) && payment.product_cart.length > 0) {
    return payment;
  }
  if (!payment?.payment_id) return payment;

  const retrieved = await getDodoClient().payments.retrieve(payment.payment_id);
  return {
    ...retrieved,
    metadata: retrieved.metadata || payment.metadata,
    checkout_session_id: retrieved.checkout_session_id || payment.checkout_session_id,
  };
}

async function sendReceipt({ localPayment, credits, providerPaymentId }) {
  if (!localPayment.email) return;

  const result = await sendEmail({
    to: localPayment.email,
    subject: "Payment Successful - Credits Added",
    template: "purchaseReceipt",
    data: {
      plan: localPayment.plan,
      credits,
      receipt: providerPaymentId || "N/A",
      paymentId: providerPaymentId || "N/A",
      ...(getUpscaleOffer(localPayment.plan, "dodo") && { upscale: true }),
    },
  });

  if (!result.success) {
    logger.warn("[Dodo Payment] Failed to send receipt", {
      localPaymentId: localPayment.id,
      error: result.error,
    });
  }
}

export async function getDodoWalletBalance(userId, upscale = false) {
  if (upscale) {
    const { data, error } = await adminSupabase.from("upscale_credit_balances")
      .select("balance").eq("user_id", userId).maybeSingle();
    return error ? null : data?.balance ?? 0;
  }
  const { data } = await adminSupabase
    .from("profiles")
    .select("credits")
    .eq("id", userId)
    .single();
  return Number.isFinite(data?.credits) ? data.credits : null;
}

export async function fulfillDodoPayment({ payment, localPayment: suppliedLocalPayment, source }) {
  const completePayment = await loadCompletePayment(payment);
  let localPayment = suppliedLocalPayment;

  if (!localPayment) {
    const query = resolveDodoPaymentReference(completePayment);
    if (!query) {
      throw new Error("Missing local payment reference in Dodo payment");
    }

    const { data, error } = await adminSupabase
      .from("dodo_payments")
      .select("*")
      .eq(query.column, query.value)
      .single();
    if (error || !data) throw new Error("Local Dodo payment record not found");
    localPayment = data;
  }

  const upscaleOffer = getUpscaleOffer(localPayment.plan, "dodo");
  const plan = upscaleOffer || getCreditPlan(localPayment.plan);
  if (!plan || plan.credits !== localPayment.credits) {
    throw new Error("Local Dodo payment plan is invalid");
  }
  if (upscaleOffer && (localPayment.amount !== plan.amount || localPayment.currency !== plan.currency ||
      localPayment.catalog_version !== plan.catalogVersion || !localPayment.provider_product_id)) {
    throw new Error("Local Dodo Upscale order is invalid");
  }

  // New checkouts persist the exact product at creation time. Legacy pending
  // rows fall back to their original product environment variable only.
  const expectedProductId = localPayment.provider_product_id || getLegacyDodoProductId(localPayment.plan);
  const verification = verifyDodoPayment(localPayment, completePayment, expectedProductId);
  logger.info("[Dodo Payment] Verified successful payment", {
    source,
    localPaymentId: localPayment.id,
    providerPaymentId: completePayment.payment_id,
    checkoutSessionId: completePayment.checkout_session_id,
    paidAmount: verification.paidAmount,
    paidCurrency: verification.paidCurrency,
    adaptiveCurrency: verification.adaptiveCurrency,
  });

  // Persist the provider's actual charge separately from the immutable catalog
  // snapshot. The RPC remains the final idempotent credit grant.
  const { data: grantRows, error: grantErr } = await adminSupabase.rpc(
    upscaleOffer ? "grant_dodo_upscale_credits" : "grant_dodo_payment_credits",
    {
      payment_row_id: localPayment.id,
      provider_payment_id: completePayment.payment_id,
      provider_checkout_session_id:
        completePayment.checkout_session_id || localPayment.dodo_checkout_session_id || null,
      paid_amount: verification.paidAmount,
      paid_currency: verification.paidCurrency,
    },
  );

  if (grantErr) {
    logger.error("[Dodo Payment] Failed to grant credits", {
      source,
      localPaymentId: localPayment.id,
      error: grantErr,
    });
    throw new Error("Failed to add credits");
  }

  const grant = Array.isArray(grantRows) ? grantRows[0] : grantRows;
  const granted = Boolean(grant?.granted);
  const grantedCredits = grant?.granted_credits ?? localPayment.credits;

  if (granted) {
    await sendReceipt({
      localPayment,
      credits: grantedCredits,
      providerPaymentId: completePayment.payment_id,
    });
  }

  return {
    status: "paid",
    granted,
    credits: grantedCredits,
    balance: await getDodoWalletBalance(localPayment.user_id, Boolean(upscaleOffer)),
    ...(upscaleOffer && { wallet: "upscale" }),
  };
}

export async function markDodoPaymentStatus(payment, status) {
  const query = resolveDodoPaymentReference(payment);
  if (!query) return;

  const { error } = await adminSupabase
    .from("dodo_payments")
    .update({ status, dodo_payment_id: payment?.payment_id || null })
    .eq(query.column, query.value)
    .neq("status", "paid");

  if (error) {
    logger.warn("[Dodo Payment] Could not update payment status", { status, error });
  }
}
