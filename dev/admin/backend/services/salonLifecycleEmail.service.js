/**
 * Professional salon emails: subscription paid + account created (SendGrid).
 */
const sgMail = require("@sendgrid/mail");
const EmailDispatch = require("../models/emailDispatch.model");
const { getBillingPack } = require("../constants/subscriptionBillingPacks");
const { uniqueShortId } = require("../lib/seoShortId");

function getBaseUrl() {
  return (
    process.env.baseURL ||
    process.env.WEBSITE_URL ||
    "https://skedisy.com"
  ).replace(/\/+$/, "");
}

function emailFrom() {
  const email = (process.env.EMAIL || "noreply@skedisy.com").trim();
  return { email, name: "Skedisy" };
}

function isValidEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function generateSlug(name) {
  if (!name) return "salon";
  return (
    String(name)
      .toLowerCase()
      .trim()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\w\s-]/g, "")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-+|-+$/g, "") || "salon"
  );
}

function salonPublicUrl(salon) {
  const slug = generateSlug(salon?.name);
  const shortId = uniqueShortId(salon?._id, [String(salon?._id || "")]);
  return `${getBaseUrl()}/salon/${slug}-${shortId}`;
}

async function claimOnce(key, kind, to) {
  try {
    await EmailDispatch.create({ key, kind, to: to || "" });
    return true;
  } catch (err) {
    if (err && (err.code === 11000 || String(err.message || "").includes("duplicate"))) {
      return false;
    }
    throw err;
  }
}

function packLabel(packId) {
  const pack = getBillingPack(packId);
  if (!pack) return packId ? String(packId) : "Abonnement Skedisy";
  return `Pack ${pack.label} — ${Number(pack.price).toFixed(2).replace(".", ",")} €`;
}

function formatAmount(cents, currency) {
  const value = typeof cents === "number" ? cents / 100 : 0;
  const cur = String(currency || "eur").toUpperCase();
  if (cur === "EUR") {
    return `${value.toFixed(2).replace(".", ",")} €`;
  }
  return `${value.toFixed(2)} ${cur}`;
}

function layout({ preheader, title, introHtml, bodyHtml, cta }) {
  const ctaHtml = (cta || [])
    .map(
      (btn) =>
        `<a href="${escapeHtml(btn.href)}" style="display:inline-block;margin:0 8px 10px 0;padding:12px 22px;background:${
          btn.secondary ? "#111111" : "#c45c26"
        };color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">${escapeHtml(
          btn.label
        )}</a>`
    )
    .join("");

  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:#f3f1ee;font-family:Georgia,'Times New Roman',serif;color:#1a1a1a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f1ee;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background:#111111;padding:22px 28px;">
              <p style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:13px;letter-spacing:0.16em;text-transform:uppercase;color:#c45c26;">Skedisy</p>
              <p style="margin:6px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#cfcfcf;">La plateforme des salons afro &amp; métissés</p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 28px 8px;">
              <h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;font-weight:700;">${escapeHtml(title)}</h1>
              <div style="font-size:16px;line-height:1.6;color:#333333;">${introHtml}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 28px 8px;">${bodyHtml}</td>
          </tr>
          ${
            ctaHtml
              ? `<tr><td style="padding:16px 28px 8px;font-family:Arial,Helvetica,sans-serif;">${ctaHtml}</td></tr>`
              : ""
          }
          <tr>
            <td style="padding:24px 28px 32px;font-size:14px;line-height:1.6;color:#555;">
              <p style="margin:0 0 8px;">Besoin d'aide ? Écrivez-nous à <a href="mailto:support@skedisy.com" style="color:#c45c26;text-decoration:none;">support@skedisy.com</a></p>
              <p style="margin:0;">Cordialement,<br><strong>L'équipe Skedisy</strong></p>
            </td>
          </tr>
          <tr>
            <td style="background:#faf8f6;padding:18px 28px;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.5;color:#888888;">
              Skedisy SAS — 47 rue Vivienne, 75002 Paris<br>
              Cet e-mail a été envoyé suite à une action sur skedisy.com.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

async function sendHtml({ to, subject, html, key, kind }) {
  if (!process.env.SENDGRID_API_KEY) {
    console.warn("[SalonLifecycleEmail] SENDGRID_API_KEY missing; skip", kind);
    return { skipped: true, reason: "no_sendgrid" };
  }
  if (!isValidEmail(to)) {
    console.warn("[SalonLifecycleEmail] invalid recipient", to, kind);
    return { skipped: true, reason: "bad_email" };
  }
  const claimed = await claimOnce(key, kind, to);
  if (!claimed) {
    return { skipped: true, reason: "already_sent" };
  }
  try {
    sgMail.setApiKey(process.env.SENDGRID_API_KEY);
    await sgMail.send({
      to: to.trim().toLowerCase(),
      from: emailFrom(),
      subject,
      html,
    });
    console.log(`[SalonLifecycleEmail] ${kind} → ${to}`);
    return { ok: true };
  } catch (err) {
    console.error("[SalonLifecycleEmail] send failed", kind, err.message);
    try {
      await EmailDispatch.deleteOne({ key });
    } catch (_) {}
    return { ok: false, error: err.message };
  }
}

function infoTable(rows) {
  const cells = rows
    .filter((r) => r && r[1])
    .map(
      ([label, value]) =>
        `<tr>
          <td style="padding:10px 0;border-bottom:1px solid #eee;color:#777;font-family:Arial,Helvetica,sans-serif;font-size:13px;width:40%;">${escapeHtml(
            label
          )}</td>
          <td style="padding:10px 0;border-bottom:1px solid #eee;font-family:Arial,Helvetica,sans-serif;font-size:14px;"><strong>${escapeHtml(
            value
          )}</strong></td>
        </tr>`
    )
    .join("");
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:12px 0 8px;">${cells}</table>`;
}

async function sendSubscriptionPaidEmail({
  to,
  sessionId,
  packId,
  planId,
  amountTotal,
  currency,
  salonName,
  awaitingRegister,
}) {
  const pack = packLabel(packId);
  const amount = formatAmount(amountTotal, currency);
  const loginUrl = `${getBaseUrl()}/salonpanel/login`;
  const continueUrl = `${getBaseUrl()}/salon/rejoindre`;
  const html = layout({
    preheader: "Votre abonnement Skedisy a bien été enregistré.",
    title: "Votre abonnement est confirmé",
    introHtml: `<p style="margin:0 0 12px;">Bonjour${
      salonName ? ` <strong>${escapeHtml(salonName)}</strong>` : ""
    },</p>
      <p style="margin:0;">Nous confirmons la réception de votre paiement. Votre abonnement Skedisy est désormais actif.</p>`,
    bodyHtml:
      infoTable([
        ["Offre", pack],
        ["Plan", planId || "Premium"],
        ["Montant réglé", amount],
        ["E-mail", to],
      ]) +
      (awaitingRegister
        ? `<p style="margin:16px 0 0;font-size:15px;line-height:1.6;">Prochaine étape : créez votre fiche salon (environ 2 minutes). Conservez cet e-mail : il vous servira d'identifiant de connexion.</p>`
        : `<p style="margin:16px 0 0;font-size:15px;line-height:1.6;">Connectez-vous à votre espace salon pour gérer vos rendez-vous, votre vitrine et vos paiements clients.</p>`),
    cta: awaitingRegister
      ? [
          { label: "Créer mon salon", href: continueUrl },
          { label: "Espace salon", href: loginUrl, secondary: true },
        ]
      : [{ label: "Accéder à mon espace salon", href: loginUrl }],
  });

  return sendHtml({
    to,
    subject: "Votre abonnement Skedisy est confirmé",
    html,
    key: `sub_receipt:${String(sessionId || to)}`,
    kind: "subscription_paid",
  });
}

async function sendSalonWelcomeEmail(salon) {
  const to = salon?.email;
  const loginUrl = `${getBaseUrl()}/salonpanel/login`;
  const publicUrl = salonPublicUrl(salon);
  const paymentsUrl = `${getBaseUrl()}/salonpanel/paymentSettings`;
  const html = layout({
    preheader: "Votre salon est créé. Voici vos liens pour vous connecter et partager votre vitrine.",
    title: "Votre salon est en ligne",
    introHtml: `<p style="margin:0 0 12px;">Bonjour,</p>
      <p style="margin:0;">Le salon <strong>${escapeHtml(
        salon?.name || ""
      )}</strong> a bien été créé sur Skedisy. Vous pouvez dès maintenant vous connecter et partager votre page de réservation.</p>`,
    bodyHtml:
      infoTable([
        ["Salon", salon?.name],
        ["Identifiant (e-mail)", to],
        ["Connexion", loginUrl],
        ["Page publique", publicUrl],
      ]) +
      `<p style="margin:18px 0 8px;font-size:15px;line-height:1.6;">Partagez ce lien sur Instagram, TikTok, WhatsApp ou votre Google Business : vos clientes réservent directement.</p>
       <p style="margin:0;padding:12px 14px;background:#faf8f6;border-radius:8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;word-break:break-all;">
         <a href="${escapeHtml(publicUrl)}" style="color:#c45c26;text-decoration:none;">${escapeHtml(publicUrl)}</a>
       </p>
       <p style="margin:18px 0 0;font-size:15px;line-height:1.6;">Pour encaisser les cartes bancaires de vos clientes, configurez Stripe dans <strong>Paiements</strong> (espace salon).</p>`,
    cta: [
      { label: "Me connecter", href: loginUrl },
      { label: "Voir ma page salon", href: publicUrl, secondary: true },
      { label: "Configurer les paiements", href: paymentsUrl, secondary: true },
    ],
  });

  return sendHtml({
    to,
    subject: `Votre salon ${salon?.name || ""} est créé — Skedisy`,
    html,
    key: `salon_welcome:${String(salon?._id || to)}`,
    kind: "salon_welcome",
  });
}

function notifySubscriptionPaidFromSession(session, extras = {}) {
  const to = String(
    extras.to ||
      session?.customer_details?.email ||
      session?.customer_email ||
      extras.salonEmail ||
      ""
  )
    .trim()
    .toLowerCase();
  const meta = session?.metadata || {};
  return sendSubscriptionPaidEmail({
    to,
    sessionId: session?.id,
    packId: extras.packId || meta.packId,
    planId: extras.planId || meta.planId,
    amountTotal: session?.amount_total,
    currency: session?.currency,
    salonName: extras.salonName,
    awaitingRegister:
      extras.awaitingRegister === true ||
      String(meta.type || "") === "onboarding_saas_subscription",
  }).catch((err) => {
    console.warn("[SalonLifecycleEmail] subscription notify:", err.message);
  });
}

function notifySalonCreated(salon) {
  return sendSalonWelcomeEmail(salon).catch((err) => {
    console.warn("[SalonLifecycleEmail] welcome notify:", err.message);
  });
}

module.exports = {
  sendSubscriptionPaidEmail,
  sendSalonWelcomeEmail,
  notifySubscriptionPaidFromSession,
  notifySalonCreated,
  salonPublicUrl,
};
