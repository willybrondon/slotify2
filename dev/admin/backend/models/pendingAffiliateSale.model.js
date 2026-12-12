const mongoose = require("mongoose");

const pendingAffiliateSaleSchema = new mongoose.Schema(
  {
    stripeCustomerId: { type: String, default: "", index: true },
    stripeInvoiceId: { type: String, default: "", index: true },
    stripeSessionId: { type: String, default: "" },
    stripeSubscriptionId: { type: String, default: "" },
    partnerKey: { type: String, default: "", index: true },
    coupon: { type: String, default: "" },
    referralUrl: { type: String, default: "" },
    email: { type: String, default: "" },
    amount: { type: Number, default: 0 },
    currency: { type: String, default: "EUR" },
    planId: { type: String, default: "" },
    interval: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "applied", "skipped"],
      default: "pending",
      index: true,
    },
    appliedAt: { type: Date, default: null },
    salonId: { type: mongoose.Schema.Types.ObjectId, ref: "Salon", default: null },
  },
  { timestamps: true, versionKey: false }
);

pendingAffiliateSaleSchema.index({ stripeInvoiceId: 1, status: 1 });

module.exports = mongoose.model("PendingAffiliateSale", pendingAffiliateSaleSchema);
