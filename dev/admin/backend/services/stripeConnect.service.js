const https = require("https");
const stripe = require("stripe");
const Salon = require("../models/salon.model");

/** New Connect platforms (API 2026-11-18.endive+) require Accounts v2. */
const STRIPE_V2_VERSION = "2026-11-18.endive";

function getSecretKey() {
  return (
    global.settingJSON?.stripeSecretKey ||
    process.env.STRIPE_SECRET_KEY ||
    ""
  ).trim();
}

function getPublishableKey() {
  return (
    global.settingJSON?.stripePublishableKey ||
    process.env.STRIPE_PUBLISHABLE_KEY ||
    ""
  ).trim();
}

function getPlatformStripe() {
  const secretKey = getSecretKey();
  if (!secretKey) {
    throw new Error("Stripe platform is not configured.");
  }
  return stripe(secretKey);
}

/** Live mode requires pk_*; sandbox accepts sk_test_* or pk_test_*. */
function accountTokenAuthKey() {
  const publishableKey = getPublishableKey();
  if (publishableKey) return publishableKey;
  const secretKey = getSecretKey();
  if (secretKey.startsWith("sk_test_")) return secretKey;
  throw new Error(
    "La clé publique Stripe est requise pour Connect (plateforme France)."
  );
}

function stripeV2Request(method, path, body, options = {}) {
  const authKey = options.authKey || getSecretKey();
  if (!authKey) {
    return Promise.reject(new Error("Stripe platform is not configured."));
  }
  const payload = body ? JSON.stringify(body) : "";
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: "api.stripe.com",
        path,
        method,
        headers: {
          Authorization: `Bearer ${authKey}`,
          "Stripe-Version": STRIPE_V2_VERSION,
          Accept: "application/json",
          ...(payload
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload),
              }
            : {}),
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          let parsed = {};
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch (err) {
            parsed = { message: raw };
          }
          if (res.statusCode >= 400) {
            const msg =
              parsed?.error?.message ||
              parsed?.message ||
              `Stripe v2 ${method} ${path} failed (${res.statusCode})`;
            const error = new Error(msg);
            error.statusCode = res.statusCode;
            error.code = parsed?.error?.code || parsed?.code;
            error.body = parsed;
            return reject(error);
          }
          resolve(parsed);
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function capabilityActive(status) {
  const s = String(status || "").toLowerCase();
  return s === "active" || s === "enabled";
}

function mapConnectStatus(account) {
  if (!account) {
    return {
      onboardingComplete: false,
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
    };
  }
  if (typeof account.charges_enabled === "boolean") {
    return {
      onboardingComplete: account.details_submitted === true,
      chargesEnabled: account.charges_enabled === true,
      payoutsEnabled: account.payouts_enabled === true,
      detailsSubmitted: account.details_submitted === true,
    };
  }
  const cardStatus =
    account.configuration?.merchant?.capabilities?.card_payments?.status;
  const transferStatus =
    account.configuration?.recipient?.capabilities?.stripe_balance
      ?.stripe_transfers?.status;
  const currentlyDue = Array.isArray(account.requirements?.currently_due)
    ? account.requirements.currently_due
    : [];
  const pastDue = Array.isArray(account.requirements?.past_due)
    ? account.requirements.past_due
    : [];
  const detailsSubmitted = currentlyDue.length === 0 && pastDue.length === 0;
  const chargesEnabled = capabilityActive(cardStatus);
  return {
    chargesEnabled,
    payoutsEnabled: capabilityActive(transferStatus),
    detailsSubmitted: detailsSubmitted || chargesEnabled,
    onboardingComplete: detailsSubmitted || chargesEnabled,
  };
}

function isMissingAccountError(err) {
  const msg = String(err?.message || err?.code || "").toLowerCase();
  return (
    err?.statusCode === 404 ||
    err?.code === "resource_missing" ||
    msg.includes("no such account") ||
    msg.includes("not found")
  );
}

function isAccountTokenRequiredError(err) {
  const code = String(err?.code || "").toLowerCase();
  const msg = String(err?.message || "").toLowerCase();
  return (
    code === "account_token_required" ||
    msg.includes("via account tokens") ||
    msg.includes("account token")
  );
}

function getCurrency() {
  return (global.settingJSON?.currencyName || "eur").toLowerCase();
}

function toStripeAmount(amount) {
  const currency = getCurrency();
  const value = Math.round(parseFloat(amount) * 100);
  if (value < 50) {
    throw new Error("Amount too low for card payment.");
  }
  return { amount: value, currency };
}

function computeApplicationFeeCents(withoutTax, salon) {
  const base = parseFloat(withoutTax) || 0;
  const { resolveSalonCommissionPercent } = require("./salonBookingWallet.service");
  const salonCommissionPercent = salon
    ? resolveSalonCommissionPercent(salon, global.settingJSON || {})
    : parseFloat(global.settingJSON?.salonCommissionCharges) || 0;
  const customerCommissionPercent = parseFloat(global.settingJSON?.customerCommissionCharges) || 0;
  const platformFee = (salonCommissionPercent * base) / 100;
  const customerCommission = (customerCommissionPercent * base) / 100;
  return Math.max(0, Math.round((platformFee + customerCommission) * 100));
}

function salonStripeReady(salon) {
  return (
    salon?.paymentMethods?.acceptStripe === true &&
    !!salon?.stripeConnect?.accountId &&
    salon?.stripeConnect?.chargesEnabled === true
  );
}

function salonPaymentOptions(salon) {
  const globalStripe = !!global.settingJSON?.isStripePay;
  const acceptCash = salon?.paymentMethods?.acceptCash !== false;
  const stripePreference = salon?.paymentMethods?.acceptStripe === true;
  const connectReady = salonStripeReady(salon);
  const acceptStripe = globalStripe && connectReady;
  return {
    acceptCash,
    /** Visible to customers — only when Connect onboarding is complete */
    acceptStripe,
    /** Salon opted in to card payments (may still need Stripe onboarding) */
    stripePreference,
    stripeConnectReady: connectReady,
    stripeOnboardingComplete: !!salon?.stripeConnect?.onboardingComplete,
    stripeChargesEnabled: !!salon?.stripeConnect?.chargesEnabled,
    salonName: salon?.name || "",
  };
}

async function retrieveConnectAccount(accountId) {
  const id = encodeURIComponent(accountId);
  const qs =
    "include[0]=configuration.merchant&include[1]=configuration.recipient&include[2]=requirements&include[3]=identity";
  try {
    return await stripeV2Request("GET", `/v2/core/accounts/${id}?${qs}`);
  } catch (v2Err) {
    const stripeClient = getPlatformStripe();
    try {
      return await stripeClient.accounts.retrieve(accountId);
    } catch (v1Err) {
      throw v2Err;
    }
  }
}

async function syncConnectAccountStatus(salon) {
  if (!salon?.stripeConnect?.accountId) return salon;
  const account = await retrieveConnectAccount(salon.stripeConnect.accountId);
  salon.stripeConnect = {
    ...salon.stripeConnect,
    ...mapConnectStatus(account),
  };
  await salon.save();
  return salon;
}

function resolveStripeCountry(salon) {
  const raw = (salon?.addressDetails?.country || "FR").trim();
  const key = raw.toLowerCase();
  const map = {
    fr: "FR",
    france: "FR",
    cm: "CM",
    cameroon: "CM",
    cameroun: "CM",
    be: "BE",
    belgium: "BE",
    belgique: "BE",
    ch: "CH",
    switzerland: "CH",
    suisse: "CH",
    de: "DE",
    germany: "DE",
    allemagne: "DE",
    gb: "GB",
    uk: "GB",
    "united kingdom": "GB",
    "royaume-uni": "GB",
    us: "US",
    usa: "US",
    "united states": "US",
    "états-unis": "US",
  };
  if (key.length === 2 && /^[a-z]{2}$/i.test(key)) {
    return key.toUpperCase();
  }
  return map[key] || "FR";
}

async function createExpressAccountV2(salon, country) {
  const email = String(salon.email || "").trim();
  if (!email || !email.includes("@")) {
    throw new Error("L'e-mail du salon est requis pour configurer Stripe.");
  }
  const displayName = salon.name || "Salon Skedisy";
  const countryCode = String(country || "FR").toLowerCase();

  // FR platforms (PSD2): merchant identity fields must ride a v2 account token.
  // identity.country is not tokenizable and stays on the create request.
  const token = await stripeV2Request(
    "POST",
    "/v2/core/account_tokens",
    {
      contact_email: email,
      display_name: displayName,
      identity: { entity_type: "company" },
    },
    { authKey: accountTokenAuthKey() }
  );
  if (!token?.id) {
    throw new Error("Stripe n'a pas renvoyé de jeton de compte.");
  }

  return stripeV2Request("POST", "/v2/core/accounts", {
    account_token: token.id,
    identity: { country: countryCode },
    dashboard: "express",
    defaults: {
      responsibilities: {
        fees_collector: "application",
        losses_collector: "application",
      },
    },
    configuration: {
      merchant: {
        capabilities: {
          card_payments: { requested: true },
        },
      },
      recipient: {
        capabilities: {
          stripe_balance: {
            stripe_transfers: { requested: true },
          },
        },
      },
    },
    metadata: {
      salonId: salon._id.toString(),
      salonName: salon.name || "",
    },
  });
}

async function ensureConnectAccount(salon) {
  if (salon.stripeConnect?.accountId) {
    try {
      return await syncConnectAccountStatus(salon);
    } catch (err) {
      if (!isMissingAccountError(err)) throw err;
      salon.stripeConnect.accountId = "";
    }
  }

  const country = resolveStripeCountry(salon);
  let account;
  try {
    account = await createExpressAccountV2(salon, country);
  } catch (v2Err) {
    try {
      const stripeClient = getPlatformStripe();
      account = await stripeClient.accounts.create({
        type: "express",
        country,
        email: salon.email,
        business_type: "individual",
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
        metadata: {
          salonId: salon._id.toString(),
          salonName: salon.name || "",
        },
      });
    } catch (v1Err) {
      throw v2Err;
    }
  }

  salon.stripeConnect = {
    accountId: account.id,
    onboardingComplete: false,
    chargesEnabled: false,
    payoutsEnabled: false,
    detailsSubmitted: false,
  };
  await salon.save();
  return salon;
}

async function createV2AccountOnboardingLink(accountId, { refreshUrl, returnUrl }) {
  const link = await stripeV2Request("POST", "/v2/core/account_links", {
    account: accountId,
    use_case: {
      type: "account_onboarding",
      account_onboarding: {
        configurations: ["merchant"],
        collection_options: { fields: "eventually_due" },
        return_url: returnUrl,
        refresh_url: refreshUrl,
      },
    },
  });
  if (link?.url) return link.url;
  throw new Error("Stripe n'a pas renvoyé de lien d'onboarding.");
}

async function createConnectAccountLink(salon, { refreshUrl, returnUrl }) {
  await ensureConnectAccount(salon);
  try {
    return await createV2AccountOnboardingLink(salon.stripeConnect.accountId, {
      refreshUrl,
      returnUrl,
    });
  } catch (v2Err) {
    if (isAccountTokenRequiredError(v2Err) || isMissingAccountError(v2Err)) {
      salon.stripeConnect.accountId = "";
      await salon.save();
      await ensureConnectAccount(salon);
      return createV2AccountOnboardingLink(salon.stripeConnect.accountId, {
        refreshUrl,
        returnUrl,
      });
    }
    try {
      const stripeClient = getPlatformStripe();
      const link = await stripeClient.accountLinks.create({
        account: salon.stripeConnect.accountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: "account_onboarding",
      });
      return link.url;
    } catch (v1Err) {
      throw v2Err;
    }
  }
}

async function createBookingPaymentIntent({ salon, amount, withoutTax, metadata = {} }) {
  if (!salonStripeReady(salon)) {
    throw new Error("Stripe Connect is not ready for this salon.");
  }

  const stripeClient = getPlatformStripe();
  const { amount: stripeAmount, currency } = toStripeAmount(amount);

  // Full amount to salon — Skedisy commission is debited from salon.wallet after booking
  const paymentIntent = await stripeClient.paymentIntents.create(
    {
      amount: stripeAmount,
      currency,
      automatic_payment_methods: { enabled: true },
      description: salon.name ? `Réservation ${salon.name}` : "Réservation Skedisy",
      metadata: {
        source: "skedisy_booking",
        salonId: salon._id.toString(),
        salonName: salon.name || "",
        withoutTax: String(withoutTax ?? ""),
        ...metadata,
      },
    },
    {
      stripeAccount: salon.stripeConnect.accountId,
    }
  );

  return {
    clientSecret: paymentIntent.client_secret,
    paymentIntentId: paymentIntent.id,
    publishableKey: (global.settingJSON?.stripePublishableKey || "").trim(),
    connectedAccountId: salon.stripeConnect.accountId,
    salonName: salon.name || "",
  };
}

async function createProductPaymentIntent({ salon, amount, subTotal, metadata = {} }) {
  if (!salonStripeReady(salon)) {
    throw new Error("Stripe Connect is not ready for this salon.");
  }

  const stripeClient = getPlatformStripe();
  const { amount: stripeAmount, currency } = toStripeAmount(amount);

  const paymentIntent = await stripeClient.paymentIntents.create(
    {
      amount: stripeAmount,
      currency,
      automatic_payment_methods: { enabled: true },
      description: salon.name ? `Commande ${salon.name}` : "Commande Skedisy",
      metadata: {
        source: "skedisy_product",
        salonId: salon._id.toString(),
        salonName: salon.name || "",
        subTotal: String(subTotal ?? ""),
        ...metadata,
      },
    },
    {
      stripeAccount: salon.stripeConnect.accountId,
    }
  );

  return {
    clientSecret: paymentIntent.client_secret,
    paymentIntentId: paymentIntent.id,
    publishableKey: (global.settingJSON?.stripePublishableKey || "").trim(),
    connectedAccountId: salon.stripeConnect.accountId,
    salonName: salon.name || "",
  };
}

function salonProductPaymentOptions(salon) {
  const globalStripe =
    !!global.settingJSON?.isStripePay &&
    global.settingJSON?.isProductStripePay !== false;
  const acceptCash = salon?.paymentMethods?.acceptCash !== false;
  const stripePreference = salon?.paymentMethods?.acceptStripe === true;
  const connectReady = salonStripeReady(salon);
  const acceptStripe = globalStripe && connectReady;
  return {
    acceptCash,
    acceptStripe,
    stripePreference,
    stripeConnectReady: connectReady,
    stripeOnboardingComplete: !!salon?.stripeConnect?.onboardingComplete,
    stripeChargesEnabled: !!salon?.stripeConnect?.chargesEnabled,
    salonName: salon?.name || "",
  };
}

module.exports = {
  getPlatformStripe,
  getCurrency,
  computeApplicationFeeCents,
  salonStripeReady,
  salonPaymentOptions,
  salonProductPaymentOptions,
  syncConnectAccountStatus,
  ensureConnectAccount,
  createConnectAccountLink,
  createBookingPaymentIntent,
  createProductPaymentIntent,
};
