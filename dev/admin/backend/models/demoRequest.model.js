const mongoose = require("mongoose");

const STATUSES = [
  "requested",
  "scheduled",
  "completed",
  "invite_sent",
  "converted",
  "cancelled",
];

const demoRequestSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: STATUSES,
      default: "requested",
      index: true,
    },
    adminNote: { type: String, default: "" },
    demoAt: { type: Date, default: null },
    inviteToken: { type: String, default: "", index: true },
    inviteExpiresAt: { type: Date, default: null },
    inviteSentAt: { type: Date, default: null },
    convertedAt: { type: Date, default: null },
    salonId: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", default: null },
    source: { type: String, default: "professionnel" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Admin", default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

demoRequestSchema.index({ email: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model("DemoRequest", demoRequestSchema);
module.exports.DEMO_REQUEST_STATUSES = STATUSES;
