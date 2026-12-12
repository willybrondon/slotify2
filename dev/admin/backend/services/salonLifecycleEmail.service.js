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

function lowestPackCopy() {
  const pack = getBillingPack("1m") || { price: 18.99, label: "1 mois" };
  return `${Number(pack.price).toFixed(2).replace(".", ",")} € / ${pack.label}`;
}

function adminNotifyEmails() {
  const list = [
    process.env.DEMO_NOTIFY_EMAIL,
    process.env.EMAIL,
    "support@skedisy.com",
  ]
    .map((e) => String(e || "").trim().toLowerCase())
    .filter(isValidEmail);
  return [...new Set(list)];
}

async function notifyDemoRequestSubmitted(doc, { created } = {}) {
  const email = String(doc?.email || "").trim().toLowerCase();
  const pack = lowestPackCopy();
  const requesterHtml = layout({
    preheader: "Votre demande de démo Skedisy est bien reçue.",
    title: "Demande de démo reçue",
    introHtml: `<p>Merci. Nous avons bien reçu votre demande de démonstration pour Skedisy.</p>`,
    bodyHtml: `<p style="margin:0 0 12px;font-size:16px;line-height:1.6;">Un membre de l’équipe vous contacte sur <strong>${escapeHtml(
      email
    )}</strong> pour convenir d’un créneau (visio ou téléphone). Aucun paiement n’est demandé à cette étape.</p>
    <p style="margin:0;font-size:16px;line-height:1.6;">L’abonnement salon commence à <strong>${escapeHtml(
      pack
    )}</strong>.</p>`,
  });
  const requester = await sendHtml({
    to: email,
    subject: "Votre demande de démo Skedisy",
    html: requesterHtml,
    key: `demo_request_user:${String(doc?._id)}`,
    kind: "demo_request_user",
  });

  const adminHtml = layout({
    preheader: "Nouvelle demande de démo salon.",
    title: "Nouvelle demande de démo",
    introHtml: `<p>${created ? "Un salon demande une démo." : "Relance / demande déjà ouverte."}</p>`,
    bodyHtml: `<p style="margin:0;font-size:16px;line-height:1.6;">E-mail : <strong>${escapeHtml(
      email
    )}</strong><br>Statut : ${escapeHtml(doc?.status || "requested")}</p>`,
    cta: [
      {
        label: "Ouvrir l’admin démos",
        href: `${getBaseUrl()}/admin/demoRequests`,
      },
    ],
  });
  const admins = adminNotifyEmails();
  const adminResults = [];
  for (const to of admins) {
    adminResults.push(
      await sendHtml({
        to,
        subject: `Demande de démo Skedisy — ${email}`,
        html: adminHtml,
        key: `demo_request_admin:${String(doc?._id)}:${to}`,
        kind: "demo_request_admin",
      })
    );
  }
  return { requester, adminResults };
}

async function notifyDemoInvite(doc, url) {
  const email = String(doc?.email || "").trim().toLowerCase();
  const pack = lowestPackCopy();
  const html = layout({
    preheader: "Lien pour souscrire et créer votre salon Skedisy.",
    title: "Votre lien après la démo",
    introHtml: `<p>Suite à votre démonstration, voici le lien pour souscrire et créer votre salon.</p>`,
    bodyHtml: `<p style="margin:0 0 12px;font-size:16px;line-height:1.6;">Paiement de l’abonnement (à partir de <strong>${escapeHtml(
      pack
    )}</strong>), puis création de votre salon. Pas de questionnaire.</p>
    <p style="margin:0;font-size:14px;line-height:1.6;color:#666;">Ce lien est personnel et lié à ${escapeHtml(
      email
    )}. Il expire sous 30 jours.</p>`,
    cta: [{ label: "Payer et créer mon salon", href: url }],
  });
  return sendHtml({
    to: email,
    subject: "Skedisy — payer et créer votre salon",
    html,
    key: `demo_invite:${String(doc?._id)}:${String(doc?.inviteSentAt || Date.now())}`,
    kind: "demo_invite",
  });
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

function stripeSetupHtml(paymentsUrl) {
  return `<div style="margin:22px 0 8px;padding:18px 18px 8px;background:#faf8f6;border:1px solid #eee;border-radius:10px;">
    <p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#c45c26;font-weight:700;">Activer le paiement carte (Stripe)</p>
    <p style="margin:0 0 12px;font-size:15px;line-height:1.6;">Sans cette étape, vos clientes ne verront <strong>pas</strong> Stripe au paiement d’une prestation. L’argent va <strong>directement sur votre compte bancaire</strong> (pas sur Skedisy).</p>
    <ol style="margin:0 0 12px;padding-left:20px;font-size:15px;line-height:1.65;color:#333;">
      <li>Connectez-vous à l’espace salon, menu <strong>Paiements</strong>.</li>
      <li>Activez <strong>Carte bancaire (Stripe)</strong>, puis cliquez sur <strong>Configurer Stripe</strong>.</li>
      <li>Sur la page Stripe, renseignez <strong>votre salon</strong> (pas Skedisy) :
        <ul style="margin:8px 0 0;padding-left:18px;">
          <li>dénomination sociale (identique au Kbis)</li>
          <li>numéro <strong>SIREN</strong> (9 chiffres)</li>
          <li>adresse et téléphone de l’établissement</li>
          <li>secteur d’activité (beauté / coiffure / soins)</li>
          <li>site web ou page Skedisy du salon</li>
          <li><strong>IBAN</strong> du compte qui recevra les virements (relevé bancaire, pas seulement un RIB scanné flou)</li>
        </ul>
      </li>
      <li>Validez jusqu’à « compte activé ». Stripe peut demander 1 à 2 jours pour les virements.</li>
    </ol>
    <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#555;">En environnement de test, des données fictives suffisent. En production, utilisez les <strong>vraies</strong> informations de votre entreprise.</p>
    <p style="margin:0 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:14px;">
      <a href="${escapeHtml(paymentsUrl)}" style="color:#c45c26;font-weight:600;text-decoration:none;">Ouvrir la configuration des paiements →</a>
    </p>
  </div>`;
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
        ? `<p style="margin:16px 0 0;font-size:15px;line-height:1.6;">Prochaine étape : créez votre fiche salon (environ 2 minutes). Conservez cet e-mail : il vous servira d'identifiant de connexion.</p>
           <p style="margin:12px 0 0;font-size:15px;line-height:1.6;">Ensuite, dans l’espace salon, configurez Stripe pour que vos clientes puissent payer une prestation par carte. L’argent arrive sur <strong>votre</strong> IBAN.</p>`
        : `<p style="margin:16px 0 0;font-size:15px;line-height:1.6;">Connectez-vous à votre espace salon pour gérer vos rendez-vous, votre vitrine et vos paiements clients.</p>${stripeSetupHtml(
            `${getBaseUrl()}/salonpanel/paymentSettings`
          )}`),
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
    preheader:
      "Votre salon est créé. Configurez Stripe pour accepter la carte sur vos prestations.",
    title: "Votre salon est en ligne",
    introHtml: `<p style="margin:0 0 12px;">Bonjour,</p>
      <p style="margin:0;">Le salon <strong>${escapeHtml(
        salon?.name || ""
      )}</strong> a bien été créé sur Skedisy. Vous pouvez dès maintenant vous connecter, partager votre page de réservation et <strong>activer le paiement par carte</strong>.</p>`,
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
       </p>` +
      stripeSetupHtml(paymentsUrl),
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

function formatDateFr(d) {
  if (!d) return "la fin de la période en cours";
  try {
    return new Date(d).toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  } catch (_) {
    return "la fin de la période en cours";
  }
}

async function sendAccountDeletionEmail(salon, billing = {}) {
  const to = salon?.email;
  const paidUntil = billing.paidUntil || salon?.accountLifecycle?.paidUntil;
  const loginUrl = `${getBaseUrl()}/salonpanel/login`;
  const html = layout({
    preheader:
      "Votre demande de suppression a été enregistrée. L'abonnement est résilié à la fin de la période payée.",
    title: "Demande de suppression de compte",
    introHtml: `<p style="margin:0 0 12px;">Bonjour,</p>
      <p style="margin:0;">Nous confirmons la demande de suppression du salon <strong>${escapeHtml(
        salon?.name || ""
      )}</strong>.</p>`,
    bodyHtml:
      infoTable([
        ["Salon", salon?.name],
        ["Date de la demande", formatDateFr(salon?.accountLifecycle?.requestedAt || new Date())],
        ["Profil public", "Masqué — plus de nouvelles réservations"],
        ["Abonnement", "Renouvellement automatique désactivé"],
        ["Fin de l'abonnement payé", formatDateFr(paidUntil)],
      ]) +
      `<p style="margin:16px 0 8px;font-size:15px;line-height:1.6;">Votre abonnement <strong>ne s'arrête pas aujourd'hui</strong> : vous conservez l'accès aux fonctions déjà payées jusqu'au <strong>${escapeHtml(
        formatDateFr(paidUntil)
      )}</strong>. Aucun nouveau prélèvement ne sera effectué ensuite. Cette suppression <strong>n'entraîne pas de remboursement automatique</strong> des mois déjà payés.</p>
       <p style="margin:12px 0 0;font-size:15px;line-height:1.6;">Votre compte Stripe Connect n'est <strong>pas</strong> fermé immédiatement (virements, remboursements ou litiges éventuels). L'espace salon reste accessible en lecture limitée (réservations, factures) jusqu'à la clôture définitive.</p>`,
    cta: [{ label: "Espace salon (accès limité)", href: loginUrl }],
  });
  return sendHtml({
    to,
    subject: "Votre demande de suppression de compte Skedisy",
    html,
    key: `salon_deletion:${String(salon?._id)}`,
    kind: "account_deletion",
  });
}

function notifyAccountDeletionRequested(salon, billing) {
  return sendAccountDeletionEmail(salon, billing).catch((err) => {
    console.warn("[SalonLifecycleEmail] deletion notify:", err.message);
  });
}

async function sendSubscriptionCancelAtPeriodEndEmail(salon, billing) {
  const to = String(salon?.email || "").trim();
  const paidUntil = billing?.paidUntil || salon?.subscription?.currentPeriodEnd;
  const loginUrl = `${getBaseUrl()}/salonpanel/`;
  const html = layout({
    preheader: "Votre abonnement Skedisy reste actif jusqu’à la fin de la période payée.",
    title: "Abonnement : renouvellement désactivé",
    introHtml: `<p>Nous avons bien enregistré l’annulation du renouvellement automatique.</p>`,
    bodyHtml:
      infoTable([
        ["Salon", salon?.name || ""],
        ["Actif jusqu’au", formatDateFr(paidUntil)],
      ]) +
      `<p style="margin:16px 0 8px;font-size:15px;line-height:1.6;">Votre <strong>compte professionnel reste ouvert</strong>. Votre profil reste visible et vous pouvez encore recevoir des réservations et des paiements jusqu’au <strong>${escapeHtml(
        formatDateFr(paidUntil)
      )}</strong>.</p>
      <p style="margin:12px 0 0;font-size:15px;line-height:1.6;">Aucun nouveau prélèvement ne sera effectué ensuite. Cette résiliation <strong>n’entraîne pas de remboursement automatique</strong> et <strong>ne ferme pas</strong> votre compte Stripe Connect.</p>
      <p style="margin:12px 0 0;font-size:15px;line-height:1.6;">À la fin de la période payée, votre profil public sera masqué jusqu’à un nouvel abonnement. Vous pourrez toujours vous connecter (historique, factures, paiements en attente).</p>`,
    cta: [{ label: "Espace salon", href: loginUrl }],
  });
  return sendHtml({
    to,
    subject: "Skedisy — renouvellement d’abonnement désactivé",
    html,
    key: `sub_cancel_period:${String(salon?._id)}:${String(paidUntil || "")}`,
    kind: "subscription_cancel_at_period_end",
  });
}

function notifySubscriptionCancelAtPeriodEnd(salon, billing) {
  return sendSubscriptionCancelAtPeriodEndEmail(salon, billing).catch((err) => {
    console.warn("[SalonLifecycleEmail] cancel-at-period-end:", err.message);
  });
}

async function sendSubscriptionExpiredPausedEmail(salon) {
  const to = String(salon?.email || "").trim();
  const loginUrl = `${getBaseUrl()}/salonpanel/profile?tab=subscription`;
  const html = layout({
    preheader: "Votre profil public est masqué jusqu’à un nouvel abonnement.",
    title: "Abonnement terminé — profil masqué",
    introHtml: `<p>La période déjà payée est terminée. Votre abonnement est résilié.</p>`,
    bodyHtml: `<p style="margin:0 0 12px;font-size:16px;line-height:1.6;">Votre <strong>compte Skedisy reste accessible</strong> : connexion, réservations passées, factures et paiements en attente.</p>
    <p style="margin:0 0 12px;font-size:16px;line-height:1.6;">Votre <strong>profil public est masqué</strong> et les nouvelles réservations sont arrêtées jusqu’à ce que vous repreniez un abonnement. Les fonctions Premium sont désactivées.</p>
    <p style="margin:0;font-size:16px;line-height:1.6;">Votre compte Stripe Connect n’est <strong>pas</strong> fermé.</p>`,
    cta: [{ label: "Reprendre un abonnement", href: loginUrl }],
  });
  return sendHtml({
    to,
    subject: "Skedisy — profil public masqué (abonnement terminé)",
    html,
    key: `sub_expired_pause:${String(salon?._id)}:${new Date().toISOString().slice(0, 10)}`,
    kind: "subscription_expired_profile_paused",
  });
}

function notifySubscriptionExpiredProfilePaused(salon) {
  return sendSubscriptionExpiredPausedEmail(salon).catch((err) => {
    console.warn("[SalonLifecycleEmail] expired pause:", err.message);
  });
}

module.exports = {
  sendSubscriptionPaidEmail,
  sendSalonWelcomeEmail,
  notifySubscriptionPaidFromSession,
  notifySalonCreated,
  notifyAccountDeletionRequested,
  notifyDemoRequestSubmitted,
  notifyDemoInvite,
  notifySubscriptionCancelAtPeriodEnd,
  notifySubscriptionExpiredProfilePaused,
  salonPublicUrl,
};
