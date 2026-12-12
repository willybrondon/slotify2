const Salon = require("../../models/salon.model");
const lifecycle = require("../../services/salonAccountLifecycle.service");

exports.list = async (req, res) => {
  try {
    const rows = await lifecycle.listPendingDeletions();
    return res.status(200).json({ status: true, data: rows });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
};

exports.getOne = async (req, res) => {
  try {
    const salon = await Salon.findById(req.query.salonId || req.params.salonId);
    if (!salon) {
      return res.status(200).json({ status: false, message: "Salon introuvable" });
    }
    const checklist = await lifecycle.buildChecklist(salon);
    return res.status(200).json({
      status: true,
      data: { ...lifecycle.summarize(salon), checklist },
    });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
};

exports.setStatus = async (req, res) => {
  try {
    const salon = await Salon.findById(req.body.salonId || req.query.salonId);
    if (!salon) {
      return res.status(200).json({ status: false, message: "Salon introuvable" });
    }
    const next = String(req.body.status || "").toUpperCase();
    const data = await lifecycle.adminSetStatus(salon, next, {
      by: "admin",
      note: req.body.note || "",
    });
    return res.status(200).json({ status: true, data });
  } catch (error) {
    return res.status(200).json({ status: false, message: error.message });
  }
};
