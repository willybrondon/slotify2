/**
 * Account lifecycle (ACTIVE / SUSPENDED / CLOSED + deletion pipeline)
 * is independent from SaaS subscription.status
 * (active / cancel_at_period_end / canceled / past_due).
 */
const Booking = require("../models/booking.model");
const Salon = require("../models/salon.model");

const ACCOUNT_STATUSES = {
  ACTIVE: "ACTIVE",
  DELETION_REQUESTED: "DELETION_REQUESTED",
  SUSPENDED: "SUSPENDED",
  SUBSCRIPTION_CANCELLED: "SUBSCRIPTION_CANCELLED",
  CLOSURE_PENDING: "CLOSURE_PENDING",
  READY_TO_CLOSE: "READY_TO_CLOSE",
  CLOSED: "CLOSED",
};

const DELETION_PIPELINE = [
  ACCOUNT_STATUSES.DELETION_REQUESTED,
  ACCOUNT_STATUSES.CLOSURE_PENDING,
  ACCOUNT_STATUSES.READY_TO_CLOSE,
  ACCOUNT_STATUSES.CLOSED,
];

const HIDDEN_FROM_PUBLIC = [
  ACCOUNT_STATUSES.DELETION_REQUESTED,
  ACCOUNT_STATUSES.SUSPENDED,
  ACCOUNT_STATUSES.CLOSURE_PENDING,
  ACCOUNT_STATUSES.READY_TO_CLOSE,
  ACCOUNT_STATUSES.CLOSED,
];

const PAID_SUB_STATUSES = [
  "active",
  "trialing",
  "cancel_at_period_end",
  "past_due",
];

function accountStatus(salon) {
  return String(salon?.accountLifecycle?.status || ACCOUNT_STATUSES.ACTIVE);
}

function isAccountClosed(salon) {
  return (
    salon?.isDelete === true || accountStatus(salon) === ACCOUNT_STATUSES.CLOSED
  );
}

function hasPaidEntitlement(salon) {
  const status = String(salon?.subscription?.status || "none");
  if (!PAID_SUB_STATUSES.includes(status)) return false;
  if (status === "cancel_at_period_end") {
    const end = salon?.subscription?.currentPeriodEnd;
    if (end && new Date(end).getTime() < Date.now()) return false;
  }
  return true;
}

function hadPaidSubscription(salon) {
  return Boolean(String(salon?.subscription?.stripeSubscriptionId || "").trim());
}

function isPubliclyVisible(salon) {
  if (!salon || salon.isDelete || salon.isActive === false) return false;
  if (HIDDEN_FROM_PUBLIC.includes(accountStatus(salon))) return false;
  if (hasPaidEntitlement(salon)) return true;
  if (!hadPaidSubscription(salon)) return true;
  return false;
}

function acceptsNewBookings(salon) {
  return isPubliclyVisible(salon);
}

function canMutateBusiness(salon) {
  if (!salon || salon.isDelete || isAccountClosed(salon)) return false;
  return !DELETION_PIPELINE.includes(accountStatus(salon));
}

function publicSalonMatch() {
  return {
    isDelete: { $ne: true },
    isActive: true,
    "accountLifecycle.status": { $nin: HIDDEN_FROM_PUBLIC },
    $or: [
      { "subscription.status": { $in: PAID_SUB_STATUSES } },
      {
        $or: [
          { "subscription.stripeSubscriptionId": { $in: [null, ""] } },
          { "subscription.stripeSubscriptionId": { $exists: false } },
        ],
      },
    ],
  };
}

function pushHistory(salon, status, by, detail) {
  salon.accountLifecycle = salon.accountLifecycle || {};
  if (!Array.isArray(salon.accountLifecycle.history)) {
    salon.accountLifecycle.history = [];
  }
  salon.accountLifecycle.history.push({
    status,
    at: new Date(),
    by: by || "system",
    detail: detail || "",
  });
  if (salon.accountLifecycle.history.length > 40) {
    salon.accountLifecycle.history = salon.accountLifecycle.history.slice(-40);
  }
}

function disableSalonAvailability(salon) {
  if (!Array.isArray(salon.salonTime)) return;
  salon.salonTime = salon.salonTime.map((slot) => ({
    ...(slot.toObject ? slot.toObject() : slot),
    isActive: false,
  }));
}

async function cancelSaasSubscriptionAtPeriodEnd(salon) {
  salon.accountLifecycle = salon.accountLifecycle || {};
  const subId = String(salon.subscription?.stripeSubscriptionId || "").trim();
  salon.subscription = salon.subscription || {};
  if (!subId) {
    salon.subscription.status = "canceled";
    salon.subscription.cancelAtPeriodEnd = false;
    salon.accountLifecycle.cancelMode = "none";
    salon.accountLifecycle.subscriptionCancelledAt = new Date();
    return {
      mode: "none",
      paidUntil: salon.subscription.currentPeriodEnd || null,
      message: "Aucun abonnement Stripe à résilier.",
    };
  }

  const { getStripeClient } = require("./subscriptionBilling.service");
  const stripe = await getStripeClient();
  const updated = await stripe.subscriptions.update(subId, {
    cancel_at_period_end: true,
  });
  const paidUntil = updated.current_period_end
    ? new Date(updated.current_period_end * 1000)
    : salon.subscription.currentPeriodEnd || null;
  salon.subscription.cancelAtPeriodEnd = true;
  salon.subscription.currentPeriodEnd = paidUntil;
  salon.subscription.status =
    updated.status === "canceled" ? "canceled" : "cancel_at_period_end";
  salon.accountLifecycle.cancelMode = "cancel_at_period_end";
  salon.accountLifecycle.paidUntil = paidUntil;
  salon.accountLifecycle.accessUntil = paidUntil;
  salon.accountLifecycle.subscriptionCancelledAt = new Date();
  return {
    mode: "cancel_at_period_end",
    paidUntil,
    message:
      "Le renouvellement automatique est désactivé. L'abonnement reste actif jusqu'à la fin de la période déjà payée. Aucun nouveau prélèvement ne sera effectué ensuite. SKEDISY ne rembourse pas automatiquement les mois déjà payés.",
  };
}

async function cancelSubscriptionOnly(salon, { by = "salon" } = {}) {
  if (isAccountClosed(salon)) {
    throw new Error("Ce compte est déjà clôturé.");
  }
  const billing = await cancelSaasSubscriptionAtPeriodEnd(salon);
  pushHistory(
    salon,
    ACCOUNT_STATUSES.ACTIVE,
    by,
    "Résiliation d'abonnement uniquement — compte inchangé"
  );
  salon.markModified("accountLifecycle");
  salon.markModified("subscription");
  await salon.save();
  if (!hasPaidEntitlement(salon)) {
    await applyPaidSubscriptionExpired(salon, { by });
    return summarize(salon, { billing, action: "cancel_subscription" });
  }
  try {
    const { notifySubscriptionCancelAtPeriodEnd } = require("./salonLifecycleEmail.service");
    notifySubscriptionCancelAtPeriodEnd(salon, billing);
  } catch (err) {
    console.warn("[accountLifecycle] cancel-sub email:", err.message);
  }
  return summarize(salon, { billing, action: "cancel_subscription" });
}

async function suspendSalon(salon, { by = "salon" } = {}) {
  if (isAccountClosed(salon)) {
    throw new Error("Ce compte est déjà clôturé.");
  }
  if (DELETION_PIPELINE.includes(accountStatus(salon))) {
    throw new Error("Compte en cours de suppression : suspension impossible.");
  }
  salon.accountLifecycle = salon.accountLifecycle || {};
  salon.accountLifecycle.status = ACCOUNT_STATUSES.SUSPENDED;
  salon.accountLifecycle.suspendedAt = new Date();
  salon.accountLifecycle.suspendReason = "manual";
  salon.accountLifecycle.stripeConnectKept = true;
  pushHistory(
    salon,
    ACCOUNT_STATUSES.SUSPENDED,
    by,
    "Suspension manuelle — nouvelles réservations arrêtées, compte ouvert"
  );
  salon.markModified("accountLifecycle");
  await salon.save();
  return summarize(salon, { action: "suspend" });
}

async function resumeSalon(salon, { by = "salon" } = {}) {
  if (isAccountClosed(salon)) {
    throw new Error("Ce compte est déjà clôturé.");
  }
  if (DELETION_PIPELINE.includes(accountStatus(salon))) {
    throw new Error("Compte en cours de suppression.");
  }
  salon.accountLifecycle = salon.accountLifecycle || {};
  salon.accountLifecycle.status = ACCOUNT_STATUSES.ACTIVE;
  salon.accountLifecycle.suspendReason = "none";
  pushHistory(salon, ACCOUNT_STATUSES.ACTIVE, by, "Reprise du salon");
  salon.markModified("accountLifecycle");
  await salon.save();
  return summarize(salon, { action: "resume" });
}

async function applyPaidSubscriptionExpired(salon, { by = "stripe" } = {}) {
  if (!salon || isAccountClosed(salon)) return salon;
  salon.subscription = salon.subscription || {};
  salon.subscription.status = "canceled";
  salon.subscription.cancelAtPeriodEnd = false;
  salon.accountLifecycle = salon.accountLifecycle || {};
  salon.accountLifecycle.stripeConnectKept = true;
  salon.accountLifecycle.profilePausedForBilling = true;
  if (accountStatus(salon) === ACCOUNT_STATUSES.ACTIVE) {
    pushHistory(
      salon,
      ACCOUNT_STATUSES.ACTIVE,
      by,
      "Abonnement expiré — profil public masqué jusqu'à un nouvel abonnement. Compte et Stripe Connect conservés."
    );
  }
  salon.markModified("subscription");
  salon.markModified("accountLifecycle");
  await salon.save();
  try {
    const { notifySubscriptionExpiredProfilePaused } = require("./salonLifecycleEmail.service");
    notifySubscriptionExpiredProfilePaused(salon);
  } catch (err) {
    console.warn("[accountLifecycle] expiry email:", err.message);
  }
  return salon;
}

async function restoreProfileAfterPaidSubscription(salon) {
  if (!salon || isAccountClosed(salon)) return salon;
  if (!hasPaidEntitlement(salon)) return salon;
  salon.accountLifecycle = salon.accountLifecycle || {};
  if (salon.accountLifecycle.profilePausedForBilling) {
    salon.accountLifecycle.profilePausedForBilling = false;
    salon.markModified("accountLifecycle");
  }
  if (
    accountStatus(salon) === ACCOUNT_STATUSES.SUSPENDED &&
    salon.accountLifecycle.suspendReason === "subscription_expired"
  ) {
    salon.accountLifecycle.status = ACCOUNT_STATUSES.ACTIVE;
    salon.accountLifecycle.suspendReason = "none";
    salon.markModified("accountLifecycle");
  }
  return salon;
}

async function expireEndedCancelAtPeriodEnd() {
  const now = new Date();
  const salons = await Salon.find({
    isDelete: { $ne: true },
    "subscription.status": "cancel_at_period_end",
    "subscription.currentPeriodEnd": { $lte: now },
  });
  let expired = 0;
  for (const salon of salons) {
    try {
      await applyPaidSubscriptionExpired(salon, { by: "cron" });
      expired += 1;
    } catch (err) {
      console.warn("[accountLifecycle] expire salon failed", salon._id, err.message);
    }
  }
  return { scanned: salons.length, expired };
}

async function requestAccountDeletion(salon, { by = "salon" } = {}) {
  if (isAccountClosed(salon)) {
    throw new Error("Ce compte est déjà clôturé.");
  }
  const current = accountStatus(salon);
  if (DELETION_PIPELINE.includes(current) && current !== ACCOUNT_STATUSES.ACTIVE) {
    return summarize(salon, { alreadyRequested: true });
  }

  const now = new Date();
  salon.accountLifecycle = salon.accountLifecycle || {};
  salon.accountLifecycle.status = ACCOUNT_STATUSES.DELETION_REQUESTED;
  salon.accountLifecycle.requestedAt = now;
  salon.accountLifecycle.stripeConnectKept = true;
  pushHistory(salon, ACCOUNT_STATUSES.DELETION_REQUESTED, by, "Demande de suppression");

  disableSalonAvailability(salon);

  const billing = await cancelSaasSubscriptionAtPeriodEnd(salon);
  pushHistory(
    salon,
    ACCOUNT_STATUSES.SUBSCRIPTION_CANCELLED,
    "system",
    billing.message
  );

  salon.accountLifecycle.status = ACCOUNT_STATUSES.SUSPENDED;
  salon.accountLifecycle.suspendedAt = now;
  pushHistory(
    salon,
    ACCOUNT_STATUSES.SUSPENDED,
    "system",
    "Profil public masqué, nouvelles réservations bloquées"
  );

  salon.accountLifecycle.status = ACCOUNT_STATUSES.CLOSURE_PENDING;
  salon.accountLifecycle.closurePendingAt = now;
  pushHistory(
    salon,
    ACCOUNT_STATUSES.CLOSURE_PENDING,
    "system",
    "Vérifications réservations / paiements / Stripe Connect"
  );

  salon.markModified("accountLifecycle");
  salon.markModified("subscription");
  salon.markModified("salonTime");
  await salon.save();

  try {
    const { notifyAccountDeletionRequested } = require("./salonLifecycleEmail.service");
    notifyAccountDeletionRequested(salon, billing);
  } catch (err) {
    console.warn("[accountLifecycle] deletion email:", err.message);
  }

  return summarize(salon, { billing });
}

async function buildChecklist(salon) {
  const upcoming = await Booking.countDocuments({
    salonId: salon._id,
    isDelete: { $ne: true },
    status: { $nin: ["cancel", "completed"] },
    date: { $gte: new Date().toISOString().slice(0, 10) },
  });
  return {
    upcomingBookings: upcoming,
    subscriptionStatus: salon.subscription?.status || "none",
    cancelAtPeriodEnd: Boolean(salon.subscription?.cancelAtPeriodEnd),
    paidUntil: salon.accountLifecycle?.paidUntil || salon.subscription?.currentPeriodEnd,
    stripeConnectAccountId: salon.stripeConnect?.accountId || "",
    stripeConnectKept: salon.accountLifecycle?.stripeConnectKept !== false,
    wallet: salon.wallet || 0,
  };
}

function summarize(salon, extra = {}) {
  const life = salon.accountLifecycle || {};
  const paidUntil = life.paidUntil || salon.subscription?.currentPeriodEnd || null;
  return {
    accountStatus: accountStatus(salon),
    requestedAt: life.requestedAt || null,
    suspendedAt: life.suspendedAt || null,
    paidUntil,
    accessUntil: life.accessUntil || paidUntil,
    cancelMode: life.cancelMode || "none",
    subscriptionStatus: salon.subscription?.status || "none",
    cancelAtPeriodEnd: Boolean(salon.subscription?.cancelAtPeriodEnd),
    stripeConnectKept: life.stripeConnectKept !== false,
    publiclyVisible: isPubliclyVisible(salon),
    acceptsNewBookings: acceptsNewBookings(salon),
    canMutateBusiness: canMutateBusiness(salon),
    hasPaidEntitlement: hasPaidEntitlement(salon),
    profilePausedForBilling: Boolean(life.profilePausedForBilling) ||
      (hadPaidSubscription(salon) && !hasPaidEntitlement(salon)),
    suspendReason: life.suspendReason || "none",
    endsAtPeriodEnd: life.cancelMode === "cancel_at_period_end",
    noAutomaticRefund: true,
    ...extra,
  };
}

async function adminSetStatus(salon, nextStatus, { by = "admin", note = "" } = {}) {
  const allowed = Object.values(ACCOUNT_STATUSES);
  if (!allowed.includes(nextStatus)) {
    throw new Error("Statut de compte invalide.");
  }
  if (nextStatus === ACCOUNT_STATUSES.CLOSED) {
    return closeAccount(salon, { by, note });
  }
  salon.accountLifecycle = salon.accountLifecycle || {};
  salon.accountLifecycle.status = nextStatus;
  if (note) salon.accountLifecycle.note = String(note).slice(0, 500);
  const now = new Date();
  if (nextStatus === ACCOUNT_STATUSES.READY_TO_CLOSE) {
    salon.accountLifecycle.readyToCloseAt = now;
  }
  if (nextStatus === ACCOUNT_STATUSES.CLOSURE_PENDING) {
    salon.accountLifecycle.closurePendingAt = now;
  }
  pushHistory(salon, nextStatus, by, note);
  salon.markModified("accountLifecycle");
  await salon.save();
  return summarize(salon);
}

async function closeAccount(salon, { by = "admin", note = "" } = {}) {
  const now = new Date();
  salon.accountLifecycle = salon.accountLifecycle || {};
  salon.accountLifecycle.status = ACCOUNT_STATUSES.CLOSED;
  salon.accountLifecycle.closedAt = now;
  if (note) salon.accountLifecycle.note = String(note).slice(0, 500);
  pushHistory(salon, ACCOUNT_STATUSES.CLOSED, by, note || "Fermeture définitive");
  salon.isActive = false;
  salon.isDelete = true;
  salon.password = `closed-${salon._id}-${Date.now()}`;
  salon.email = `closed-${salon._id}@deleted.skedisy.invalid`;
  salon.mobile = "";
  salon.markModified("accountLifecycle");
  await salon.save();
  return summarize(salon);
}

async function listPendingDeletions() {
  return Salon.find({
    isDelete: { $ne: true },
    "accountLifecycle.status": {
      $in: DELETION_PIPELINE.filter((s) => s !== ACCOUNT_STATUSES.CLOSED),
    },
  })
    .select("name email accountLifecycle subscription stripeConnect wallet isActive")
    .sort({ "accountLifecycle.requestedAt": -1 })
    .lean();
}

module.exports = {
  ACCOUNT_STATUSES,
  accountStatus,
  isAccountClosed,
  isPubliclyVisible,
  acceptsNewBookings,
  canMutateBusiness,
  publicSalonMatch,
  hasPaidEntitlement,
  requestAccountDeletion,
  cancelSubscriptionOnly,
  suspendSalon,
  resumeSalon,
  applyPaidSubscriptionExpired,
  restoreProfileAfterPaidSubscription,
  expireEndedCancelAtPeriodEnd,
  summarize,
  buildChecklist,
  adminSetStatus,
  closeAccount,
  listPendingDeletions,
  cancelSaasSubscriptionAtPeriodEnd,
};
