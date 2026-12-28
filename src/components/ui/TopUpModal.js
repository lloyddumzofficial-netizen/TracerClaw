"use client";

import { memo, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { XIcon as X, PackageIcon as Package, CheckIcon as Check, ArrowRightIcon as ArrowRight, ClockCounterClockwiseIcon as History, ClockIcon as Clock } from "@/components/icons";
import { ArrowLeftIcon, CaretDownIcon, solarIconsEnabled } from "@/components/icons";
import Image from "next/image";
import { toast } from "./Toast";
import { createClient } from "@/utils/supabase/client";
import { CREDIT_PLANS, DODO_CREDIT_PLANS } from "@/lib/paymentPlans";
import { UPSCALE_PACKS, getUpscaleOffer } from "@/lib/standaloneUpscale";
import useDialogFocus from "@/hooks/useDialogFocus";
import { SUPPORTED_BILLING_CURRENCIES } from "@/lib/localCurrency";
import { safeJson } from "@/lib/safeJson";
import { analytics } from "@/lib/analytics";
import "./TopUpModal.css";

const CLOSE_FADE_FALLBACK_MS = 420;

// Derived from CREDIT_PLANS — single source of truth.
// To change prices, edit src/lib/paymentPlans.js only.
const PLANS_META = {
  tingi:   { eyebrow: 'Quick test', desc: 'For a small file or a fast production check.', features: ['2 standard traces', '1 precision trace', 'QR Ph checkout'] },
  basic:   { eyebrow: 'Occasional work', desc: 'A practical pack for one-off client jobs.', features: ['Up to 5 standard traces', 'Up to 2 precision traces', 'QR Ph or card'] },
  starter: { eyebrow: 'Regular production', desc: 'Built for a steady flow of artwork each week.', features: ['Up to 10 standard traces', 'Up to 5 precision traces', 'QR Ph or card'] },
  pro:     { eyebrow: 'Best value', desc: 'The lowest cost per Claw for active production teams.', best: true, features: ['Up to 35 standard traces', 'Up to 17 precision traces', 'QR Ph or card'] },
};

const DODO_ENABLED_PLANS = new Set(Object.keys(DODO_CREDIT_PLANS));
const PAYMENT_LOGOS = {
  qrph: "/Payments-logo/qr-ph-logo_svgstack_com_74171786789082.png",
  gcash: "/Payments-logo/gcash-logo.png",
  maya: "/Payments-logo/Maya_logo.svg.webp",
  dodo: "/Payments-logo/dodo-payments.png",
};

const CURRENCY_LABELS = {
  PHP: "Philippine Peso",
  USD: "US Dollar",
  EUR: "Euro",
  GBP: "British Pound",
  AUD: "Australian Dollar",
  CAD: "Canadian Dollar",
  SGD: "Singapore Dollar",
  MYR: "Malaysian Ringgit",
  JPY: "Japanese Yen",
  KRW: "South Korean Won",
  INR: "Indian Rupee",
  IDR: "Indonesian Rupiah",
  THB: "Thai Baht",
  AED: "UAE Dirham",
  SAR: "Saudi Riyal",
  NZD: "New Zealand Dollar",
};

function PaymentBrandStrip({ light = false }) {
  return (
    <span className={`top-up-payment-brand-strip${light ? " top-up-payment-brand-strip-light" : ""}`}>
      <Image className="top-up-payment-brand-logo top-up-payment-brand-logo-qrph" src={PAYMENT_LOGOS.qrph} alt="QR Ph" width={94} height={42} />
      <span className="top-up-payment-brand-divider" aria-hidden="true" />
      <Image className="top-up-payment-brand-logo top-up-payment-brand-logo-gcash" src={PAYMENT_LOGOS.gcash} alt="GCash" width={94} height={42} />
      <Image className="top-up-payment-brand-logo top-up-payment-brand-logo-maya" src={PAYMENT_LOGOS.maya} alt="Maya" width={82} height={42} />
    </span>
  );
}

function getPlanAnalytics(planKey, provider) {
  const plan = getUpscaleOffer(planKey, provider) || (provider === "dodo" ? DODO_CREDIT_PLANS[planKey] : CREDIT_PLANS[planKey]);
  return {
    plan: planKey,
    price: plan?.price,
    credits: plan?.credits,
  };
}

function formatCurrencyFromMinor(amount, currency = "PHP") {
  const major = Number(amount || 0) / 100;
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: major % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(major);
}

function formatLocalizedPrice(amount, pricing) {
  const rate = Number(pricing?.rate) || 1;
  return formatCurrencyFromMinor(
    Math.round(Number(amount || 0) * rate),
    pricing?.displayCurrency || pricing?.currency || pricing?.baseCurrency || "PHP",
  );
}

const TopUpModal = memo(function TopUpModal({ show = true, user, supabase: supabaseProp, initialTab = "plans", onClose, onLoginRequired, upscale = false, onCreditsAdded }) {
  const [fallbackSupabase] = useState(() => createClient());
  const supabase = supabaseProp || fallbackSupabase;
  const [step, setStep] = useState(1);
  const [plansDialogHeight, setPlansDialogHeight] = useState(null);
  const [form, setForm] = useState({ plan: upscale ? "upscalepilot" : "pro" });
  const [isStartingDodo, setIsStartingDodo] = useState(false);
  const [isStartingPayMongo, setIsStartingPayMongo] = useState(false);
  const [qrphPayment, setQrphPayment] = useState(null);
  const [activeTab, setActiveTab] = useState("plans");
  const [logs, setLogs] = useState([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef(null);
  const dialogRef = useRef(null);
  const payMongoPlan = upscale ? getUpscaleOffer(form.plan) : CREDIT_PLANS[form.plan];
  const unitLabel = upscale ? "Upscale Credits" : "Claws";

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  const [localizedPricing, setLocalizedPricing] = useState({
    country: "",
    currency: "PHP",
    rate: 1,
    estimated: false,
    primaryProvider: "paymongo",
    providers: {
      paymongo: { baseCurrency: "PHP", displayCurrency: "PHP", rate: 1, estimated: false },
      dodo: { baseCurrency: "USD", displayCurrency: "USD", rate: 1, estimated: false },
    },
  });
  const [isPricingLoading, setIsPricingLoading] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!show) return;
    setActiveTab(initialTab === "history" ? "history" : "plans");
  }, [initialTab, show]);

  useEffect(() => {
    if (!show || upscale) return;
    const controller = new AbortController();
    let savedCurrency = "";
    try {
      savedCurrency = window.localStorage.getItem("desaynclaw-pricing-currency") || "";
    } catch {
      // Local storage can be unavailable in privacy-restricted browsers.
    }

    const query = SUPPORTED_BILLING_CURRENCIES.includes(savedCurrency)
      ? `?currency=${encodeURIComponent(savedCurrency)}`
      : "";
    setIsPricingLoading(true);
    fetch(`/api/pricing/local${query}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load local pricing");
        setLocalizedPricing(data);
      })
      .catch((error) => {
        if (error.name !== "AbortError") {
          setLocalizedPricing((current) => ({ ...current, country: "", currency: "PHP", rate: 1, estimated: false }));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsPricingLoading(false);
      });

    return () => controller.abort();
  }, [show, upscale]);

  const handleCurrencyChange = useCallback(async (event) => {
    const currency = event.target.value;
    if (!SUPPORTED_BILLING_CURRENCIES.includes(currency)) return;
    setIsPricingLoading(true);
    try {
      window.localStorage.setItem("desaynclaw-pricing-currency", currency);
      const response = await fetch(`/api/pricing/local?currency=${encodeURIComponent(currency)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update currency");
      setLocalizedPricing(data);
      if (data.fallback) toast.error("Live conversion is unavailable. Base catalog prices are shown for now.");
    } catch {
      toast.error("Could not load that currency. Base catalog prices are shown instead.");
    } finally {
      setIsPricingLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "history" && user) {
      setIsLoadingLogs(true);
      supabase
        .from("credit_logs")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(50)
        .then(({ data, error }) => {
          if (!error && data) setLogs(data);
          setIsLoadingLogs(false);
        });
    }
  }, [activeTab, user, supabase]);

  useEffect(() => {
    if (!show || !user || step !== "qrph" || !qrphPayment?.localPaymentId || qrphPayment.status !== "pending") return;

    let cancelled = false;
    const checkStatus = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        if (!token) return;

        const response = await fetch(`/api/payments/paymongo/status?paymentId=${encodeURIComponent(qrphPayment.localPaymentId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await safeJson(response, "Failed to check QRPh status");
        if (!response.ok || cancelled) return;

        if (data.status === "paid") {
          setQrphPayment((current) => current ? { ...current, status: "paid", creditedAt: data.creditedAt, credits: data.credits } : current);
          toast.success(upscale ? "QR Ph payment confirmed. Your Upscale Credits were added." : "QRPh payment confirmed. Your claws were added.");
          onCreditsAdded?.();
        } else if (data.status === "failed") {
          setQrphPayment((current) => current ? { ...current, status: "failed" } : current);
        }
      } catch {
        // Keep the QR visible; webhook delivery can still complete the payment.
      }
    };

    const interval = window.setInterval(checkStatus, 4000);
    checkStatus();
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [onCreditsAdded, qrphPayment?.localPaymentId, qrphPayment?.status, show, step, supabase, upscale, user]);

  const finishClose = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
    setClosing(false);
    onClose();
    setStep(1);
    setIsStartingDodo(false);
    setIsStartingPayMongo(false);
    setQrphPayment(null);
    setActiveTab("plans");
    setForm({ plan: upscale ? "upscalepilot" : "pro" });
  }, [onClose, upscale]);

  const handleClose = useCallback(() => {
    if (closeTimer.current !== null) return;
    setClosing(true);
    closeTimer.current = window.setTimeout(finishClose, CLOSE_FADE_FALLBACK_MS);
  }, [finishClose]);

  const handleStartDodoCheckout = useCallback(async () => {
    if (!user) {
      onLoginRequired?.();
      return;
    }
    if (!DODO_ENABLED_PLANS.has(form.plan) && !(upscale && getUpscaleOffer(form.plan, "dodo"))) {
      toast.error("Mini is available through QR Ph only. Choose Basic, Starter, or Professional for card payments.");
      return;
    }

    setIsStartingDodo(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error("Please log in again before checkout.");

      const response = await fetch("/api/payments/dodo/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          plan: form.plan,
          billingCurrency: localizedPricing.providers?.dodo?.displayCurrency || "USD",
        }),
      });

      const data = await safeJson(response, "Failed to start Dodo checkout");
      if (!response.ok) throw new Error(data.error || "Failed to start Dodo checkout");
      if (!data.checkoutUrl) throw new Error("Dodo checkout URL is missing");

      analytics.checkoutStarted({ ...getPlanAnalytics(form.plan, "dodo"), provider: "dodo" });
      window.location.href = data.checkoutUrl;
    } catch (err) {
      analytics.error(err, { area: "dodo_checkout", plan: form.plan, provider: "dodo" });
      toast.error(err.message || "Failed to start Dodo checkout");
    } finally {
      setIsStartingDodo(false);
    }
  }, [form.plan, localizedPricing.providers?.dodo?.displayCurrency, onLoginRequired, supabase, upscale, user]);

  const handleStartPayMongoCheckout = useCallback(async () => {
    if (!user) {
      onLoginRequired?.();
      return;
    }

    setIsStartingPayMongo(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const token = session?.access_token;
      if (!token) throw new Error("Please log in again before QRPh checkout.");

      const response = await fetch("/api/payments/paymongo/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ plan: payMongoPlan.key }),
      });

      const data = await safeJson(response, "Failed to start QRPh payment");
      if (!response.ok) throw new Error(data.error || "Failed to start QRPh payment");
      if (!data.qrImageUrl || !data.localPaymentId) throw new Error("QRPh code is missing");

      analytics.checkoutStarted({ ...getPlanAnalytics(payMongoPlan.key, "paymongo"), provider: "paymongo_qrph" });
      setQrphPayment({
        localPaymentId: data.localPaymentId,
        qrImageUrl: data.qrImageUrl,
        amount: data.amount,
        currency: data.currency,
        expiresAt: data.expiresAt,
        status: "pending",
      });
      setStep("qrph");
    } catch (err) {
      analytics.error(err, { area: "paymongo_checkout", plan: form.plan, provider: "paymongo_qrph" });
      toast.error(err.message || "Failed to start QRPh payment");
    } finally {
      setIsStartingPayMongo(false);
    }
  }, [form.plan, onLoginRequired, payMongoPlan, supabase, user]);

  const showQrPh = !localizedPricing.country || localizedPricing.country === "PH";
  const primaryProvider = localizedPricing.primaryProvider || (showQrPh ? "paymongo" : "dodo");
  const primaryCatalog = primaryProvider === "dodo" ? DODO_CREDIT_PLANS : CREDIT_PLANS;
  const primaryPricing = localizedPricing.providers?.[primaryProvider] || localizedPricing;
  const dodoPricing = localizedPricing.providers?.dodo || {
    baseCurrency: "USD",
    displayCurrency: "USD",
    rate: 1,
    estimated: false,
  };
  const usingLocalEstimate = Boolean(primaryPricing.estimated);
  const plans = useMemo(() => Object.values(primaryCatalog).map((plan) => ({
    key: plan.key,
    label: plan.label,
    traces: plan.credits,
    price: plan.price,
    amount: plan.amount,
    eyebrow: PLANS_META[plan.key]?.eyebrow || '',
    desc: PLANS_META[plan.key]?.desc || '',
    best: PLANS_META[plan.key]?.best || false,
    features: PLANS_META[plan.key]?.features || [],
  })), [primaryCatalog]);

  useDialogFocus(upscale && show && mounted, dialogRef, handleClose);
  if (!show || !mounted) return null;

  return createPortal(
    <div
      className={`modal-overlay${closing ? " top-up-overlay-closing" : ""}`}
      inert={closing}
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && event.animationName === "topUpCloseFade" && closeTimer.current !== null) {
          finishClose();
        }
      }}
      onClick={handleClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2147483000,
        padding: '24px',
        background: 'rgba(5, 6, 7, 0.52)',
        backdropFilter: 'blur(14px) saturate(0.9)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div ref={dialogRef} role={upscale ? "dialog" : undefined} aria-modal={upscale || undefined} aria-label={upscale ? "Buy Upscale Credits" : undefined} tabIndex={upscale ? -1 : undefined} data-upscale-pack={upscale || undefined} className="modal-content top-up-modal" style={{ "--top-up-plans-height": plansDialogHeight ? `${plansDialogHeight}px` : undefined, maxWidth: upscale && step === 1 ? '480px' : '960px', width: '100%', maxHeight: 'calc(100vh - 48px)', padding: '0', overflow: 'hidden', borderRadius: '0', border: '1px solid #444', background: '#262626', display: 'flex', flexDirection: 'column', position: 'relative', zIndex: 1, boxShadow: '0 30px 90px rgba(0,0,0,0.85)' }} onClick={(e) => e.stopPropagation()}>
        
        {/* Modal Header */}
        <div className="top-up-modal-header" style={{ background: 'linear-gradient(180deg, #171717, #121212)', borderBottom: '1px solid rgba(255,255,255,0.09)', padding: '18px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <div className="top-up-modal-brand" style={{ display: 'flex', alignItems: 'center', gap: '11px' }}>
            {upscale ? <Package size={22} aria-hidden="true" /> : <Image className="top-up-modal-claw-icon" src="/new-logo/claw-credit-v2.svg" alt="" width={22} height={22} aria-hidden="true" />}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              <span style={{ fontWeight: '650', fontSize: '14px', color: '#f3f3f3' }}>{upscale ? "Upscale Credits" : "Get More Traces"}</span>
              <span style={{ fontWeight: '500', fontSize: '11px', color: '#929591' }}>{upscale ? "One-time credit packs" : "One-time Claw packs"}</span>
            </div>
          </div>
          {!upscale && <div className="top-up-modal-tabs" role="tablist" aria-label="Claw account navigation" style={{ display: 'flex', background: '#141414', borderBottom: '1px solid rgba(255,255,255,0.08)', padding: '0 24px', flexShrink: 0 }}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'plans'}
              onClick={() => { setActiveTab('plans'); setStep(1); setQrphPayment(null); }}
              className="top-up-tab-button"
              style={{ padding: '16px 20px', background: 'none', border: 'none', borderBottom: activeTab === 'plans' ? '2px solid #FFD700' : '2px solid transparent', color: activeTab === 'plans' ? '#FFD700' : '#888', fontWeight: '600', fontSize: '14px', cursor: 'var(--dc-cursor-pointer, pointer)', transition: 'all 0.2s', display: 'flex', alignItems: 'center', gap: '8px' }}
            >
              <Package size={15} /> Plans
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'history'}
              onClick={event => {
                if (activeTab === 'plans' && step === 1) {
                  setPlansDialogHeight(event.currentTarget.closest(".top-up-modal").getBoundingClientRect().height);
                }
                setActiveTab('history');
                setStep(1);
                setQrphPayment(null);
              }}
              className="top-up-tab-button"
              style={{ padding: '16px 20px', background: 'none', border: 'none', borderBottom: activeTab === 'history' ? '2px solid #FFD700' : '2px solid transparent', color: activeTab === 'history' ? '#FFD700' : '#888', fontWeight: '600', fontSize: '14px', cursor: 'var(--dc-cursor-pointer, pointer)', transition: 'all 0.2s', display: 'flex', alignItems: 'center', gap: '8px' }}
            >
              <History size={15} /> Activity
            </button>
          </div>}
          <button className="top-up-modal-close" aria-label="Close top-up plans" onClick={handleClose} style={{ background: 'none', border: 'none', color: '#888', cursor: 'var(--dc-cursor-pointer, pointer)', padding: '4px' }}><X size={16} /></button>
        </div>

        <div className={`top-up-modal-body top-up-modal-body-${activeTab === 'history' ? 'activity' : step === 1 ? upscale ? 'upscale' : 'plans' : 'payment'}`} style={{ background: '#262626', padding: '24px', overflowY: 'auto', minHeight: 0 }}>
          {upscale && step === 1 ? (
            <section className="upscale-pack-picker">
              <header className="upscale-pack-intro">
                <h2>Choose your credit pack</h2>
                <p>Top up your Upscale Studio wallet for high-resolution artwork.</p>
                <div className="upscale-pack-rates"><span><b>2K</b> 1 credit per image</span><span><b>4K</b> 2 credits per image</span></div>
              </header>
              <div className="upscale-pack-grid" role="group" aria-label="Choose Upscale Credit pack">
                {UPSCALE_PACKS.map(pack => {
                  const ph = getUpscaleOffer(pack.key);
                  const intl = getUpscaleOffer(pack.key, "dodo");
                  return <button key={pack.key} type="button" className="upscale-pack-card" aria-pressed={form.plan === pack.key}
                    disabled={isStartingPayMongo || isStartingDodo}
                    onClick={() => { if (form.plan !== pack.key) setQrphPayment(null); setForm({ plan: pack.key }); }}>
                    <span className="upscale-pack-name">{pack.label}{pack.key === "upscalepro" && <small>Best value</small>}</span>
                    <span className="upscale-pack-quantity">{pack.credits}<small> credits</small></span>
                    <span className="upscale-pack-price">{ph.price}<small> / {intl.price} USD</small></span>
                    <span className="upscale-pack-capacity"><Check size={14} /> {pack.credits} × 2K or {Math.floor(pack.credits / 2)} × 4K</span>
                  </button>;
                })}
              </div>
              <div className="upscale-pack-checkout">
                <div><h3>Payment method</h3><p>{payMongoPlan.credits} credits selected</p></div>
                <div className="upscale-pack-methods">
                  <button type="button" disabled={isStartingPayMongo || isStartingDodo}
                    onClick={() => qrphPayment?.status === "pending" ? setStep("qrph") : handleStartPayMongoCheckout()}>
                    <span><Image src={PAYMENT_LOGOS.qrph} alt="" width={29} height={20} />{isStartingPayMongo ? "Preparing QR…" : qrphPayment?.status === "pending" ? "Show payment QR" : "Pay with QR Ph"}</span><strong>{payMongoPlan.price}</strong>
                  </button>
                  <button type="button" disabled={isStartingPayMongo || isStartingDodo} onClick={handleStartDodoCheckout}>
                    <span>{isStartingDodo ? "Opening checkout…" : "Pay by card · Dodo"}</span><strong>{getUpscaleOffer(form.plan, "dodo").price} USD</strong>
                  </button>
                </div>
              </div>
              <p className="upscale-pack-footnote">Secure one-time payments. International checkout shows the final charge before payment.</p>
            </section>
          ) : activeTab === 'history' ? (
            <div>
              <div className="top-up-activity-heading">
                <h2>Claw Activity</h2>
                <p>Transactions and usage from the last 3 days.</p>
              </div>
              
              {!user ? (
                <div style={{ textAlign: 'center', padding: '40px 20px', color: '#888' }}>Please log in to view your claw history.</div>
              ) : isLoadingLogs ? (
                <div style={{ textAlign: 'center', padding: '40px 20px', color: '#888' }}>Loading logs...</div>
              ) : logs.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px 20px', background: '#2a2a2a', border: '1px dashed #444', borderRadius: '8px' }}>
                  <Clock size={32} color="#555" style={{ marginBottom: '12px' }} />
                  <div style={{ color: '#aaa', fontSize: '14px' }}>No transactions found in the last 3 days.</div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {logs.map((log) => (
                    <div key={log.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#2a2a2a', padding: '16px', borderRadius: '8px', border: '1px solid #333' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <span style={{ color: '#fff', fontSize: '14px', fontWeight: '500' }}>{log.action}</span>
                        <span style={{ color: '#666', fontSize: '12px' }}>{new Date(log.created_at).toLocaleString()}</span>
                      </div>
                      <div style={{ fontSize: '16px', fontWeight: '700', color: log.amount > 0 ? '#4ade80' : '#ef4444' }}>
                        {log.amount > 0 ? '+' : ''}{log.amount}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : step === 1 ? (
            <>
              <div className="top-up-pricing-hero">
                {!user && (
                  <div className="top-up-login-note">
                    Welcome. You need claws to trace images. Please select a plan and log in.
                  </div>
                )}
                <div className="top-up-pricing-title-row">
                  <h2>Plans &amp; Pricing</h2>
                  <p className="top-up-pricing-rates">
                    <span>Standard <strong>1 Claw</strong> per design</span>
                    <span>Precision SVG <strong>2 Claws</strong> per design</span>
                    <span>Front and back count as two designs.</span>
                  </p>
                </div>
                <div className="top-up-currency-row">
                  <label htmlFor="top-up-currency">Display currency</label>
                  <div className="top-up-currency-control">
                    <select
                      id="top-up-currency"
                      aria-describedby="top-up-currency-note"
                      value={localizedPricing.currency}
                      onChange={handleCurrencyChange}
                      disabled={isPricingLoading}
                    >
                      {SUPPORTED_BILLING_CURRENCIES.map((currency) => (
                        <option value={currency} key={currency}>
                          {currency} — {CURRENCY_LABELS[currency]}
                        </option>
                      ))}
                    </select>
                    <CaretDownIcon size={14} weight="bold" aria-hidden="true" />
                  </div>
                  <span id="top-up-currency-note">
                    {isPricingLoading
                      ? "Updating…"
                      : usingLocalEstimate
                        ? `Estimated from ${primaryPricing.baseCurrency} · Final price at checkout`
                        : primaryProvider === "dodo"
                          ? "Dodo card checkout price"
                          : "PayMongo local checkout price"}
                  </span>
                </div>
              </div>

              <div className={`top-up-plans-grid top-up-pricing-table${plans.length === 3 ? ' top-up-pricing-table-three' : ''}`} data-estimated={usingLocalEstimate}>
                {plans.map(p => {
                  const unavailable = p.key === "tingi" && !showQrPh;
                  return (
                  <article key={p.key} className={`top-up-plan-card${p.best ? ' top-up-plan-card-featured' : ''}${unavailable ? ' top-up-plan-card-unavailable' : ''}`}>
                    <div className="top-up-plan-name">
                      <h3>{p.label}</h3>
                      {p.best && <span>{p.eyebrow}</span>}
                    </div>

                    <p className="top-up-plan-desc">{p.desc}</p>

                    <div className="top-up-plan-price">
                      <strong>{formatLocalizedPrice(p.amount, primaryPricing)}</strong>
                    </div>
                    <div className="top-up-plan-base-price">
                      One-time purchase{usingLocalEstimate && ` · Base ${p.price}`}
                    </div>

                    <div className="top-up-plan-claws">
                      <strong>{p.traces}</strong>
                      <span className="top-up-plan-claw-label"><Image src="/new-logo/claw-credit-v2.svg" alt="" width={14} height={14} aria-hidden="true" />Claws</span>
                      <small>{formatLocalizedPrice(p.amount / p.traces, primaryPricing)} each</small>
                    </div>

                    <ul className="top-up-plan-features">
                      {p.features.map((feat) => (
                        <li className="top-up-plan-feature" key={feat}><Check size={14} aria-hidden="true" /> {feat === "QR Ph or card" && !showQrPh ? "Secure card checkout" : feat}</li>
                      ))}
                    </ul>
                    <button
                      disabled={unavailable}
                      onClick={(event) => {
                        if (unavailable) return;
                        if (!user) {
                          onLoginRequired?.();
                          return;
                        }
                        setPlansDialogHeight(event.currentTarget.closest(".top-up-modal").offsetHeight);
                        setForm(f => ({ ...f, plan: p.key }));
                        setStep(2);
                      }}
                      className={`top-up-plan-button${p.best ? ' top-up-plan-button-featured' : ''}`}
                    >
                      {unavailable ? 'Philippines only' : user ? 'Select Plan' : 'Log in to Purchase'} {!unavailable && <ArrowRight size={14} />}
                    </button>
                  </article>
                  );
                })}
              </div>
            </>
          ) : step === 2 ? (
            <>
              <div className="top-up-payment-hero" style={{ textAlign: 'center', marginBottom: '28px' }}>
                <div className="top-up-payment-eyebrow">Checkout · Step 2 of 2</div>
                <h2>How would you like to pay?</h2>
                <p>Pay once and your Claws are credited automatically after confirmation.</p>
                <div className="top-up-payment-plan-summary">
                  <span className="top-up-payment-plan-name">{primaryCatalog[form.plan]?.label} plan</span>
                  <span className="top-up-payment-plan-values">
                    <strong className="top-up-payment-plan-value">{primaryCatalog[form.plan]?.credits} Claws</strong>
                  </span>
                </div>
              </div>

              <div className={`top-up-payment-grid${showQrPh ? '' : ' top-up-payment-grid-single'}`}>
                {showQrPh && (
                <button
                  type="button"
                  className="top-up-payment-option top-up-payment-option-featured"
                  onClick={handleStartPayMongoCheckout}
                  disabled={isStartingPayMongo || isStartingDodo}
                  style={{ cursor: (isStartingPayMongo || isStartingDodo) ? 'not-allowed' : 'var(--dc-cursor-pointer, pointer)', opacity: (isStartingPayMongo || isStartingDodo) ? 0.65 : 1 }}
                >
                  <span className="top-up-payment-option-head">
                    <PaymentBrandStrip />
                    <span className="top-up-payment-option-tag">Recommended</span>
                  </span>
                  <span className="top-up-payment-copy">
                    <span className="top-up-payment-title">Pay with QR Ph</span>
                    <span className="top-up-payment-desc">
                      Generate a secure QR code, then scan it using GCash, Maya, or any QR Ph-enabled app.
                    </span>
                  </span>
                  <span className="top-up-payment-option-foot">
                    <span>{formatCurrencyFromMinor(CREDIT_PLANS[form.plan]?.amount, "PHP")}</span>
                    <span className="top-up-payment-status">
                      {isStartingPayMongo ? 'Generating QR…' : <>Continue <ArrowRight size={14} /></>}
                    </span>
                  </span>
                </button>
                )}

                <button
                  type="button"
                  className={`top-up-payment-option${showQrPh ? '' : ' top-up-payment-option-featured'}`}
                  onClick={handleStartDodoCheckout}
                  disabled={isStartingDodo || isStartingPayMongo || form.plan === 'tingi'}
                  style={{ cursor: (isStartingDodo || isStartingPayMongo || form.plan === 'tingi') ? 'not-allowed' : 'var(--dc-cursor-pointer, pointer)', opacity: (isStartingDodo || isStartingPayMongo || form.plan === 'tingi') ? 0.58 : 1 }}
                >
                  <span className="top-up-payment-option-head">
                    <span className="top-up-payment-logo-tile">
                      <Image src={PAYMENT_LOGOS.dodo} alt="Dodo Payments" width={172} height={42}
                        style={{ width: "100%", height: "100%", objectFit: "contain", display: "block" }} />
                    </span>
                    <span className="top-up-payment-option-tag">Cards worldwide</span>
                  </span>
                  <span className="top-up-payment-copy">
                    <span className="top-up-payment-title">Pay by card</span>
                    <span className="top-up-payment-desc">
                      {form.plan === 'tingi'
                        ? 'Card checkout starts at Basic. Use QR Ph for the Mini package.'
                        : 'Pay securely using your debit or credit card through the Dodo hosted checkout.'}
                    </span>
                  </span>
                  <span className="top-up-payment-option-foot">
                    <span>{form.plan === 'tingi'
                      ? 'Unavailable for Mini'
                      : `${formatLocalizedPrice(DODO_CREDIT_PLANS[form.plan]?.amount, dodoPricing)}${dodoPricing.estimated ? ` · base ${DODO_CREDIT_PLANS[form.plan]?.price}` : ''}`}</span>
                    <span className="top-up-payment-status">
                      {form.plan === 'tingi' ? 'Basic or higher' : isStartingDodo ? 'Opening…' : <>Continue <ArrowRight size={14} /></>}
                    </span>
                  </span>
                </button>
              </div>

              <div className="top-up-payment-nav">
                <button className="top-up-secondary-button" onClick={() => setStep(1)} disabled={isStartingPayMongo || isStartingDodo} style={{ padding: '12px 24px', background: 'transparent', color: '#d5d5d5', border: '1px solid #555', borderRadius: '6px', cursor: (isStartingPayMongo || isStartingDodo) ? 'not-allowed' : 'var(--dc-cursor-pointer, pointer)', fontSize: '14px', fontWeight: '500' }}>
                  {solarIconsEnabled ? <><ArrowLeftIcon size={14} aria-hidden="true" />Back to plans</> : "← Back to plans"}
                </button>
              </div>
            </>
          ) : step === "qrph" ? (
            <div className="top-up-qrph-screen">
              <div className="top-up-qrph-header">
                <span className="top-up-qrph-eyebrow">QR Ph · Automatic payment</span>
                <h2>Scan with GCash or Maya</h2>
                <p>Open your e-wallet, scan the code, and confirm the exact amount.</p>
                <div className="top-up-qrph-order" aria-label="Selected package and amount">
                  {!upscale && <span>{payMongoPlan.label} package</span>}
                  <strong>{payMongoPlan.credits} {unitLabel}</strong>
                  <span aria-hidden="true">·</span>
                  <strong>{qrphPayment?.amount ? formatCurrencyFromMinor(qrphPayment.amount, qrphPayment.currency) : payMongoPlan.price}</strong>
                </div>
              </div>

              <div className="top-up-qrph-layout">
                <div className="top-up-qrph-code-card">
                  {qrphPayment?.qrImageUrl ? (
                    <img
                      src={qrphPayment.qrImageUrl}
                      alt="QRPh payment code"
                      className="top-up-qrph-code"
                    />
                  ) : (
                    <div className="top-up-qrph-preparing">Preparing QR...</div>
                  )}
                  <PaymentBrandStrip light />
                </div>

                <div className="top-up-qrph-details">
                  <div>
                    <div className="top-up-qrph-details-head">
                      <span className="top-up-qrph-provider">Secure checkout</span>
                      <span
                        className={`top-up-qrph-status top-up-qrph-status-${qrphPayment?.status === 'paid' ? 'paid' : qrphPayment?.status === 'failed' ? 'failed' : 'waiting'}`}
                        role="status"
                        aria-live="polite"
                      >
                        <span className="top-up-qrph-status-dot" aria-hidden="true" />
                        {qrphPayment?.status === 'paid' ? 'Paid' : qrphPayment?.status === 'failed' ? 'Failed' : 'Waiting for payment'}
                      </span>
                    </div>

                    <div className="top-up-qrph-amount">
                      <span>Amount due</span>
                      <strong>
                        {qrphPayment?.amount ? formatCurrencyFromMinor(qrphPayment.amount, qrphPayment.currency) : payMongoPlan.price}
                      </strong>
                    </div>

                    <div className="top-up-qrph-steps">
                      {[
                        'Open GCash or Maya and tap Scan QR.',
                        'Scan this code and confirm the exact amount shown.',
                        `Your ${unitLabel} are added automatically after confirmation.`,
                      ].map((item, index) => (
                        <div className="top-up-qrph-step" key={item}>
                          <span>{index + 1}</span>
                          <span>{item}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="top-up-qrph-footer">
                    <div className="top-up-qrph-actions">
                    <button
                      type="button"
                      onClick={() => setStep(upscale ? 1 : 2)}
                      className="top-up-qrph-button top-up-qrph-button-secondary"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={handleClose}
                      className="top-up-qrph-button top-up-qrph-button-primary"
                    >
                      {qrphPayment?.status === 'paid' ? 'Done' : 'Close'}
                    </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
});

export default TopUpModal;
