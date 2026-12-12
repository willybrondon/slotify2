const mongoose = require("mongoose");

const emailDispatchSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, index: true },
    kind: { type: String, default: "" },
    to: { type: String, default: "" },
    sentAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

module.exports = mongoose.model("EmailDispatch", emailDispatchSchema);
