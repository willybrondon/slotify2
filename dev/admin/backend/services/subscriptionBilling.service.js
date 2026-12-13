/**
 * SaaS subscription billing (Stripe Checkout) — Price IDs come from admin SubscriptionPlan.
 * Affiliation: after paid invoice, Skedisy calls Partnero transactions API (not Partnero↔Stripe app).
 */

const stripeLib = require("stripe");
const Setting = require("../models/setting.model");
const Salon = require("../models/salon.model");
const SubscriptionPlan = require("../models/subscriptionPlan.model");
const partnero = require("./partnero.service");
const PendingAffiliateSale = require("../models/pendingAffiliateSale.model");
const { assignPlanToSalon } = require("./subscription.service");
const {
  SUBSCRIPTION_BILLING_PACKS,
  getBillingPack,
} = require("../constants/subscriptionBillingPacks");

async function getStripeClient() {
  const setting = await Setting.findOne().sort({ createdAt: -1 }).lean();
  const secret =
    global.settingJSON?.stripeSecretKey ||
    (setting && setting.stripeSecretKey) ||
    process.env.STRIPE_SECRET_KEY ||
    "";
  if (!String(secret).trim()) {
    throw new Error("Stripe n'est pas configuré (clé secrète manquante).");
  }
  return stripeLib(String(secret).trim());
}

function baseUrl() {
  return String(process.env.baseURL || "https://skedisy.com").replace(/\/+$/, "");
}

function pickPriceId(plan, interval) {
  if (!plan) return "";
  if (interval === "year") {
    return String(plan.stripePriceIdYearly || "").trim();
  }
  return String(plan.stripePriceIdMonthly || "").trim();
}

function isMissingStripeResourceError(err) {
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "resource_missing" ||
    msg.includes("no such price") ||
    msg.includes("no such product") ||
    msg.includes("no such customer")
  );
}

async function priceExistsOnCurrentStripe(stripe, priceId) {
  const id = String(priceId || "").trim();
  if (!id) return false;
  try {
    const price = await stripe.prices.retrieve(id);
    return Boolean(price && price.id && price.active !== false);
  } catch (err) {
    if (isMissingStripeResourceError(err)) return false;
    throw err;
  }
}

function planAmountForInterval(plan, interval) {
  if (interval === "year") return Number(plan.priceYearly) || 0;
  return Number(plan.priceMonthly) || 0;
}

/**
 * Ensure a Stripe Price exists for the plan/interval (create + persist if missing).
 * Recreates IDs that belong to another Stripe account after a platform key change.
 */
async function ensureStripePrice(plan, interval) {
  const billingInterval = interval === "year" ? "year" : "month";
  const stripe = await getStripeClient();
  const existing = pickPriceId(plan, billingInterval);
  if (existing && (await priceExistsOnCurrentStripe(stripe, existing))) {
    return existing;
  }

  const amount = planAmountForInterval(plan, billingInterval);
  if (!(amount > 0)) {
    throw new Error("Montant du plan invalide pour ce cycle de facturation.");
  }

  const currency = String(plan.currency || "EUR").toLowerCase();

  const product = await stripe.products.create({
    name: `Skedisy — ${plan.name}`,
    description: plan.tagline || undefined,
    metadata: {
      skedisyPlanId: plan.planId,
      skedisyTier: plan.tier || "",
    },
  });

  const price = await stripe.prices.create({
    product: product.id,
    unit_amount: Math.round(amount * 100),
    currency,
    recurring: { interval: billingInterval },
    metadata: {
      skedisyPlanId: plan.planId,
      skedisyInterval: billingInterval,
    },
  });

  if (billingInterval === "year") {
    plan.stripePriceIdYearly = price.id;
  } else {
    plan.stripePriceIdMonthly = price.id;
  }
  await plan.save();
  return price.id;
}

/**
 * Blow Up–style pack: recurring every N months at the intro pack amount.
 */
async function ensureStripePriceForPack(plan, pack) {
  if (!plan || !pack) {
    throw new Error("Plan ou pack manquant");
  }
  const byPack =
    plan.stripePriceIdsByPack && typeof plan.stripePriceIdsByPack === "object"
      ? { ...plan.stripePriceIdsByPack }
      : {};
  const existing = String(byPack[pack.packId] || "").trim();
  const stripe = await getStripeClient();
  if (existing && (await priceExistsOnCurrentStripe(stripe, existing))) {
    return existing;
  }

  const amount = Number(pack.price) || 0;
  if (!(amount > 0)) {
    throw new Error("Montant du pack invalide");
  }

  const currency = String(plan.currency || "EUR").toLowerCase();
  const months = Math.max(1, Number(pack.months) || 1);

  const product = await stripe.products.create({
    name: `Skedisy — ${plan.name} (${pack.label})`,
    description: plan.tagline || undefined,
    metadata: {
      skedisyPlanId: plan.planId,
      skedisyPackId: pack.packId,
      skedisyTier: plan.tier || "",
    },
  });

  const price = await stripe.prices.create({
    product: product.id,
    unit_amount: Math.round(amount * 100),
    currency,
    recurring: { interval: "month", interval_count: months },
    metadata: {
      skedisyPlanId: plan.planId,
      skedisyPackId: pack.packId,
      skedisyMonths: String(months),
    },
  });

  byPack[pack.packId] = price.id;
  plan.stripePriceIdsByPack = byPack;
  plan.markModified("stripePriceIdsByPack");
  await plan.save();
  return price.id;
}

async function ensureStripeCustomer(salon, stripe) {
  const partnerKey = String(salon.partnero?.partnerKey || "").trim();
  const customerKey = partnero.customerKeyFromEmail(
    salon.partnero?.customerKey || salon.email
  ) || String(salon._id);

  let customerId = String(salon.subscription?.stripeCustomerId || "").trim();
  if (customerId) {
    try {
      await stripe.customers.retrieve(customerId);
    } catch (err) {
      if (!isMissingStripeResourceError(err)) throw err;
      customerId = "";
    }
  }
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: salon.email || undefined,
      name: salon.name || undefined,
      metadata: {
        salonId: String(salon._id),
        ...partnero.stripeAttribution({ partnerKey, customerKey }).metadata,
      },
    });
    customerId = customer.id;
    salon.subscription = salon.subscription || {};
    salon.subscription.stripeCustomerId = customerId;
    salon.markModified("subscription");
    await salon.save();
  }
  return { customerId, partnerKey, customerKey };
}

/**
 * Start Stripe Checkout for a paid plan (auto-creates Price IDs when missing).
 * Prefer Blow Up–style packId (1m / 3m / 12m); falls back to month|year.
 */
async function createSubscriptionCheckout(salon, { planId, interval, packId }) {
  const id = String(planId || "").toLowerCase().trim();
  const pack = getBillingPack(packId);
  const billingInterval = interval === "year" ? "year" : "month";
  const plan = await SubscriptionPlan.findOne({ planId: id, isActive: true });
  if (!plan) throw new Error("Plan introuvable ou inactif");
  if (
    plan.tier === "free" ||
    (!(Number(plan.priceMonthly) > 0 || Number(plan.priceYearly) > 0) && !pack)
  ) {
    throw new Error("Ce plan ne nécessite pas de paiement.");
  }

  const priceId = pack
    ? await ensureStripePriceForPack(plan, pack)
    : await ensureStripePrice(plan, billingInterval);
  const stripe = await getStripeClient();
  const { customerId, partnerKey, customerKey } = await ensureStripeCustomer(
    salon,
    stripe
  );

  const successUrl = `${baseUrl()}/salonpanel/profile?tab=subscription&billing=success&session_id={CHECKOUT_SESSION_ID}`;
  const cancelUrl = `${baseUrl()}/salonpanel/profile?tab=subscription&billing=cancelled`;

  const metaInterval = pack ? `pack_${pack.packId}` : billingInterval;
  const aff = partnero.stripeAttribution({ partnerKey, customerKey });
  const subscriptionData = {
    metadata: {
      salonId: String(salon._id),
      planId: plan.planId,
      interval: metaInterval,
      packId: pack?.packId || "",
      ...aff.metadata,
    },
  };
  const trialDays = Number(plan.trialDays) || 0;
  const neverPaid =
    !salon.subscription?.stripeSubscriptionId &&
    !["active", "trialing", "past_due"].includes(
      String(salon.subscription?.status || "")
    );
  // Packs already include intro pricing — skip trial stacking.
  if (trialDays > 0 && neverPaid && !pack) {
    subscriptionData.trial_period_days = trialDays;
  }

  const sessionParams = {
    mode: "subscription",
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    allow_promotion_codes: true,
    metadata: {
      type: "saas_subscription",
      salonId: String(salon._id),
      planId: plan.planId,
      interval: metaInterval,
      packId: pack?.packId || "",
      ...aff.metadata,
    },
    subscription_data: subscriptionData,
  };
  if (aff.client_reference_id) {
    sessionParams.client_reference_id = aff.client_reference_id;
  }

  let session;
  try {
    session = await stripe.checkout.sessions.create(sessionParams);
  } catch (err) {
    if (!isMissingStripeResourceError(err)) throw err;
    if (pack) {
      const byPack =
        plan.stripePriceIdsByPack && typeof plan.stripePriceIdsByPack === "object"
          ? { ...plan.stripePriceIdsByPack }
          : {};
      delete byPack[pack.packId];
      plan.stripePriceIdsByPack = byPack;
      plan.markModified("stripePriceIdsByPack");
      await plan.save();
      sessionParams.line_items = [
        { price: await ensureStripePriceForPack(plan, pack), quantity: 1 },
      ];
    } else {
      if (billingInterval === "year") plan.stripePriceIdYearly = "";
      else plan.stripePriceIdMonthly = "";
      await plan.save();
      sessionParams.line_items = [
        { price: await ensureStripePrice(plan, billingInterval), quantity: 1 },
      ];
    }
    session = await stripe.checkout.sessions.create(sessionParams);
  }

  return {
    checkoutUrl: session.url,
    sessionId: session.id,
    planId: plan.planId,
    interval: metaInterval,
    packId: pack?.packId || "",
    mode: "checkout",
  };
}

/**
 * Choose / change plan: Checkout for new sub, or in-place Stripe update if already subscribed.
 */
async function chooseOrChangePlan(salon, { planId, interval, packId }) {
  const id = String(planId || "").toLowerCase().trim();
  const pack = getBillingPack(packId);
  const billingInterval = interval === "year" ? "year" : "month";
  const plan = await SubscriptionPlan.findOne({ planId: id, isActive: true });
  if (!plan) throw new Error("Plan introuvable ou inactif");

  const currentId = String(salon.subscription?.planId || "free").toLowerCase();
  const currentPack = String(salon.subscription?.packId || "").toLowerCase();
  const existingSubId = String(salon.subscription?.stripeSubscriptionId || "").trim();

  // Free plan: no Stripe payment — assign directly (or cancel via portal if paid)
  if (
    !pack &&
    (plan.tier === "free" || !(planAmountForInterval(plan, billingInterval) > 0))
  ) {
    if (existingSubId) {
      throw new Error(
        "Pour passer au plan gratuit, utilisez « Gérer / factures » et annulez l'abonnement Stripe."
      );
    }
    await assignPlanToSalon(salon._id, { planId: plan.planId, status: "active" });
    return {
      mode: "assigned",
      planId: plan.planId,
      interval: billingInterval,
      message: "Plan gratuit activé.",
    };
  }

  // Already on this paid plan (+ same pack when provided) with active Stripe sub
  if (
    existingSubId &&
    currentId === plan.planId &&
    (!pack || currentPack === pack.packId) &&
    ["active", "trialing"].includes(String(salon.subscription?.status || ""))
  ) {
    return {
      mode: "unchanged",
      planId: plan.planId,
      packId: pack?.packId || "",
      message: "Ce plan est déjà actif.",
    };
  }

  // Existing Stripe subscription → switch price in place (proration)
  if (existingSubId) {
    const priceId = pack
      ? await ensureStripePriceForPack(plan, pack)
      : await ensureStripePrice(plan, billingInterval);
    const stripe = await getStripeClient();
    let subscription;
    try {
      subscription = await stripe.subscriptions.retrieve(existingSubId);
    } catch (err) {
      if (!isMissingStripeResourceError(err)) throw err;
      salon.subscription.stripeSubscriptionId = "";
      salon.subscription.stripeCustomerId = "";
      salon.markModified("subscription");
      await salon.save();
      return createSubscriptionCheckout(salon, {
        planId: plan.planId,
        interval: billingInterval,
        packId: pack?.packId,
      });
    }
    const itemId = subscription.items?.data?.[0]?.id;
    if (!itemId) {
      return createSubscriptionCheckout(salon, {
        planId: plan.planId,
        interval: billingInterval,
        packId: pack?.packId,
      });
    }

    const metaInterval = pack ? `pack_${pack.packId}` : billingInterval;
    const updated = await stripe.subscriptions.update(existingSubId, {
      items: [{ id: itemId, price: priceId }],
      proration_behavior: "create_prorations",
      metadata: {
        ...(subscription.metadata || {}),
        salonId: String(salon._id),
        planId: plan.planId,
        interval: metaInterval,
        packId: pack?.packId || "",
      },
    });

    await applySubscriptionToSalon(salon, updated, plan.planId, pack?.packId);
    return {
      mode: "updated",
      planId: plan.planId,
      interval: metaInterval,
      packId: pack?.packId || "",
      message: "Plan mis à jour. La facturation Stripe a été ajustée (prorata).",
    };
  }

  return createSubscriptionCheckout(salon, {
    planId: plan.planId,
    interval: billingInterval,
    packId: pack?.packId,
  });
}

async function findSalonFromStripeObject(obj) {
  const meta = obj?.metadata || {};
  if (meta.salonId) {
    const s = await Salon.findById(meta.salonId);
    if (s) return s;
  }
  const customerId =
    typeof obj?.customer === "string"
      ? obj.customer
      : obj?.customer?.id || "";
  if (customerId) {
    const s = await Salon.findOne({
      "subscription.stripeCustomerId": customerId,
    });
    if (s) return s;
  }
  const subId =
    typeof obj?.subscription === "string"
      ? obj.subscription
      : obj?.id?.startsWith?.("sub_")
        ? obj.id
        : "";
  if (subId) {
    const s = await Salon.findOne({
      "subscription.stripeSubscriptionId": subId,
    });
    if (s) return s;
  }
  return null;
}

function alreadyLoggedSale(salon, txnKey) {
  const sales = Array.isArray(salon.partnero?.sales) ? salon.partnero.sales : [];
  return sales.some((s) => s && s.key === txnKey && s.status === "recorded");
}

async function markSale(salon, entry) {
  salon.partnero = salon.partnero || {};
  if (!Array.isArray(salon.partnero.sales)) salon.partnero.sales = [];
  const idx = salon.partnero.sales.findIndex((s) => s && s.key === entry.key);
  if (idx >= 0) salon.partnero.sales[idx] = { ...salon.partnero.sales[idx], ...entry };
  else salon.partnero.sales.push(entry);
  // keep last 40
  if (salon.partnero.sales.length > 40) {
    salon.partnero.sales = salon.partnero.sales.slice(-40);
  }
  salon.markModified("partnero");
  await salon.save();
}

/**
 * Notify Partnero of a paid invoice (commission). Soft-fail.
 */
async function recordAffiliateSale(salon, {
  transactionKey,
  amount,
  currency,
  planId,
  interval,
}) {
  const txnKey = String(transactionKey || "").trim();
  if (!txnKey || !(Number(amount) > 0)) {
    return { ok: false, skipped: true };
  }
  if (alreadyLoggedSale(salon, txnKey)) {
    return { ok: true, duplicate: true };
  }

  const customerKey =
    partnero.customerKeyFromEmail(salon.email) ||
    String(salon.partnero?.customerKey || salon._id);
  const partnerKey = String(salon.partnero?.partnerKey || "").trim();
  if (!partnerKey) {
    return { ok: false, skipped: true, reason: "no_partner" };
  }

  // Ensure customer exists in Partnero when we have a partner (phase 1 may have missed)
  if (partnerKey && !salon.partnero?.signupSynced) {
    const sync = await partnero.createReferredCustomer({
      partnerKey,
      customerKey,
      email: salon.email,
      name: salon.name,
      coupon: salon.partnero?.coupon || "",
      referralUrl: salon.partnero?.referralUrl || "",
    });
    if (sync.ok) {
      salon.partnero.signupSynced = true;
      salon.partnero.customerKey = customerKey;
      salon.partnero.partnerKey = partnerKey;
      salon.markModified("partnero");
      await salon.save();
    }
  }

  const result = await partnero.createSaleTransaction({
    customerKey,
    customerEmail: salon.email,
    partnerKey,
    transactionKey: txnKey,
    amount: Number(amount),
    currency: currency || "EUR",
    productId: planId || salon.subscription?.planId || "",
    productType: interval === "year" ? "yearly" : "monthly",
    referralUrl: salon.partnero?.referralUrl || "",
  });

  await markSale(salon, {
    key: txnKey,
    amount: Number(amount),
    planId: planId || salon.subscription?.planId || "",
    interval: interval || "month",
    syncedAt: new Date(),
    status: result.ok ? "recorded" : "failed",
    error: result.ok ? "" : String(result.data?.message || result.reason || ""),
  });

  return result;
}

function isLikelyMongoId(value) {
  return /^[a-fA-F0-9]{24}$/.test(String(value || "").trim());
}

function partnerKeyFromStripeObject(obj) {
  const details = obj?.subscription_details?.metadata || {};
  const fromMeta = String(
    obj?.metadata?.partneroPartnerKey ||
      obj?.metadata?.partner_key ||
      details.partneroPartnerKey ||
      details.partner_key ||
      obj?.subscription_details?.metadata?.partneroPartnerKey ||
      obj?.subscription_details?.metadata?.partner_key ||
      ""
  ).trim();
  if (fromMeta) return fromMeta;
  const affParam = String(obj?.metadata?.partneroAffParam || "").trim();
  if (affParam) return affParam;
  const ref = String(obj?.client_reference_id || "").trim();
  if (ref && !isLikelyMongoId(ref)) return ref;
  return "";
}

async function rememberPendingAffiliateSale({
  stripeCustomerId,
  stripeInvoiceId,
  stripeSessionId,
  stripeSubscriptionId,
  partnerKey,
  coupon,
  referralUrl,
  email,
  amount,
  currency,
  planId,
  interval,
}) {
  const invoiceId = String(stripeInvoiceId || "").trim();
  const partner = String(partnerKey || "").trim();
  if (!invoiceId || !partner || !(Number(amount) > 0)) return null;
  await PendingAffiliateSale.findOneAndUpdate(
    { stripeInvoiceId: invoiceId },
    {
      stripeCustomerId: String(stripeCustomerId || ""),
      stripeInvoiceId: invoiceId,
      stripeSessionId: String(stripeSessionId || ""),
      stripeSubscriptionId: String(stripeSubscriptionId || ""),
      partnerKey: partner,
      coupon: String(coupon || "").trim(),
      referralUrl: String(referralUrl || "").trim().slice(0, 500),
      email: String(email || "").trim().toLowerCase(),
      amount: Number(amount),
      currency: String(currency || "EUR").toUpperCase(),
      planId: String(planId || ""),
      interval: String(interval || ""),
      status: "pending",
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

async function applyAffiliateAttributionToSalon(salon, { partnerKey, coupon, referralUrl } = {}) {
  const partner = String(partnerKey || salon?.partnero?.partnerKey || "").trim();
  const code = String(coupon || salon?.partnero?.coupon || "").trim();
  const landing = String(referralUrl || salon?.partnero?.referralUrl || "").trim().slice(0, 500);
  if (!partner && !code && !landing) return salon;
  salon.partnero = salon.partnero || {};
  if (partner && !salon.partnero.partnerKey) salon.partnero.partnerKey = partner;
  if (code && !salon.partnero.coupon) salon.partnero.coupon = code;
  if (landing && !salon.partnero.referralUrl) salon.partnero.referralUrl = landing;
  if (!salon.partnero.customerKey) {
    salon.partnero.customerKey =
      partnero.customerKeyFromEmail(salon.email) || String(salon._id);
  }
  if (!salon.partnero.signupAt) salon.partnero.signupAt = new Date();
  salon.markModified("partnero");
  return salon;
}

async function flushPendingAffiliateSales(salon) {
  if (!salon?._id) return { flushed: 0 };
  const customerId = String(salon.subscription?.stripeCustomerId || "").trim();
  const email = String(salon.email || "").trim().toLowerCase();
  const query = {
    status: "pending",
    $or: [
      customerId ? { stripeCustomerId: customerId } : null,
      email ? { email } : null,
    ].filter(Boolean),
  };
  if (!query.$or.length) return { flushed: 0 };
  const pending = await PendingAffiliateSale.find(query);
  let flushed = 0;
  for (const row of pending) {
    await applyAffiliateAttributionToSalon(salon, {
      partnerKey: row.partnerKey,
      coupon: row.coupon,
      referralUrl: row.referralUrl,
    });
    const result = await recordAffiliateSale(salon, {
      transactionKey: `in_${row.stripeInvoiceId}`,
      amount: row.amount,
      currency: row.currency,
      planId: row.planId,
      interval: row.interval,
    });
    row.status = result.ok || result.duplicate ? "applied" : "pending";
    row.appliedAt = result.ok || result.duplicate ? new Date() : null;
    row.salonId = salon._id;
    await row.save();
    if (result.ok || result.duplicate) flushed += 1;
  }
  return { flushed };
}

async function recordAffiliateSaleFromCheckoutSession(salon, sessionId) {
  const id = String(sessionId || "").trim();
  if (!id) return { skipped: true };
  const stripe = await getStripeClient();
  const session = await stripe.checkout.sessions.retrieve(id, {
    expand: ["invoice", "subscription"],
  });
  await applyAffiliateAttributionToSalon(salon, {
    partnerKey: partnerKeyFromStripeObject(session) ||
      partnerKeyFromStripeObject(session.subscription),
    coupon: session.metadata?.coupon || "",
    referralUrl: session.metadata?.partneroReferralUrl || "",
  });
  await salon.save();

  let invoice =
    session.invoice && typeof session.invoice === "object"
      ? session.invoice
      : null;
  const subId =
    typeof session.subscription === "string"
      ? session.subscription
      : session.subscription?.id || "";
  if (!invoice && subId) {
    const listed = await stripe.invoices.list({
      subscription: subId,
      limit: 3,
    });
    invoice = listed.data?.[0] || null;
  }
  const amountPaid =
    typeof invoice?.amount_paid === "number" ? invoice.amount_paid / 100 : 0;
  if (invoice?.id && amountPaid > 0) {
    return recordAffiliateSale(salon, {
      transactionKey: `in_${invoice.id}`,
      amount: amountPaid,
      currency: String(invoice.currency || "eur").toUpperCase(),
      planId: session.metadata?.planId || salon.subscription?.planId,
      interval: session.metadata?.interval || "",
    });
  }
  return flushPendingAffiliateSales(salon);
}

async function applySubscriptionToSalon(
  salon,
  subscription,
  planIdHint,
  packIdHint
) {
  const planId =
    String(
      planIdHint ||
        subscription?.metadata?.planId ||
        salon.subscription?.planId ||
        ""
    )
      .toLowerCase()
      .trim() || "basic";
  const packId = String(
    packIdHint ||
      subscription?.metadata?.packId ||
      salon.subscription?.packId ||
      ""
  )
    .toLowerCase()
    .trim();

  salon.subscription = salon.subscription || {};
  salon.subscription.stripeCustomerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer?.id || salon.subscription.stripeCustomerId || "";
  salon.subscription.stripeSubscriptionId = subscription.id || "";
  salon.subscription.cancelAtPeriodEnd = Boolean(subscription.cancel_at_period_end);
  if (packId) {
    salon.subscription.packId = packId;
  }

  const periodEnd = subscription.current_period_end
    ? new Date(subscription.current_period_end * 1000)
    : null;
  salon.subscription.currentPeriodEnd = periodEnd;

  const statusMap = {
    active: "active",
    trialing: "trialing",
    past_due: "past_due",
    unpaid: "unpaid",
    canceled: "canceled",
    incomplete: "past_due",
    incomplete_expired: "canceled",
  };
  let mapped = statusMap[subscription.status] || "active";
  if (subscription.cancel_at_period_end && mapped === "active") {
    mapped = "cancel_at_period_end";
  }
  salon.subscription.status = mapped;

  salon.markModified("subscription");
  const lifecycle = require("./salonAccountLifecycle.service");
  if (
    mapped === "cancel_at_period_end" &&
    periodEnd &&
    periodEnd.getTime() < Date.now()
  ) {
    await lifecycle.applyPaidSubscriptionExpired(salon, { by: "stripe" });
    return Salon.findById(salon._id);
  }
  if (mapped === "canceled" || mapped === "unpaid") {
    await lifecycle.applyPaidSubscriptionExpired(salon, { by: "stripe" });
    return Salon.findById(salon._id);
  }
  if (
    mapped === "active" ||
    mapped === "trialing" ||
    mapped === "cancel_at_period_end" ||
    mapped === "past_due"
  ) {
    await lifecycle.restoreProfileAfterPaidSubscription(salon);
  }
  await salon.save();
  await assignPlanToSalon(salon._id, { planId, status: mapped });
  return Salon.findById(salon._id);
}

async function resolveCheckoutPlanId() {
  const { ensureDefaultPlans } = require("./subscription.service");
  await ensureDefaultPlans();
  const highlighted = await SubscriptionPlan.findOne({
    isActive: true,
    isHighlighted: true,
    tier: { $ne: "free" },
  });
  const premium = await SubscriptionPlan.findOne({
    planId: "premium",
    isActive: true,
  });
  return highlighted || premium || null;
}

/**
 * Public onboarding: Stripe Checkout before salon account exists.
 */
async function resolveStripePromotionCode(stripe, code) {
  const raw = String(code || "").trim();
  if (!raw) return null;
  try {
    const listed = await stripe.promotionCodes.list({
      code: raw,
      active: true,
      limit: 1,
    });
    return listed.data?.[0] || null;
  } catch (err) {
    console.warn("[billing] promotion code lookup:", err.message);
    return null;
  }
}

async function createOnboardingCheckout({ packId, email, inviteToken, partnerKey, coupon, referralUrl }) {
  const pack = getBillingPack(packId);
  if (!pack) throw new Error("Pack d'abonnement invalide.");
  const plan = await resolveCheckoutPlanId();
  if (!plan) throw new Error("Aucun plan Premium actif pour le checkout.");

  const priceId = await ensureStripePriceForPack(plan, pack);
  const stripe = await getStripeClient();
  let emailNorm = String(email || "")
    .trim()
    .toLowerCase();
  const inviteRaw = String(inviteToken || "").trim();
  if (inviteRaw) {
    const demoRequest = require("./demoRequest.service");
    const invite = await demoRequest.assertInviteForCheckout(inviteRaw, emailNorm);
    emailNorm = invite.email;
  }
  const metaInterval = `pack_${pack.packId}`;
  const partnerRaw = await partnero.resolvePartnerKey(partnerKey);
  const couponRaw = String(coupon || "").trim();
  const affParam = String(
    partnero.extractKeyFromReferralLink(referralUrl) || partnerKey || ""
  ).trim();
  const referralRaw = /^https?:\/\//i.test(String(referralUrl || "").trim())
    ? String(referralUrl).trim().slice(0, 500)
    : partnero.canonicalRejoindreReferralUrl(referralUrl || affParam) ||
      String(referralUrl || "").trim().slice(0, 500);
  const customerKey = partnero.customerKeyFromEmail(emailNorm);
  const aff = partnero.stripeAttribution({
    partnerKey: partnerRaw,
    customerKey,
  });
  const extraQuery =
    (inviteRaw ? `&invite=${encodeURIComponent(inviteRaw)}` : "") +
    (affParam ? `&aff=${encodeURIComponent(affParam)}` : "") +
    (couponRaw ? `&coupon=${encodeURIComponent(couponRaw)}` : "");
  const affMeta = {
    type: "onboarding_saas_subscription",
    packId: pack.packId,
    planId: plan.planId,
    interval: metaInterval,
    inviteToken: inviteRaw,
    coupon: couponRaw,
    email: emailNorm,
    partneroAffParam: affParam,
    partneroReferralUrl: referralRaw,
    ...aff.metadata,
  };
  let partneroSignup = { skipped: true, reason: "no_partner_or_email" };
  if ((partnerRaw || partnerKey) && customerKey) {
    try {
      partneroSignup = await partnero.createReferredCustomer({
        partnerKey: partnerRaw || partnerKey,
        customerKey,
        email: emailNorm,
        name: emailNorm.split("@")[0],
        coupon: couponRaw,
        referralUrl: referralRaw,
      });
    } catch (poErr) {
      console.warn("[billing] partnero signup before checkout:", poErr.message);
      partneroSignup = { ok: false, reason: poErr.message };
    }
  } else {
    console.warn(
      "[partnero] checkout without partner cookie/key — signup skipped",
      emailNorm
    );
  }
  const sessionParams = {
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${baseUrl()}/salon/rejoindre?billing=success&session_id={CHECKOUT_SESSION_ID}${extraQuery}`,
    cancel_url: `${baseUrl()}/salon/rejoindre?billing=cancelled${extraQuery}`,
    allow_promotion_codes: true,
    metadata: affMeta,
    subscription_data: {
      metadata: affMeta,
    },
  };
  if (aff.client_reference_id) {
    sessionParams.client_reference_id = aff.client_reference_id;
  }
  if (emailNorm && emailNorm.includes("@")) {
    try {
      const existing = await stripe.customers.list({ email: emailNorm, limit: 1 });
      let stripeCustomerId = existing.data?.[0]?.id || "";
      if (stripeCustomerId) {
        await stripe.customers.update(stripeCustomerId, {
          metadata: {
            ...(existing.data[0].metadata || {}),
            ...aff.metadata,
          },
        });
      } else {
        const created = await stripe.customers.create({
          email: emailNorm,
          metadata: aff.metadata,
        });
        stripeCustomerId = created.id;
      }
      if (stripeCustomerId) {
        sessionParams.customer = stripeCustomerId;
      }
    } catch (custErr) {
      console.warn("[billing] stripe customer before checkout:", custErr.message);
    }
  }
  const promo = await resolveStripePromotionCode(stripe, couponRaw);
  if (promo?.id) {
    sessionParams.discounts = [{ promotion_code: promo.id }];
    delete sessionParams.allow_promotion_codes;
  }
  if (!sessionParams.customer && emailNorm && emailNorm.includes("@")) {
    sessionParams.customer_email = emailNorm;
  }
  let session;
  try {
    session = await stripe.checkout.sessions.create(sessionParams);
  } catch (err) {
    if (!isMissingStripeResourceError(err)) throw err;
    const byPack =
      plan.stripePriceIdsByPack && typeof plan.stripePriceIdsByPack === "object"
        ? { ...plan.stripePriceIdsByPack }
        : {};
    delete byPack[pack.packId];
    plan.stripePriceIdsByPack = byPack;
    plan.markModified("stripePriceIdsByPack");
    await plan.save();
    sessionParams.line_items = [
      { price: await ensureStripePriceForPack(plan, pack), quantity: 1 },
    ];
    session = await stripe.checkout.sessions.create(sessionParams);
  }
  return {
    checkoutUrl: session.url,
    sessionId: session.id,
    packId: pack.packId,
    planId: plan.planId,
    partneroSignup,
  };
}

async function recordPaidAffiliateFromStripeSession(session) {
  const partnerKey = partnerKeyFromStripeObject(session);
  const email = String(
    session.customer_details?.email || session.customer_email || ""
  )
    .trim()
    .toLowerCase();
  const referralUrl = String(session.metadata?.partneroReferralUrl || "").trim();
  const stripe = await getStripeClient();
  let invoiceId =
    typeof session.invoice === "string"
      ? session.invoice
      : session.invoice?.id || "";
  let amount =
    typeof session.amount_total === "number" ? session.amount_total / 100 : 0;
  let currency = String(session.currency || "eur").toUpperCase();
  if (!invoiceId) {
    const subId =
      typeof session.subscription === "string"
        ? session.subscription
        : session.subscription?.id || "";
    if (subId) {
      try {
        const listed = await stripe.invoices.list({
          subscription: subId,
          limit: 3,
        });
        const paidInv = (listed.data || []).find((inv) => inv.amount_paid > 0);
        if (paidInv) {
          invoiceId = paidInv.id;
          amount = paidInv.amount_paid / 100;
          currency = String(paidInv.currency || currency).toUpperCase();
        }
      } catch (_) {}
    }
  } else {
    try {
      const inv = await stripe.invoices.retrieve(invoiceId);
      if (typeof inv.amount_paid === "number" && inv.amount_paid > 0) {
        amount = inv.amount_paid / 100;
      }
      currency = String(inv.currency || currency).toUpperCase();
    } catch (_) {}
  }
  const txnKey = invoiceId ? `in_${invoiceId}` : `cs_${session.id}`;
  if (!partnerKey) {
    console.warn("[partnero] paid checkout without partner key", session.id);
  }
  if (!email || !(amount > 0)) {
    return {
      skipped: true,
      reason: "no_email_or_amount",
      transactionKey: txnKey,
      amount,
      email,
      partnerKey: partnerKey || "",
      currency,
      referralUrl,
    };
  }
  const customerKey = partnero.customerKeyFromEmail(email);
  await partnero.createReferredCustomer({
    partnerKey,
    customerKey,
    email,
    name: email.split("@")[0],
    coupon: String(session.metadata?.coupon || "").trim(),
    referralUrl,
  });
  const sale = await partnero.createSaleTransaction({
    customerKey,
    customerEmail: email,
    partnerKey,
    transactionKey: txnKey,
    amount,
    currency,
    productId: String(session.metadata?.planId || "").toLowerCase(),
    productType: /year|12m/i.test(String(session.metadata?.interval || ""))
      ? "yearly"
      : "monthly",
    referralUrl,
  });
  console.log(
    "[partnero] checkout sale",
    txnKey,
    sale.ok ? "ok" : sale.reason || sale.status,
    partnerKey || "no-partner",
    amount,
    email
  );
  return {
    ...sale,
    transactionKey: txnKey,
    amount,
    email,
    partnerKey: partnerKey || "",
    currency,
    referralUrl,
  };
}

async function verifyOnboardingCheckout(sessionId) {
  const id = String(sessionId || "").trim();
  if (!id) return { ok: false, reason: "missing_session" };
  const stripe = await getStripeClient();
  const session = await stripe.checkout.sessions.retrieve(id, {
    expand: ["subscription", "invoice"],
  });
  const type = String(session.metadata?.type || "");
  const allowed =
    type === "onboarding_saas_subscription" || type === "saas_subscription";
  if (!allowed) return { ok: false, reason: "wrong_type" };
  const paid =
    session.status === "complete" &&
    (session.payment_status === "paid" ||
      session.payment_status === "no_payment_required");
  if (!paid) return { ok: false, reason: "not_paid", status: session.status };
  try {
    const {
      notifySubscriptionPaidFromSession,
    } = require("./salonLifecycleEmail.service");
    notifySubscriptionPaidFromSession(session, { awaitingRegister: true });
  } catch (mailErr) {
    console.warn("[billing] subscription receipt email:", mailErr.message);
  }
  let partneroSale = null;
  try {
    partneroSale = await recordPaidAffiliateFromStripeSession(session);
  } catch (poErr) {
    console.warn("[billing] partnero sale on verify:", poErr.message);
  }
  return {
    ok: true,
    sessionId: session.id,
    packId: String(session.metadata?.packId || "").toLowerCase(),
    planId: String(session.metadata?.planId || "premium").toLowerCase(),
    customerId:
      typeof session.customer === "string"
        ? session.customer
        : session.customer?.id || "",
    subscriptionId:
      typeof session.subscription === "string"
        ? session.subscription
        : session.subscription?.id || "",
    email: String(session.customer_details?.email || session.customer_email || "")
      .trim()
      .toLowerCase(),
    inviteToken: String(session.metadata?.inviteToken || "").trim(),
    partneroPartnerKey: partnerKeyFromStripeObject(session),
    coupon: String(session.metadata?.coupon || "").trim(),
    partneroReferralUrl: String(session.metadata?.partneroReferralUrl || "").trim(),
    partnero: partneroSale,
  };
}

async function attachOnboardingCheckoutToSalon(salon, sessionId) {
  const verified = await verifyOnboardingCheckout(sessionId);
  if (!verified.ok) {
    throw new Error("Paiement d'abonnement non confirmé.");
  }
  const stripe = await getStripeClient();
  salon.subscription = salon.subscription || {};
  await applyAffiliateAttributionToSalon(salon, {
    partnerKey: verified.partneroPartnerKey,
    coupon: verified.coupon,
    referralUrl: verified.partneroReferralUrl,
  });
  if (verified.customerId) {
    salon.subscription.stripeCustomerId = verified.customerId;
  }
  if (verified.subscriptionId) {
    const subscription = await stripe.subscriptions.retrieve(
      verified.subscriptionId
    );
    await applySubscriptionToSalon(
      salon,
      subscription,
      verified.planId,
      verified.packId
    );
  } else {
    salon.subscription.packId = verified.packId;
    salon.subscription.planId = verified.planId;
    salon.subscription.status = "active";
    salon.markModified("subscription");
    await salon.save();
    await assignPlanToSalon(salon._id, {
      planId: verified.planId,
      status: "active",
    });
  }
  // Link Stripe subscription metadata to salon for future webhooks
  if (verified.subscriptionId) {
    try {
      await stripe.subscriptions.update(verified.subscriptionId, {
        metadata: {
          salonId: String(salon._id),
          planId: verified.planId,
          packId: verified.packId,
          type: "saas_subscription",
          partneroPartnerKey: verified.partneroPartnerKey || salon.partnero?.partnerKey || "",
          partner_key: verified.partneroPartnerKey || salon.partnero?.partnerKey || "",
          customer_key:
            partnero.customerKeyFromEmail(salon.email) ||
            String(salon.partnero?.customerKey || ""),
          coupon: verified.coupon || salon.partnero?.coupon || "",
          partneroReferralUrl: verified.partneroReferralUrl || salon.partnero?.referralUrl || "",
        },
      });
    } catch (e) {
      console.warn("[billing] attach metadata:", e.message);
    }
  }
  try {
    await recordAffiliateSaleFromCheckoutSession(salon, sessionId);
    await flushPendingAffiliateSales(salon);
  } catch (affErr) {
    console.warn("[billing] affiliate attach:", affErr.message);
  }
  return verifyOnboardingCheckout(sessionId);
}

async function handleCheckoutSessionCompleted(session) {
  if (session.mode !== "subscription") return { ignored: true };
  const metaType = String(session.metadata?.type || "");
  if (
    metaType &&
    metaType !== "saas_subscription" &&
    metaType !== "onboarding_saas_subscription"
  ) {
    return { ignored: true };
  }

  const salon =
    (await findSalonFromStripeObject(session)) ||
    (session.client_reference_id && isLikelyMongoId(session.client_reference_id)
      ? await Salon.findById(session.client_reference_id)
      : null);
  if (!salon) {
    if (metaType === "onboarding_saas_subscription") {
      try {
        const {
          notifySubscriptionPaidFromSession,
        } = require("./salonLifecycleEmail.service");
        notifySubscriptionPaidFromSession(session, { awaitingRegister: true });
      } catch (_) {}
      try {
        await recordPaidAffiliateFromStripeSession(session);
      } catch (poErr) {
        console.warn("[billing] partnero sale on checkout.completed:", poErr.message);
      }
      return { ok: true, pending: true, reason: "awaiting_salon_register" };
    }
    console.warn("[billing] checkout.session.completed: salon not found");
    return { ok: false, reason: "salon_not_found" };
  }

  const stripe = await getStripeClient();
  const subId =
    typeof session.subscription === "string"
      ? session.subscription
      : session.subscription?.id;
  if (subId) {
    const subscription = await stripe.subscriptions.retrieve(subId);
    await applySubscriptionToSalon(
      salon,
      subscription,
      session.metadata?.planId,
      session.metadata?.packId
    );
  } else {
    if (session.metadata?.packId) {
      salon.subscription = salon.subscription || {};
      salon.subscription.packId = String(session.metadata.packId).toLowerCase();
      salon.markModified("subscription");
      await salon.save();
    }
    await assignPlanToSalon(salon._id, {
      planId: session.metadata?.planId || salon.subscription?.planId,
      status: "active",
    });
  }

  try {
    const {
      notifySubscriptionPaidFromSession,
    } = require("./salonLifecycleEmail.service");
    notifySubscriptionPaidFromSession(session, {
      to: salon.email,
      salonName: salon.name,
      awaitingRegister: false,
    });
  } catch (mailErr) {
    console.warn("[billing] subscription receipt email:", mailErr.message);
  }

  // Affiliate sale is recorded on invoice.paid (idempotent key in_*) — avoid double commission.
  return { ok: true, salonId: String(salon._id) };
}

async function handleInvoicePaid(invoice) {
  // Skip $0 invoices (trials)
  const amountPaid =
    typeof invoice.amount_paid === "number" ? invoice.amount_paid / 100 : 0;
  if (!(amountPaid > 0)) {
    return { ok: true, skipped: true, reason: "zero_amount" };
  }

  const stripe = await getStripeClient();
  let subscription = null;
  const subId =
    typeof invoice.subscription === "string"
      ? invoice.subscription
      : invoice.subscription?.id;
  if (subId) {
    try {
      subscription = await stripe.subscriptions.retrieve(subId);
    } catch (_) {}
  }

  const salon =
    (subscription && (await findSalonFromStripeObject(subscription))) ||
    (await findSalonFromStripeObject(invoice));
  if (!salon) {
    const partnerKey = partnerKeyFromStripeObject(subscription) ||
      partnerKeyFromStripeObject(invoice);
    await rememberPendingAffiliateSale({
      stripeCustomerId:
        typeof invoice.customer === "string"
          ? invoice.customer
          : invoice.customer?.id || "",
      stripeInvoiceId: invoice.id,
      stripeSubscriptionId: subId || "",
      partnerKey,
      coupon: String(
        subscription?.metadata?.coupon || invoice?.metadata?.coupon || ""
      ).trim(),
      referralUrl: String(
        subscription?.metadata?.partneroReferralUrl ||
          invoice?.metadata?.partneroReferralUrl ||
          ""
      ).trim(),
      email: String(
        invoice.customer_email ||
          invoice.customer_details?.email ||
          subscription?.metadata?.email ||
          subscription?.metadata?.customer_key ||
          invoice?.metadata?.email ||
          ""
      )
        .trim()
        .toLowerCase(),
      amount: amountPaid,
      currency: String(invoice.currency || "eur").toUpperCase(),
      planId: String(subscription?.metadata?.planId || "").toLowerCase(),
      interval: String(subscription?.metadata?.interval || ""),
    });
    console.warn(
      "[billing] invoice.paid: salon not found yet, queued affiliate",
      invoice.id,
      partnerKey || "no-partner"
    );
    const email = String(
      invoice.customer_email ||
        invoice.customer_details?.email ||
        subscription?.metadata?.email ||
        subscription?.metadata?.customer_key ||
        invoice?.metadata?.email ||
        invoice?.metadata?.customer_key ||
        ""
    )
      .trim()
      .toLowerCase();
    if (partnerKey && email) {
      try {
        const customerKey = partnero.customerKeyFromEmail(email);
        await partnero.createReferredCustomer({
          partnerKey,
          customerKey,
          email,
          referralUrl: String(
            subscription?.metadata?.partneroReferralUrl || ""
          ).trim(),
        });
        await partnero.createSaleTransaction({
          customerKey,
          customerEmail: email,
          partnerKey,
          transactionKey: `in_${invoice.id}`,
          amount: amountPaid,
          currency: String(invoice.currency || "eur").toUpperCase(),
          productId: String(subscription?.metadata?.planId || "").toLowerCase(),
          productType: /year|12m/i.test(
            String(subscription?.metadata?.interval || "")
          )
            ? "yearly"
            : "monthly",
          referralUrl: String(
            subscription?.metadata?.partneroReferralUrl || ""
          ).trim(),
        });
      } catch (poErr) {
        console.warn("[billing] partnero sale on invoice.paid:", poErr.message);
      }
    }
    return { ok: true, pending: true, reason: "awaiting_salon_register" };
  }

  if (subscription) {
    await applySubscriptionToSalon(
      salon,
      subscription,
      subscription.metadata?.planId
    );
  }

  const fresh = await Salon.findById(salon._id);
  const interval =
    subscription?.metadata?.interval ||
    (invoice.lines?.data?.[0]?.price?.recurring?.interval === "year"
      ? "year"
      : "month");

  return recordAffiliateSale(fresh, {
    transactionKey: `in_${invoice.id}`,
    amount: amountPaid,
    currency: String(invoice.currency || "eur").toUpperCase(),
    planId: subscription?.metadata?.planId || fresh.subscription?.planId,
    interval,
  });
}

async function handleSubscriptionUpdated(subscription) {
  const salon = await findSalonFromStripeObject(subscription);
  if (!salon) return { ok: false, reason: "salon_not_found" };
  await applySubscriptionToSalon(
    salon,
    subscription,
    subscription.metadata?.planId
  );
  return { ok: true };
}

async function handleSubscriptionDeleted(subscription) {
  const salon = await findSalonFromStripeObject(subscription);
  if (!salon) return { ok: false, reason: "salon_not_found" };
  const lifecycle = require("./salonAccountLifecycle.service");
  await lifecycle.applyPaidSubscriptionExpired(salon, { by: "stripe" });
  return { ok: true };
}

async function handleInvoiceRefundedOrChargeRefunded(obj) {
  // Prefer invoice id when present
  const invoiceId =
    (typeof obj.invoice === "string" && obj.invoice) ||
    (obj.object === "invoice" && obj.id) ||
    "";
  const txnKey = invoiceId
    ? `in_${invoiceId}`
    : obj.id
      ? `rf_${obj.id}`
      : "";
  if (!txnKey) return { skipped: true };

  const salon = await findSalonFromStripeObject(obj);
  if (salon && alreadyLoggedSale(salon, txnKey.replace(/^rf_/, "in_"))) {
    const key = txnKey.startsWith("in_") ? txnKey : `in_${invoiceId}`;
    await partnero.deleteSaleTransaction(key);
    await markSale(salon, {
      key,
      amount: 0,
      planId: salon.subscription?.planId || "",
      interval: "",
      syncedAt: new Date(),
      status: "refunded",
      error: "",
    });
  } else if (txnKey) {
    await partnero.deleteSaleTransaction(
      invoiceId ? `in_${invoiceId}` : txnKey
    );
  }
  return { ok: true };
}

async function backfillPaidInvoicesForSalon(salon) {
  if (!salon) return { skipped: true };
  await flushPendingAffiliateSales(salon);
  const partnerKey = String(salon.partnero?.partnerKey || "").trim();
  const customerId = String(salon.subscription?.stripeCustomerId || "").trim();
  if (!partnerKey || !customerId) {
    return { skipped: true, reason: !partnerKey ? "no_partner" : "no_customer" };
  }
  const stripe = await getStripeClient();
  const listed = await stripe.invoices.list({
    customer: customerId,
    status: "paid",
    limit: 5,
  });
  let recorded = 0;
  for (const invoice of listed.data || []) {
    const amountPaid =
      typeof invoice.amount_paid === "number" ? invoice.amount_paid / 100 : 0;
    if (!(amountPaid > 0)) continue;
    const result = await recordAffiliateSale(salon, {
      transactionKey: `in_${invoice.id}`,
      amount: amountPaid,
      currency: String(invoice.currency || "eur").toUpperCase(),
      planId: salon.subscription?.planId || "",
      interval: salon.subscription?.packId
        ? `pack_${salon.subscription.packId}`
        : "month",
    });
    if (result?.ok || result?.duplicate) recorded += 1;
  }
  return { recorded };
}

module.exports = {
  createSubscriptionCheckout,
  createOnboardingCheckout,
  verifyOnboardingCheckout,
  attachOnboardingCheckoutToSalon,
  chooseOrChangePlan,
  ensureStripePrice,
  ensureStripePriceForPack,
  pickPriceId,
  handleCheckoutSessionCompleted,
  handleInvoicePaid,
  handleSubscriptionUpdated,
  handleSubscriptionDeleted,
  handleInvoiceRefundedOrChargeRefunded,
  recordAffiliateSale,
  flushPendingAffiliateSales,
  backfillPaidInvoicesForSalon,
  getStripeClient,
  SUBSCRIPTION_BILLING_PACKS,
};
