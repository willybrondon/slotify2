import React, { useEffect, useState } from "react";
import { apiInstanceFetch } from "../api/axiosApi";

const formatDate = (value) => {
  if (!value) return "la fin de la période déjà payée";
  try {
    return new Date(value).toLocaleDateString("fr-FR", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  } catch (_) {
    return "la fin de la période déjà payée";
  }
};

const SUB_LABELS = {
  active: "Actif",
  trialing: "Essai",
  cancel_at_period_end: "Actif — résiliation en fin de période",
  past_due: "Paiement en retard",
  canceled: "Résilié",
  unpaid: "Impayé",
  none: "Aucun",
};

const ACCOUNT_LABELS = {
  ACTIVE: "Actif",
  SUSPENDED: "Suspendu",
  DELETION_REQUESTED: "Suppression demandée",
  CLOSURE_PENDING: "Fermeture en cours",
  READY_TO_CLOSE: "Prêt à clôturer",
  CLOSED: "Clôturé",
  SUBSCRIPTION_CANCELLED: "Actif",
};

const card = {
  padding: 20,
  border: "1px solid #eadfd3",
  borderRadius: 12,
  background: "#fff",
  marginBottom: 16,
};

const SalonAccountDeletion = () => {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [data, setData] = useState(null);
  const [confirm, setConfirm] = useState("");
  const [openDelete, setOpenDelete] = useState(false);

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const res = await apiInstanceFetch.get("salon/account/deletion");
      if (res?.status) setData(res.data);
      else setError(res?.message || "Impossible de charger le statut du compte");
    } catch (e) {
      setError(e?.message || "Erreur réseau");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const run = async (key, path, body, okMsg) => {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const res = await apiInstanceFetch.post(path, body || {});
      if (res?.status) {
        setData(res.data);
        setNotice(res.message || okMsg);
        if (key === "delete") {
          setOpenDelete(false);
          setConfirm("");
        }
      } else {
        setError(res?.message || "Action refusée");
      }
    } catch (e) {
      setError(e?.message || "Erreur réseau");
    } finally {
      setBusy("");
    }
  };

  if (loading) {
    return <p style={{ color: "#666" }}>Chargement…</p>;
  }

  const accountStatus = data?.accountStatus || "ACTIVE";
  const deleting = [
    "DELETION_REQUESTED",
    "CLOSURE_PENDING",
    "READY_TO_CLOSE",
    "CLOSED",
  ].includes(accountStatus);
  const suspended = accountStatus === "SUSPENDED";
  const subStatus = data?.subscriptionStatus || "none";
  const cancelScheduled =
    data?.cancelAtPeriodEnd || subStatus === "cancel_at_period_end";
  const paidUntil = formatDate(data?.paidUntil || data?.accessUntil);
  const canCancelSub =
    !deleting &&
    ["active", "trialing", "past_due", "cancel_at_period_end"].includes(subStatus);

  return (
    <div style={{ maxWidth: 720 }}>
      {notice ? (
        <p style={{ color: "#0f7b4c", background: "#eef8f2", padding: 12, borderRadius: 8 }}>
          {notice}
        </p>
      ) : null}
      {error && !openDelete ? (
        <p style={{ color: "#b42318" }}>{error}</p>
      ) : null}

      <p style={{ color: "#555", lineHeight: 1.6 }}>
        Compte : <strong>{ACCOUNT_LABELS[accountStatus] || accountStatus}</strong>
        {" · "}
        Abonnement : <strong>{SUB_LABELS[subStatus] || subStatus}</strong>
        {data?.paidUntil ? ` · jusqu’au ${paidUntil}` : ""}
      </p>
      <p style={{ color: "#666", fontSize: 14 }}>
        Profil public :{" "}
        <strong>{data?.publiclyVisible ? "visible" : "masqué"}</strong>
        {" · "}
        Stripe Connect :{" "}
        <strong>{data?.stripeConnectKept !== false ? "conservé" : "à traiter"}</strong>
      </p>

      {data?.profilePausedForBilling ? (
        <div style={{ ...card, background: "#faf8f6" }}>
          <h5 style={{ marginTop: 0 }}>Profil masqué — abonnement terminé</h5>
          <p>
            Votre compte reste ouvert (historique, factures, paiements en
            attente). Reprenez un abonnement dans l’onglet Abonnement pour
            réafficher votre profil.
          </p>
        </div>
      ) : null}

      {cancelScheduled && !data?.profilePausedForBilling ? (
        <div style={{ ...card, background: "#faf8f6" }}>
          <h5 style={{ marginTop: 0 }}>Résiliation programmée</h5>
          <p>
            Le renouvellement est désactivé. L’abonnement et le profil restent
            actifs jusqu’au <strong>{paidUntil}</strong>. Ensuite le profil
            public sera masqué jusqu’à un nouvel abonnement. Le compte n’est
            pas supprimé. Stripe Connect reste connecté.
          </p>
        </div>
      ) : null}

      {deleting ? (
        <div style={{ ...card, background: "#faf8f6" }}>
          <h5 style={{ marginTop: 0 }}>Demande de suppression en cours</h5>
          <p>
            Statut du compte : <strong>{ACCOUNT_LABELS[accountStatus]}</strong>
          </p>
          <p>
            Votre profil public est masqué. L’abonnement prend fin le{" "}
            <strong>{paidUntil}</strong>. Stripe Connect n’est pas fermé
            immédiatement.
          </p>
        </div>
      ) : (
        <>
          <div style={card}>
            <h5 style={{ marginTop: 0 }}>1. Annuler mon abonnement</h5>
            <p style={{ color: "#555" }}>
              Arrête uniquement le renouvellement automatique. Votre compte
              reste actif, votre profil reste visible, et vous continuez à
              recevoir réservations et paiements jusqu’à la fin de la période
              déjà payée. Stripe Connect n’est pas fermé.
            </p>
            <button
              type="button"
              className="btn btn-outline-dark"
              disabled={!!busy || !canCancelSub || cancelScheduled}
              onClick={() =>
                run(
                  "cancel",
                  "salon/subscription/cancel",
                  {},
                  "Renouvellement désactivé"
                )
              }
            >
              {busy === "cancel"
                ? "Envoi…"
                : cancelScheduled
                ? "Résiliation déjà programmée"
                : "Annuler mon abonnement"}
            </button>
          </div>

          <div style={card}>
            <h5 style={{ marginTop: 0 }}>2. Suspendre mon salon</h5>
            <p style={{ color: "#555" }}>
              Arrête temporairement les nouvelles réservations et masque le
              profil, sans fermer le compte ni l’abonnement.
            </p>
            {suspended ? (
              <button
                type="button"
                className="btn btn-dark"
                disabled={!!busy}
                onClick={() =>
                  run("resume", "salon/account/resume", {}, "Salon repris")
                }
              >
                {busy === "resume" ? "Envoi…" : "Reprendre mon salon"}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-outline-dark"
                disabled={!!busy}
                onClick={() =>
                  run(
                    "suspend",
                    "salon/account/suspend",
                    {},
                    "Salon suspendu"
                  )
                }
              >
                {busy === "suspend" ? "Envoi…" : "Suspendre mon salon"}
              </button>
            )}
          </div>

          <div style={card}>
            <h5 style={{ marginTop: 0 }}>3. Supprimer mon compte</h5>
            <p style={{ color: "#555" }}>
              Lance la procédure complète de fermeture : profil masqué,
              arrêt des nouvelles réservations, puis clôture après
              vérifications. Distinct de la simple résiliation d’abonnement.
            </p>
            <button
              type="button"
              className="btn btn-outline-danger"
              onClick={() => setOpenDelete(true)}
            >
              Supprimer mon compte
            </button>
          </div>
        </>
      )}

      {openDelete ? (
        <div
          style={{
            marginTop: 8,
            padding: 22,
            border: "1px solid #c45c26",
            borderRadius: 12,
            background: "#fff",
          }}
        >
          <h5 style={{ marginTop: 0 }}>Suppression de votre compte SKEDISY</h5>
          <p>
            Ceci n’est pas une simple annulation d’abonnement. Cette action
            lancera la fermeture du compte professionnel.
          </p>
          <ul>
            <li>La désactivation de votre profil public.</li>
            <li>L’arrêt des nouvelles réservations.</li>
            <li>La résiliation du renouvellement automatique.</li>
            <li>Le traitement des opérations financières en cours.</li>
            <li>La fermeture définitive après vérification.</li>
          </ul>
          <p>
            Stripe Connect n’est pas fermé immédiatement. Pas de remboursement
            automatique des mois déjà payés.
          </p>
          <p>
            Saisissez <strong>SUPPRIMER</strong> pour confirmer :
          </p>
          <input
            className="form-control"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder="SUPPRIMER"
            style={{ maxWidth: 280, marginBottom: 12 }}
          />
          {error ? <p style={{ color: "#b42318" }}>{error}</p> : null}
          <div className="d-flex gap-2">
            <button
              type="button"
              className="btn btn-danger"
              disabled={
                !!busy || confirm.trim().toUpperCase() !== "SUPPRIMER"
              }
              onClick={() =>
                run(
                  "delete",
                  "salon/account/deletion",
                  { confirm },
                  "Demande de suppression enregistrée"
                )
              }
            >
              {busy === "delete" ? "Envoi…" : "Confirmer la suppression"}
            </button>
            <button
              type="button"
              className="btn btn-outline-secondary"
              disabled={!!busy}
              onClick={() => setOpenDelete(false)}
            >
              Annuler
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default SalonAccountDeletion;
