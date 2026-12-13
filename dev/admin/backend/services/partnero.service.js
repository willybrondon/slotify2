/**
 * Partnero — affiliation Ambassadeurs Skedisy.
 * Phase 1: customers (signup)
 * Phase 2: transactions (sales) via API — sans brancher l'app Stripe Partnero.
 */

const https = require("https");

const DEFAULT_PROGRAM_ID = "NOZ0WL16";

function isConfigured() {
  return Boolean(getProgramId());
}

function getProgramId() {
  return String(process.env.PARTNERO_PROGRAM_ID || DEFAULT_PROGRAM_ID).trim();
}

function hasApiKey() {
  return Boolean(String(process.env.PARTNERO_API_KEY || "").trim());
}

const resolvedPartnerCache = new Map();

function getJson(pathname, apiKey) {
  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: "api.partnero.com",
        path: pathname,
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        timeout: 12000,
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          let data = {};
          try {
            data = raw ? JSON.parse(raw) : {};
          } catch (_) {
            data = { raw };
          }
          resolve({ status: res.statusCode || 0, data });
        });
      }
    );
    req.on("error", (err) => resolve({ status: 0, data: { message: err.message } }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ status: 0, data: { message: "timeout" } });
    });
    req.end();
  });
}

function extractKeyFromReferralLink(link) {
  const raw = String(link || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    return (
      u.searchParams.get("aff") ||
      u.searchParams.get("via") ||
      u.searchParams.get("ref") ||
      ""
    ).trim();
  } catch (_) {
    const m = raw.match(/[?&](?:aff|via|ref)=([^&]+)/i);
    return m ? decodeURIComponent(m[1]) : "";
  }
}

function publicBaseUrl() {
  return String(process.env.baseURL || process.env.BASE_URL || "https://skedisy.com")
    .trim()
    .replace(/\/+$/, "");
}

/** Partnero custom-link stats: always /salon/rejoindre?aff=CODE (never claim). */
function canonicalRejoindreReferralUrl(affOrUrl) {
  const raw = String(affOrUrl || "").trim();
  if (!raw) return "";
  const fromUrl = extractKeyFromReferralLink(raw);
  const aff = fromUrl || (/^https?:\/\//i.test(raw) ? "" : raw);
  if (!aff) return raw.slice(0, 500);
  return `${publicBaseUrl()}/salon/rejoindre?aff=${encodeURIComponent(aff)}`.slice(
    0,
    500
  );
}

/**
 * Custom codes (SKED127) must become the partner unique key for API + Stripe client_reference_id.
 * GET /v1/partners:search?key= works with any referral key of that partner.
 */
async function resolvePartnerKey(rawKey) {
  const key = String(rawKey || "").trim();
  if (!key) return "";
  if (resolvedPartnerCache.has(key)) return resolvedPartnerCache.get(key);
  const apiKey = String(process.env.PARTNERO_API_KEY || "").trim();
  if (!apiKey) return key;
  const res = await getJson(
    `/v1/partners:search?key=${encodeURIComponent(key)}`,
    apiKey
  );
  const payload = res.data?.data != null ? res.data.data : res.data;
  const partner = Array.isArray(payload) ? payload[0] : payload;
  let resolved = key;
  if (partner && typeof partner === "object") {
    resolved = String(
      partner.key ||
        partner.unique_key ||
        partner.partner?.key ||
        extractKeyFromReferralLink(partner.referral_link) ||
        key
    ).trim();
  } else if (res.status && res.status >= 400) {
    console.warn(
      "[partnero] partner search failed",
      res.status,
      res.data?.message || res.data
    );
  }
  resolvedPartnerCache.set(key, resolved);
  if (resolved && resolved !== key) resolvedPartnerCache.set(resolved, resolved);
  return resolved;
}

/** Stable Partnero + Stripe identity: payer email (same on Checkout and salon signup). */
function customerKeyFromEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

/**
 * Fields Partnero Stripe reads on Checkout / Customer / Subscription.
 * client_reference_id must be the affiliate partner key (not a salon id).
 */
function stripeAttribution({ partnerKey, customerKey }) {
  const partner = String(partnerKey || "").trim().slice(0, 200);
  const customer = String(customerKey || "").trim().slice(0, 500);
  const metadata = {};
  if (partner) {
    metadata.partner_key = partner;
    metadata.partneroPartnerKey = partner;
  }
  if (customer) {
    metadata.customer_key = customer;
    metadata.partneroCustomerKey = customer;
  }
  return {
    client_reference_id: partner || undefined,
    metadata,
  };
}

function postJson(pathname, body, apiKey) {
  const payload = JSON.stringify(body);
  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: "api.partnero.com",
        path: pathname,
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
        timeout: 12000,
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          let data = {};
          try {
            data = raw ? JSON.parse(raw) : {};
          } catch (_) {
            data = { raw };
          }
          resolve({ status: res.statusCode || 0, data });
        });
      }
    );
    req.on("error", (err) => resolve({ status: 0, data: { message: err.message } }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ status: 0, data: { message: "timeout" } });
    });
    req.write(payload);
    req.end();
  });
}

function deleteJson(pathname, apiKey) {
  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: "api.partnero.com",
        path: pathname,
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        timeout: 12000,
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          let data = {};
          try {
            data = raw ? JSON.parse(raw) : {};
          } catch (_) {
            data = { raw };
          }
          resolve({ status: res.statusCode || 0, data });
        });
      }
    );
    req.on("error", (err) => resolve({ status: 0, data: { message: err.message } }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ status: 0, data: { message: "timeout" } });
    });
    req.end();
  });
}

/**
 * Create / link referred customer after salon self-register.
 */
function withReferralUrl(body, referralUrl) {
  const url = String(referralUrl || "").trim();
  if (!url) return body;
  const landing = /^https?:\/\//i.test(url)
    ? url.slice(0, 500)
    : canonicalRejoindreReferralUrl(url);
  if (!landing) return body;
  body.options = { ...(body.options || {}), referral_url: landing };
  return body;
}

/** PartneroJS first-party cookies (no cookie-parser required). */
function readRequestCookies(req) {
  const header = String(req?.headers?.cookie || "");
  const get = (name) => {
    const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const m = header.match(new RegExp(`(?:^|; )${escaped}=([^;]*)`));
    if (!m) return "";
    try {
      return decodeURIComponent(m[1].trim());
    } catch (_) {
      return m[1].trim();
    }
  };
  return {
    partnerKey: get("partnero_partner"),
    referralUrl: get("referral_url"),
  };
}

function isDuplicateCustomerResponse(status, data) {
  if (status !== 400 && status !== 409 && status !== 422) return false;
  return /duplicate|already exists|taken/i.test(JSON.stringify(data || {}));
}

async function createReferredCustomer({
  partnerKey,
  customerKey,
  email,
  name,
  coupon,
  referralUrl,
}) {
  const apiKey = String(process.env.PARTNERO_API_KEY || "").trim();
  const key = String(customerKey || "").trim();
  if (!apiKey || !key) {
    const reason = !apiKey ? "no_api_key" : "no_customer_key";
    if (reason === "no_api_key") {
      console.warn(
        "[partnero] signup skipped: PARTNERO_API_KEY missing in backend .env"
      );
    }
    return { ok: false, skipped: true, reason };
  }

  const partner = await resolvePartnerKey(partnerKey);
  const body = {
    key,
    email: String(email || "").trim().toLowerCase() || undefined,
    name: String(name || "").trim().slice(0, 100) || undefined,
  };
  if (partner) {
    body.partner = { key: partner };
  }
  const couponCode = String(coupon || "").trim();
  if (couponCode) {
    body.metadata = { coupon: couponCode };
  }
  withReferralUrl(body, referralUrl || partnerKey || partner);

  const res = await postJson("/v1/customers", body, apiKey);
  if (isDuplicateCustomerResponse(res.status, res.data)) {
    console.log("[partnero] customer already exists", key, partner);
    return { ok: true, duplicate: true, data: res.data, partnerKey: partner };
  }
  if (!res.status || res.status >= 400) {
    console.warn(
      "[partnero] customers create failed",
      res.status,
      res.data?.message || res.data
    );
    return { ok: false, status: res.status, data: res.data, partnerKey: partner };
  }
  console.log("[partnero] customer created", key, partner || "no-partner");
  return { ok: true, data: res.data, partnerKey: partner };
}

/**
 * Record a paid sale for commission (subscription invoice / checkout).
 * Idempotent if `key` (e.g. Stripe invoice id) already exists.
 */
async function createSaleTransaction({
  customerKey,
  customerEmail,
  partnerKey,
  transactionKey,
  amount,
  currency,
  productId,
  productType,
  referralUrl,
}) {
  const apiKey = String(process.env.PARTNERO_API_KEY || "").trim();
  const cKey = String(customerKey || "").trim();
  const txnKey = String(transactionKey || "").trim();
  const amt = Number(amount);
  if (!apiKey) {
    return { ok: false, skipped: true, reason: "no_api_key" };
  }
  if (!cKey && !customerEmail) {
    return { ok: false, skipped: true, reason: "no_customer" };
  }
  if (!txnKey || !(amt > 0)) {
    return { ok: false, skipped: true, reason: "invalid_txn" };
  }

  const partner = await resolvePartnerKey(partnerKey);
  const body = {
    key: txnKey,
    amount: amt,
    amount_units: String(currency || "EUR").toUpperCase(),
    action: "sale",
    customer: {},
  };
  if (cKey) body.customer.key = cKey;
  if (customerEmail) body.customer.email = String(customerEmail).toLowerCase();
  if (productId) body.product_id = String(productId);
  if (productType) body.product_type = String(productType);

  if (partner) {
    body.partner = { key: partner };
    body.customer.partner = { key: partner };
    body.options = { create_customer: true };
    if (!body.customer.name && body.customer.email) {
      body.customer.name = body.customer.email.split("@")[0];
    }
  }
  withReferralUrl(body, referralUrl || partnerKey || partner);

  const res = await postJson("/v1/transactions", body, apiKey);
  // Duplicate key = already recorded → treat as success (idempotent)
  if (res.status === 400 && /duplicate/i.test(String(res.data?.message || ""))) {
    return { ok: true, duplicate: true, data: res.data };
  }
  if (!res.status || res.status >= 400) {
    console.warn(
      "[partnero] transaction create failed",
      res.status,
      res.data?.message || res.data
    );
    return { ok: false, status: res.status, data: res.data, partnerKey: partner };
  }
  return { ok: true, data: res.data, partnerKey: partner };
}

/**
 * Reverse a sale (refund) by transaction key when supported.
 */
async function deleteSaleTransaction(transactionKey) {
  const apiKey = String(process.env.PARTNERO_API_KEY || "").trim();
  const key = encodeURIComponent(String(transactionKey || "").trim());
  if (!apiKey || !key) {
    return { ok: false, skipped: true };
  }
  const res = await deleteJson(`/v1/transactions/${key}`, apiKey);
  if (!res.status || res.status >= 400) {
    console.warn(
      "[partnero] transaction delete failed",
      res.status,
      res.data?.message || res.data
    );
    return { ok: false, status: res.status, data: res.data };
  }
  return { ok: true, data: res.data };
}

/**
 * Partnero Universal: visits (cookie) + form signups.
 * Program public_id: NOZ0WL16 (Integration → PartneroJS).
 */
function trackingSnippetHtml() {
  const programId = getProgramId();
  return `
<!-- PartneroJS -->
<script>
    (function(p,t,n,e,r,o){ p['__partnerObject']=r;function f(){
    var c={ a:arguments,q:[]};var r=this.push(c);return "number"!=typeof r?r:f.bind(c.q);}
    f.q=f.q||[];p[r]=p[r]||f.bind(f.q);p[r].q=p[r].q||f.q;o=t.createElement(n);
    var _=t.getElementsByTagName(n)[0];o.async=1;o.src=e+'?v'+(~~(new Date().getTime()/1e6));
    _.parentNode.insertBefore(o,_);})(window, document, 'script', 'https://app.partnero.com/js/universal.js', 'po');
    po('settings', 'assets_host', 'https://assets.partnero.com');
    po('program', ${JSON.stringify(programId)}, 'load');
</script>
<!-- End PartneroJS -->
<script>
po('integration', 'universal', null);
</script>
<script>window.SKEDISY_PARTNERO={enabled:true,programId:${JSON.stringify(programId)}};</script>
`;
}

function injectTrackingSnippet(html) {
  if (!getProgramId() || typeof html !== "string") return html;
  if (
    html.includes("__partnerObject") ||
    html.includes("app.partnero.com/js/universal.js")
  ) {
    return html;
  }
  const snippet = trackingSnippetHtml();
  if (html.includes("</head>")) {
    return html.replace("</head>", `${snippet}</head>`);
  }
  return snippet + html;
}

module.exports = {
  isConfigured,
  getProgramId,
  hasApiKey,
  customerKeyFromEmail,
  stripeAttribution,
  resolvePartnerKey,
  extractKeyFromReferralLink,
  canonicalRejoindreReferralUrl,
  readRequestCookies,
  createReferredCustomer,
  createSaleTransaction,
  deleteSaleTransaction,
  injectTrackingSnippet,
};
