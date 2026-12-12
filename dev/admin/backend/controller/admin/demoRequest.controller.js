const demoRequest = require("../../services/demoRequest.service");

exports.list = async (req, res) => {
  try {
    const data = await demoRequest.listRequests();
    return res.status(200).json({ status: true, data });
  } catch (error) {
    return res.status(500).json({ status: false, message: error.message });
  }
};

exports.update = async (req, res) => {
  try {
    const data = await demoRequest.updateRequest(
      req.params.id,
      req.body || {},
      req.admin && req.admin._id
    );
    return res.status(200).json({ status: true, data, message: "Demande mise à jour" });
  } catch (error) {
    const code = error.statusCode || 200;
    return res.status(code === 404 ? 404 : 200).json({
      status: false,
      message: error.message,
    });
  }
};

exports.sendInvite = async (req, res) => {
  try {
    const data = await demoRequest.sendInvite(
      req.params.id,
      req.admin && req.admin._id
    );
    return res.status(200).json({
      status: true,
      data,
      message: "Lien de paiement envoyé",
    });
  } catch (error) {
    return res.status(200).json({ status: false, message: error.message });
  }
};
