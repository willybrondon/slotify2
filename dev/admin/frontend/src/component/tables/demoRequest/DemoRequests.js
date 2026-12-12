import React, { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import Title from "../../extras/Title";
import {
  getDemoRequests,
  sendDemoInvite,
  updateDemoRequest,
} from "../../../redux/slice/demoRequestSlice";
import { SKEDISY_ADMIN_UI as ui } from "../../../constants/skedisyUiCopy";

const STATUS_LABELS = {
  requested: "Nouvelle",
  scheduled: "RDV programmé",
  completed: "Démo réalisée",
  invite_sent: "Lien envoyé",
  converted: "Salon créé",
  cancelled: "Fermée",
};

function formatDate(value) {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString("fr-FR", {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch (_) {
    return String(value);
  }
}

function toLocalInput(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

const DemoRequests = () => {
  const dispatch = useDispatch();
  const { items, isLoading } = useSelector((s) => s.demoRequest);
  const [notes, setNotes] = useState({});
  const [dates, setDates] = useState({});

  useEffect(() => {
    dispatch(getDemoRequests());
  }, [dispatch]);

  useEffect(() => {
    const nextNotes = {};
    const nextDates = {};
    (items || []).forEach((row) => {
      nextNotes[row._id] = row.adminNote || "";
      nextDates[row._id] = toLocalInput(row.demoAt);
    });
    setNotes(nextNotes);
    setDates(nextDates);
  }, [items]);

  const saveSchedule = (row) => {
    dispatch(
      updateDemoRequest({
        id: row._id,
        status: "scheduled",
        demoAt: dates[row._id],
        adminNote: notes[row._id] || "",
      })
    );
  };

  return (
    <div>
      <Title name={ui.nav.demoRequests} />
      <p className="mb-3 text-muted">
        Programmez le rendez-vous démo manuellement, marquez-le comme réalisé,
        puis envoyez le lien de paiement (e-mail prérempli, puis création du salon).
      </p>
      {isLoading && <p>{ui.loading}</p>}
      <div className="table-responsive">
        <table className="table">
          <thead>
            <tr>
              <th>E-mail</th>
              <th>Statut</th>
              <th>Demandé le</th>
              <th>RDV démo</th>
              <th>Note</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(items || []).map((row) => {
              const canInvite =
                row.status === "completed" || row.status === "invite_sent";
              const locked = row.status === "converted" || row.status === "cancelled";
              return (
                <tr key={row._id}>
                  <td>{row.email}</td>
                  <td>
                    <span className="badge bg-secondary">
                      {STATUS_LABELS[row.status] || row.status}
                    </span>
                  </td>
                  <td>{formatDate(row.createdAt)}</td>
                  <td>
                    <input
                      type="datetime-local"
                      className="form-control form-control-sm"
                      disabled={locked}
                      value={dates[row._id] || ""}
                      onChange={(e) =>
                        setDates((prev) => ({
                          ...prev,
                          [row._id]: e.target.value,
                        }))
                      }
                    />
                  </td>
                  <td>
                    <input
                      className="form-control form-control-sm"
                      disabled={locked}
                      value={notes[row._id] || ""}
                      onChange={(e) =>
                        setNotes((prev) => ({
                          ...prev,
                          [row._id]: e.target.value,
                        }))
                      }
                    />
                  </td>
                  <td style={{ minWidth: 280 }}>
                    {!locked && (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-dark me-1 mb-1"
                          onClick={() => saveSchedule(row)}
                        >
                          Programmer RDV
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-dark me-1 mb-1"
                          onClick={() =>
                            dispatch(
                              updateDemoRequest({
                                id: row._id,
                                status: "completed",
                                adminNote: notes[row._id] || "",
                                demoAt: dates[row._id],
                              })
                            )
                          }
                        >
                          Démo réalisée
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-dark me-1 mb-1"
                          disabled={!canInvite}
                          onClick={() => dispatch(sendDemoInvite(row._id))}
                        >
                          {row.status === "invite_sent"
                            ? "Renvoyer le lien"
                            : "Envoyer lien paiement"}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-secondary mb-1"
                          onClick={() =>
                            dispatch(
                              updateDemoRequest({
                                id: row._id,
                                status: "cancelled",
                              })
                            )
                          }
                        >
                          Fermer
                        </button>
                      </>
                    )}
                    {row.status === "converted" && row.salonId ? (
                      <span className="small">Salon lié</span>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {!isLoading && !(items || []).length ? (
              <tr>
                <td colSpan={6}>Aucune demande de démo.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default DemoRequests;
