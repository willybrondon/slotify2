const Salon = require("../../models/salon.model");
const lifecycle = require("../../services/salonAccountLifecycle.service");

exports.getStatus = async (req, res) => {
  try {
    const salon = await Salon.findById(req.salon._id);
    if (!salon) {
      return res.status(200).json({ status: false, message: "Salon introuvable" });
    }
    const checklist = await lifecycle.buildChecklist(salon);
    return res.status(200).json({
      status: true,
      data: {
        ...lifecycle.summarize(salon),
        checklist,
        warning: {
          title: "Suppression de votre compte SKEDISY",
          body: [
            "La désactivation de votre profil public.",
            "L'arrêt des nouvelles réservations.",
            "La résiliation du renouvellement automatique de votre abonnement.",
            "Le traitement de vos réservations et opérations financières en cours.",
            "La fermeture définitive de votre espace professionnel après vérification.",
          ],
          subscriptionNote:
            "Votre abonnement prend fin à la fin de la période déjà payée (pas immédiatement). Aucun nouveau prélèvement ensuite. La suppression ne donne pas droit à un remboursement automatique des mois déjà payés.",
          stripeNote:
            "Votre demande ne signifie pas que votre compte Stripe Connect sera immédiatement fermé.",
          legalNote:
            "Vos factures et certaines données pourront être conservées lorsque la loi l'exige.",
          confirmKeyword: "SUPPRIMER",
        },
      },
    });
  } catch (error) {
    console.error("[accountDeletion.getStatus]", error);
    return res.status(500).json({ status: false, message: error.message });
  }
};

exports.requestDeletion = async (req, res) => {
  try {
    const confirm = String(req.body?.confirm || "")
      .trim()
      .toUpperCase();
    if (confirm !== "SUPPRIMER") {
      return res.status(200).json({
        status: false,
        message: 'Pour confirmer, saisissez le mot SUPPRIMER.',
      });
    }
    const salon = await Salon.findById(req.salon._id);
    if (!salon) {
      return res.status(200).json({ status: false, message: "Salon introuvable" });
    }
    const data = await lifecycle.requestAccountDeletion(salon, { by: "salon" });
    return res.status(200).json({
      status: true,
      message:
        "Demande enregistrée. Votre profil n'est plus visible. L'abonnement est résilié à la fin de la période payée.",
      data,
    });
  } catch (error) {
    console.error("[accountDeletion.request]", error);
    return res.status(200).json({
      status: false,
      message: error.message || "Impossible d'enregistrer la demande",
    });
  }
};

exports.cancelSubscription = async (req, res) => {
  try {
    const salon = await Salon.findById(req.salon._id);
    if (!salon) {
      return res.status(200).json({ status: false, message: "Salon introuvable" });
    }
    const data = await lifecycle.cancelSubscriptionOnly(salon, { by: "salon" });
    return res.status(200).json({
      status: true,
      message:
        "Renouvellement désactivé. Votre compte et votre profil restent actifs jusqu’à la fin de la période payée.",
      data,
    });
  } catch (error) {
    return res.status(200).json({
      status: false,
      message: error.message || "Impossible d’annuler l’abonnement",
    });
  }
};

exports.suspendSalon = async (req, res) => {
  try {
    const salon = await Salon.findById(req.salon._id);
    if (!salon) {
      return res.status(200).json({ status: false, message: "Salon introuvable" });
    }
    const data = await lifecycle.suspendSalon(salon, { by: "salon" });
    return res.status(200).json({
      status: true,
      message:
        "Salon suspendu : plus de nouvelles réservations. Votre compte reste ouvert.",
      data,
    });
  } catch (error) {
    return res.status(200).json({
      status: false,
      message: error.message || "Impossible de suspendre le salon",
    });
  }
};

exports.resumeSalon = async (req, res) => {
  try {
    const salon = await Salon.findById(req.salon._id);
    if (!salon) {
      return res.status(200).json({ status: false, message: "Salon introuvable" });
    }
    const data = await lifecycle.resumeSalon(salon, { by: "salon" });
    return res.status(200).json({
      status: true,
      message: data.publiclyVisible
        ? "Salon réactivé : profil public visible."
        : "Salon repris. Le profil public reste masqué tant qu’un abonnement n’est pas actif.",
      data,
    });
  } catch (error) {
    return res.status(200).json({
      status: false,
      message: error.message || "Impossible de reprendre le salon",
    });
  }
};
