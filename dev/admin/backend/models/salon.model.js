const mongoose = require("mongoose");

const salonSchema = new mongoose.Schema(
  {
    name: { type: String, default: "", required: true },
    email: { type: String, default: "", required: true },
    addressDetails: {
      addressLine1: { type: String, default: "", required: true },
      landMark: { type: String },
      city: { type: String, default: "" },
      state: { type: String, default: "" },
      country: { type: String, default: "" },
    },
    uniqueId: { type: Number, unique: true },
    locationCoordinates: {
      latitude: { type: String, default: "" },
      longitude: { type: String, default: "" },
    },
    salonTime: [
      {
        day: { type: String, default: "" },
        openTime: { type: String, default: "" },
        closedTime: { type: String, default: "" },
        isActive: { type: Boolean, default: true },
        breakStartTime: { type: String, default: "" },
        breakEndTime: { type: String, default: "" },
        time: { type: Number, default: 15 },
        isBreak: { type: Boolean, default: true },
      },
    ],
    mobile: { type: String, default: "" },
    about: { type: String, default: "" },
    /** Public Instagram profile URL (https://instagram.com/…) */
    instagramUrl: { type: String, default: "" },
    /** Public Facebook page/profile URL */
    facebookUrl: { type: String, default: "" },
    /** Public TikTok profile URL */
    tiktokUrl: { type: String, default: "" },
    /** Allow clients to Message the salon from the public profile */
    messagingEnabled: { type: Boolean, default: true },

    /**
     * Software subscription (Skedisy SaaS).
     * Plans catalog: SubscriptionPlan (admin). Features gated via subscription.service.
     */
    subscription: {
      planId: { type: String, default: "free" },
      /** Blow Up pack: 1m | 3m | 12m */
      packId: { type: String, default: "" },
      status: {
        type: String,
        enum: [
          "none",
          "trialing",
          "active",
          "cancel_at_period_end",
          "past_due",
          "canceled",
          "unpaid",
          "refunded",
        ],
        default: "none",
      },
      stripeCustomerId: { type: String, default: "" },
      stripeSubscriptionId: { type: String, default: "" },
      currentPeriodEnd: { type: Date, default: null },
      cancelAtPeriodEnd: { type: Boolean, default: false },
      /**
       * StyleSeat-style opt-in/out on top of plan matrix.
       * { marketplace_discovery: false } disables a Premium feature.
       */
      featureOverrides: {
        type: mongoose.Schema.Types.Mixed,
        default: {},
      },
    },

    platformFee: { type: Number, default: 0 },
    /** Override global minSalonWalletBalance; null = use platform default */
    minWalletBalance: { type: Number, default: null },
    earning: { type: Number, default: 0 },
    wallet: { type: Number, default: 0 }, // Salon wallet balance for prepayment

    review: { type: Number, default: 0 },
    reviewCount: { type: Number, default: 0 },

    password: {
      type: String,
      required: true,
    },
    isActive: { type: Boolean, default: true },
    isDelete: { type: Boolean, default: false },
    /**
     * Account closure lifecycle — separate from SaaS subscription.status.
     * ACTIVE → DELETION_REQUESTED → SUSPENDED → CLOSURE_PENDING → READY_TO_CLOSE → CLOSED
     */
    accountLifecycle: {
      status: {
        type: String,
        enum: [
          "ACTIVE",
          "DELETION_REQUESTED",
          "SUSPENDED",
          "SUBSCRIPTION_CANCELLED",
          "CLOSURE_PENDING",
          "READY_TO_CLOSE",
          "CLOSED",
        ],
        default: "ACTIVE",
      },
      requestedAt: { type: Date, default: null },
      suspendedAt: { type: Date, default: null },
      subscriptionCancelledAt: { type: Date, default: null },
      closurePendingAt: { type: Date, default: null },
      readyToCloseAt: { type: Date, default: null },
      closedAt: { type: Date, default: null },
      paidUntil: { type: Date, default: null },
      accessUntil: { type: Date, default: null },
      cancelMode: {
        type: String,
        enum: ["cancel_at_period_end", "immediate", "none"],
        default: "none",
      },
      stripeConnectKept: { type: Boolean, default: true },
      profilePausedForBilling: { type: Boolean, default: false },
      suspendReason: {
        type: String,
        enum: ["none", "manual", "subscription_expired", "deletion"],
        default: "none",
      },
      note: { type: String, default: "" },
      history: [
        {
          status: { type: String },
          at: { type: Date },
          by: { type: String, default: "system" },
          detail: { type: String, default: "" },
        },
      ],
    },
    isClaimed: { type: Boolean, default: false }, // For opt-in onboarding strategy
    claimToken: { type: String, default: "" }, // Token for salon to claim their profile
    source: { type: String, default: "" }, // Source of salon data (pagesjaunes, google_places, etc.)
    source_id: { type: String, default: "" }, // Original ID from source
    /** Marketing funnel answers from /salon/rejoindre (Blow Up–style quiz) */
    onboardingQuiz: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    /** Profile completeness at self-register (0–100), informational only */
    onboardingCompletenessScore: { type: Number, default: null },

    /** Partnero affiliate attribution (Ambassadeurs Skedisy) */
    partnero: {
      partnerKey: { type: String, default: "" },
      customerKey: { type: String, default: "" },
      coupon: { type: String, default: "" },
      referralUrl: { type: String, default: "" },
      signupAt: { type: Date, default: null },
      signupSynced: { type: Boolean, default: false },
      /** Sales synced to Partnero via Skedisy API (invoice keys) */
      sales: [
        {
          key: { type: String },
          amount: { type: Number, default: 0 },
          planId: { type: String, default: "" },
          interval: { type: String, default: "" },
          syncedAt: { type: Date, default: null },
          status: {
            type: String,
            enum: ["recorded", "failed", "refunded"],
            default: "recorded",
          },
          error: { type: String, default: "" },
        },
      ],
    },

    image: [{ type: String, default: "" }],
    mainImage: { type: String, default: "" },
    heroImage: { type: String, default: "" }, // Hero image for public web page
    valueProposition: {
      title: { type: String, default: "" }, // Main value proposition title
      description: { type: String, default: "" }, // Value proposition description
      features: [{ type: String, default: "" }], // Array of feature highlights
    },
    isBestSeller: { type: Boolean, default: false },

    /** Auto-confirm new bookings (Planity/Fresha-style). false = expert must confirm pending */
    autoConfirmBookings: { type: Boolean, default: true },

    /**
     * No-show / late cancellation policy (StyleSeat-inspired).
     * Free for now (commission model); later can gate behind premium.
     */
    cancellationPolicy: {
      enabled: { type: Boolean, default: false },
      lateCancelPercent: { type: Number, default: 50 },
      noShowPercent: { type: Number, default: 100 },
      freeCancelHours: { type: Number, default: 24 },
      /** Minutes of grace before marking client late (display + reminders) */
      lateArrivalMinutes: { type: Number, default: 15 },
    },

    /**
     * Multi-visit packages (lite) — retention without full prepaid wallet.
     * [{ id, name, description, visitCount, serviceIds[], priceHint, active }]
     */
    servicePackages: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },

    /**
     * Fidélité liée au rebooking (même presta chez le même salon).
     * Pas de points génériques — réduction % à partir de la Nᵉ visite completed.
     */
    loyaltyProgram: {
      enabled: { type: Boolean, default: false },
      /** % off HT when rebooking the same service */
      sameServiceRebookPercent: { type: Number, default: 10 },
      /** Need this many completed same-service visits before discount applies (1 = 2nd visit) */
      /** 2 = loyalty from 3rd completed visit (2nd = Skedisy incentive window) */
      minCompletedCount: { type: Number, default: 2 },
      /** Cap in currency units; 0 = no cap */
      maxDiscountAmount: { type: Number, default: 0 },
    },

    /** Salon-level payment preferences for customer bookings */
    paymentMethods: {
      acceptCash: { type: Boolean, default: true },
      acceptStripe: { type: Boolean, default: false },
    },

    /** Stripe Connect Express account — payouts go to salon; Skedisy keeps application fee */
    stripeConnect: {
      accountId: { type: String, default: "" },
      onboardingComplete: { type: Boolean, default: false },
      chargesEnabled: { type: Boolean, default: false },
      payoutsEnabled: { type: Boolean, default: false },
      detailsSubmitted: { type: Boolean, default: false },
    },

    /** SQUIRE Afro wedge — enable demand → quote → deposit flow for this salon */
    afroProjectFlowEnabled: { type: Boolean, default: false },

    serviceIds: [
      {
        id: { type: mongoose.Schema.Types.ObjectId, ref: "Service" },
        price: { type: Number, default: null },
        allowCities: [
          {
            country: { type: String, trim: true },
            city: { type: String, trim: true },
          },
        ],
        /**
         * Optional Afro service engine config (Complexity / Pricing / Duration / Deposit).
         * Absent or empty → treat as S0 (catalogue booking classique).
         */
        afroConfig: {
          type: mongoose.Schema.Types.Mixed,
          default: null,
        },
        /**
         * Public service card (StyleSeat-inspired) — salon-owned copy.
         * shortDescription, includes, prepMust, prepAvoid, addons,
         * recommendedProductIds, deposit, etc.
         */
        detailCard: {
          type: mongoose.Schema.Types.Mixed,
          default: null,
        },
      },
    ],
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

module.exports = mongoose.model("Salon", salonSchema);
