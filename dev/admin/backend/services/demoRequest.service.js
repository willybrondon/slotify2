const crypto = require("crypto");
const DemoRequest = require("../models/demoRequest.model");
const { SUBSCRIPTION_BILLING_PACKS } = require("../constants/subscriptionBillingPacks");
const emails = require("./salonLifecycleEmail.service");

const OPEN_STATUSES = ["requested", "scheduled", "completed", "invite_sent"];

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

function lowestPack() {
  return SUBSCRIPTION_BILLING_PACKS.reduce((best, pack) =>
    !best || Number(pack.price) < Number(best.price) ? pack : best
  );
}

function publicBaseUrl() {
  return (
    process.env.baseURL ||
    process.env.WEBSITE_URL ||
    "https://skedisy.com"
  ).replace(/\/+$/, "");
}

function inviteUrl(token) {
  return `${publicBaseUrl()}/salon/rejoindre?invite=${encodeURIComponent(token)}`;
}

function newInviteToken() {
  return crypto.randomBytes(24).toString("hex");
}

async function createPublicRequest(email, source) {
  const emailNorm = normalizeEmail(email);
  if (!isValidEmail(emailNorm)) {
    const err = new Error("Indiquez un e-mail valide.");
    err.statusCode = 400;
    throw err;
  }

  let doc = await DemoRequest.findOne({
    email: emailNorm,
    status: { $in: OPEN_STATUSES },
  }).sort({ createdAt: -1 });

  const created = !doc;
  if (!doc) {
    doc = await DemoRequest.create({
      email: emailNorm,
      status: "requested",
      source: String(source || "professionnel").slice(0, 80),
    });
  }

  await emails.notifyDemoRequestSubmitted(doc, { created });
  return { id: doc._id, email: doc.email, status: doc.status, created };
}

async function listRequests() {
  return DemoRequest.find().sort({ createdAt: -1 }).lean();
}

async function updateRequest(id, payload, adminId) {
  const doc = await DemoRequest.findById(id);
  if (!doc) {
    const err = new Error("Demande introuvable.");
    err.statusCode = 404;
    throw err;
  }
  if (doc.status === "converted") {
    const err = new Error("Cette demande est déjà convertie.");
    err.statusCode = 400;
    throw err;
  }

  if (payload.adminNote != null) {
    doc.adminNote = String(payload.adminNote).slice(0, 2000);
  }
  if (payload.demoAt) {
    const when = new Date(payload.demoAt);
    if (!Number.isNaN(when.getTime())) doc.demoAt = when;
  }

  const next = String(payload.status || "").trim();
  if (next) {
    if (next === "scheduled") {
      if (!doc.demoAt) {
        const err = new Error("Indiquez la date du rendez-vous démo.");
        err.statusCode = 400;
        throw err;
      }
      doc.status = "scheduled";
    } else if (next === "completed") {
      doc.status = "completed";
    } else if (next === "cancelled") {
      doc.status = "cancelled";
    } else if (next === "requested") {
      doc.status = "requested";
    } else {
      const err = new Error("Statut non autorisé.");
      err.statusCode = 400;
      throw err;
    }
  }

  if (adminId) doc.updatedBy = adminId;
  await doc.save();
  return doc.toObject();
}

async function sendInvite(id, adminId) {
  const doc = await DemoRequest.findById(id);
  if (!doc) {
    const err = new Error("Demande introuvable.");
    err.statusCode = 404;
    throw err;
  }
  if (!["completed", "invite_sent"].includes(doc.status)) {
    const err = new Error(
      "Marquez la démo comme réalisée avant d’envoyer le lien de paiement."
    );
    err.statusCode = 400;
    throw err;
  }

  const expired =
    !doc.inviteToken ||
    !doc.inviteExpiresAt ||
    new Date(doc.inviteExpiresAt).getTime() < Date.now();
  if (expired) {
    doc.inviteToken = newInviteToken();
    doc.inviteExpiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  }
  doc.status = "invite_sent";
  doc.inviteSentAt = new Date();
  if (adminId) doc.updatedBy = adminId;
  await doc.save();

  const url = inviteUrl(doc.inviteToken);
  const mail = await emails.notifyDemoInvite(doc, url);
  return {
    ...doc.toObject(),
    inviteUrl: url,
    mail,
  };
}

async function getInviteByToken(token) {
  const raw = String(token || "").trim();
  if (!raw) return null;
  const doc = await DemoRequest.findOne({ inviteToken: raw });
  if (!doc) return null;
  if (doc.status === "cancelled") return { invalid: true };
  if (doc.inviteExpiresAt && new Date(doc.inviteExpiresAt).getTime() < Date.now()) {
    return { expired: true };
  }
  return {
    email: doc.email,
    status: doc.status,
    token: raw,
    pack: lowestPack(),
  };
}

async function assertInviteForCheckout(token, email) {
  const invite = await getInviteByToken(token);
  if (!invite || invite.invalid || invite.expired) {
    const err = new Error("Lien d’invitation invalide ou expiré.");
    err.statusCode = 400;
    throw err;
  }
  const emailNorm = normalizeEmail(email);
  if (emailNorm && emailNorm !== invite.email) {
    const err = new Error("Utilisez l’e-mail de la demande de démo.");
    err.statusCode = 400;
    throw err;
  }
  return invite;
}

async function markConverted({ email, token, salonId }) {
  let doc = null;
  if (token) {
    doc = await DemoRequest.findOne({ inviteToken: String(token).trim() });
  }
  if (!doc && email) {
    doc = await DemoRequest.findOne({
      email: normalizeEmail(email),
      status: { $in: ["invite_sent", "completed", "scheduled", "requested"] },
    }).sort({ createdAt: -1 });
  }
  if (!doc) return null;
  doc.status = "converted";
  doc.convertedAt = new Date();
  if (salonId) doc.salonId = salonId;
  await doc.save();
  return doc;
}

module.exports = {
  createPublicRequest,
  listRequests,
  updateRequest,
  sendInvite,
  getInviteByToken,
  assertInviteForCheckout,
  markConverted,
  lowestPack,
  isValidEmail,
  normalizeEmail,
};
