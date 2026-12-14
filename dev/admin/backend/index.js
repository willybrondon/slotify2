const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

// Set default baseURL if not provided in environment
if (!process.env.baseURL) {
  process.env.baseURL = "https://skedisy.com";
}

const express = require("express");
const cors = require("cors");
const app = express();
const port = process.env.PORT || 5000;
const moment = require("moment");
const mongoose = require("mongoose");
const nodemailer = require("nodemailer");

require("./middleware/mongodb");
const fs = require("fs");

var logger = require("morgan");

app.post(
  "/stripe/connect/webhook",
  express.raw({ type: "application/json" }),
  require("./controller/stripeConnectWebhook.controller").handleConnectWebhook
);

app.post(
  "/stripe/subscription/webhook",
  express.raw({ type: "application/json" }),
  require("./controller/stripeSubscriptionWebhook.controller")
    .handleSubscriptionWebhook
);

app.set("trust proxy", 1);
app.use(express.json());
app.use(cors());
app.use(logger("dev"));

// SEO: force https + apex host + collapse /index.html (GSC “Page with redirect”)
const CANONICAL_HOST = "skedisy.com";
function seoRequestHost(req) {
  return (req.get("x-forwarded-host") || req.get("host") || "")
    .split(",")[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, "");
}
app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();

  const pathname = req.path || "/";
  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/stripe/") ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/.well-known/")
  ) {
    return next();
  }

  const host = seoRequestHost(req);
  const isSkedisyHost = host === CANONICAL_HOST || host === "www.skedisy.com";
  if (!isSkedisyHost) return next();

  let needRedirect = false;
  let targetPath = pathname;
  let dropQuery = false;

  if (host === "www.skedisy.com") needRedirect = true;
  // Only when proxy explicitly says http (avoids loop if nginx→node is plain http)
  const forwardedProto = (req.get("x-forwarded-proto") || "")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (forwardedProto === "http") needRedirect = true;

  if (pathname.toLowerCase() === "/index.html") {
    needRedirect = true;
    targetPath = "/";
  }

  // Profil capillaire / CTA « Compléter ton profil » retiré → accueil
  if (pathname.toLowerCase() === "/hair-profile.html") {
    needRedirect = true;
    targetPath = "/";
    dropQuery = true;
  }

  if (needRedirect) {
    const qs =
      dropQuery || !req.url.includes("?")
        ? ""
        : req.url.slice(req.url.indexOf("?"));
    return res.redirect(301, `https://${CANONICAL_HOST}${targetPath}${qs}`);
  }
  return next();
});

const PLAY_APP_SIGNING_SHA256 =
  "87:D2:14:4D:A8:06:1F:D1:16:80:33:8F:2E:24:2B:DD:10:98:A5:1D:0B:08:E1:D0:DD:C4:3D:5C:8A:11:A5:12";

function sendWellKnownJson(res, payload) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  return res.status(200).json(payload);
}

// Must be reachable at https://skedisy.com/.well-known/assetlinks.json (Play App Links).
// Served inline so a missing `.well-known` folder on the VPS cannot 404.
app.get("/.well-known/assetlinks.json", (req, res) => {
  const filePath = path.join(__dirname, "public", ".well-known", "assetlinks.json");
  if (fs.existsSync(filePath)) {
    try {
      const fromDisk = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (Array.isArray(fromDisk) && fromDisk.length > 0 && !JSON.stringify(fromDisk).includes("YOUR_SHA256")) {
        return sendWellKnownJson(res, fromDisk);
      }
    } catch (e) {
      console.warn("[App Links] Could not parse assetlinks.json, using built-in statements:", e.message);
    }
  }
  return sendWellKnownJson(res, [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "com.skedisy.customer",
        sha256_cert_fingerprints: [PLAY_APP_SIGNING_SHA256],
      },
    },
  ]);
});

app.get("/.well-known/apple-app-site-association", (req, res) => {
  const filePath = path.join(__dirname, "public", ".well-known", "apple-app-site-association");
  if (fs.existsSync(filePath)) {
    try {
      const fromDisk = JSON.parse(fs.readFileSync(filePath, "utf8"));
      return sendWellKnownJson(res, fromDisk);
    } catch (e) {
      console.warn("[App Links] Could not parse apple-app-site-association:", e.message);
    }
  }
  return sendWellKnownJson(res, {
    applinks: {
      apps: [],
      details: [
        {
          appID: "7B755FRMAM.com.skedisy.customer",
          paths: ["/salon/*"],
        },
      ],
    },
  });
});

const cron = require("node-cron");
const Salon = require("./models/salon.model");
const Expert = require("./models/expert.model");
const Booking = require("./models/booking.model");
const SalonSettlement = require("./models/salonSettlement.model");
const ExpertSettlement = require("./models/expertSettlement.model");
const Attendance = require("./models/attendance.model");
const Setting = require("./models/setting.model");
const User = require("./models/user.model");
const { sendAppointmentReminder } = require("./services/sms.service");
const { processDueRebookReminders } = require("./services/rebooking.service");


const settingJson = require("./setting");

//Declare global variable
global.settingJSON = {};

//handle global.settingJSON when pm2 restart
async function initializeSettings() {
  try {
    const setting = await Setting.findOne().sort({ createdAt: -1 });
    if (setting) {
      global.settingJSON = setting;
    } else {
      global.settingJSON = settingJson;
    }
    console.log("Settings initialized successfully");
  } catch (error) {
    console.error("Failed to initialize settings:", error);
    // Use default settings if database query fails
    global.settingJSON = settingJson;
  }
}

// Initialize settings (don't block server startup)
initializeSettings().catch((error) => {
  console.error("Critical error initializing settings:", error);
  global.settingJSON = settingJson; // Fallback to default
});

// Seed Free / Basic / Premium / Enterprise subscription plans (admin-editable)
(async () => {
  try {
    const { ensureDefaultPlans } = require("./services/subscription.service");
    await ensureDefaultPlans();
    console.log("Subscription plans ready (Free / Basic / Premium / Enterprise)");
  } catch (err) {
    console.warn("[subscription] seed skipped:", err.message);
  }
})();

//Declare the function as a global variable to update the setting.js file
global.updateSettingFile = (settingData) => {
  const settingJSON = JSON.stringify(settingData, null, 2);
  fs.writeFileSync("setting.js", `module.exports = ${settingJSON};`, "utf8");

  global.settingJSON = settingData; // Update global variable
  console.log("Settings file updated.");
};

// Resolve salonportal path (prefer public/ build output; fallback to flat root for older deploys)
function resolveSalonportalPath() {
  const candidates = [
    path.join(__dirname, "salonportal", "public"),
    path.join(__dirname, "salonportal"),
    path.join(__dirname, "..", "salonportal", "public"),
    path.join(__dirname, "..", "salonportal"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.html"))) {
      return candidate;
    }
  }
  return path.join(__dirname, "..", "salonportal", "public");
}
const salonportalPath = resolveSalonportalPath();

function sendPublicHtml(res, filePath, extraHeaders) {
  const partnero = require("./services/partnero.service");
  try {
    const html = fs.readFileSync(filePath, "utf8");
    if (extraHeaders) {
      Object.keys(extraHeaders).forEach((k) => res.setHeader(k, extraHeaders[k]));
    }
    return res.type("html").send(partnero.injectTrackingSnippet(html));
  } catch (err) {
    console.warn("[Partnero] sendPublicHtml:", err.message);
    return res.status(200).sendFile(path.resolve(filePath));
  }
}

const indexRoute = require("./route/index");
const bookingAdminEmailController = require("./controller/user/bookingAdminEmail.controller");

// Public booking action from admin email (no secret key) — register before /user router
app.get("/user/booking/public/email-action", bookingAdminEmailController.handleEmailAction);

app.use(indexRoute);

// Docs — /docs/ and /docs must serve the same content as /docs/index.html (cucumber-style docs folder)
app.get("/docs", (req, res) => res.redirect(301, "/docs/"));
app.get("/docs/index.html", (req, res) => res.redirect(301, "https://skedisy.com/docs/"));
// Broken relative links from /docs/ pointed here; real page is at site root
app.get("/docs/ai-concierge.html", (req, res) =>
  res.redirect(301, "https://skedisy.com/ai-concierge.html")
);
app.get("/docs/", (req, res) => {
  const docsIndex = path.join(salonportalPath, "docs", "index.html");
  const docHtml = path.join(salonportalPath, "documentation.html");
  const filePath = fs.existsSync(docsIndex) ? docsIndex : docHtml;
  if (fs.existsSync(filePath)) {
    sendPublicHtml(res, filePath, { "X-Robots-Tag": "noindex, nofollow" });
  } else {
    res.status(404).send(`<h1>404 - Documentation not found</h1><p><a href="/">Return to Skedisy</a></p>`);
  }
});
// Legacy “request adding salon” → onboarding (relative so local/dev works)
app.get(
  ["/request-adding-salon.html", "/request-adding-salon"],
  (req, res) => res.redirect(302, "/salon/rejoindre")
);
// Partnero “Link” structure: /aff/TOKEN or /a/TOKEN → same as ?aff=TOKEN
app.get(["/aff/:token", "/a/:token"], (req, res) => {
  const token = String(req.params.token || "").trim();
  const q = new URLSearchParams();
  Object.entries(req.query || {}).forEach(([k, v]) => {
    if (v == null) return;
    q.set(k, Array.isArray(v) ? v[0] : String(v));
  });
  if (token) q.set("aff", token);
  res.redirect(302, `/salon/rejoindre?${q.toString()}`);
});
// Pages légales — servir le fichier directement (évite boucle /cookies/ ↔ /cookies.html avec nginx/static)
const serveSalonportalLegalPage = (indexRelPath, flatRelPath) => (req, res) => {
  const indexPath = path.join(salonportalPath, indexRelPath);
  const flatPath = path.join(salonportalPath, flatRelPath);
  const filePath = fs.existsSync(indexPath)
    ? indexPath
    : fs.existsSync(flatPath)
      ? flatPath
      : null;
  if (!filePath) {
    return res.status(404).send(`<h1>404 - Page not found</h1><p><a href="/">Retour à Skedisy</a></p>`);
  }
  sendPublicHtml(res, filePath);
};

const serveTermsPage = serveSalonportalLegalPage("terms/index.html", "terms.html");
const servePrivacyPage = serveSalonportalLegalPage("privacy/index.html", "privacy.html");
const serveCookiesPage = serveSalonportalLegalPage("cookies/index.html", "cookies.html");
const serveLegalNoticePage = serveSalonportalLegalPage(
  "mentions-legales/index.html",
  "mentions-legales.html"
);

app.get("/terms.html", (req, res) => res.redirect(301, "https://skedisy.com/terms/"));
app.get("/privacy.html", (req, res) => res.redirect(301, "https://skedisy.com/privacy/"));
app.get("/cookies.html", (req, res) => res.redirect(301, "https://skedisy.com/cookies/"));
app.get("/mentions-legales.html", (req, res) =>
  res.redirect(301, "https://skedisy.com/mentions-legales/")
);
app.get(["/terms", "/terms/"], serveTermsPage);
app.get(["/privacy", "/privacy/"], servePrivacyPage);
app.get(["/cookies", "/cookies/"], serveCookiesPage);
app.get(["/mentions-legales", "/mentions-legales/"], serveLegalNoticePage);
// Serve documentation.html directly (no redirect) - was working before
app.get("/documentation.html", (req, res) => {
  const filePath = path.join(salonportalPath, "documentation.html");
  if (fs.existsSync(filePath)) {
    sendPublicHtml(res, filePath);
  } else {
    res.status(404).send(`<h1>404 - Documentation not found</h1><p><a href="/">Return to Skedisy</a></p>`);
  }
});
const publicBlog = require("./controller/user/publicBlog.controller");
app.get(["/blog", "/blog/", "/blog.html"], publicBlog.serveBlogIndexPage);
app.get("/blog/:slug", publicBlog.serveBlogArticlePage);

// Help Center — StyleSeat-style guides (/aide + /help alias)
// IMPORTANT: do not redirect /aide → /aide/ while strict routing is off (Express
// treats them as the same path → infinite 301 loop).
function serveAideIndex(req, res) {
  const filePath = path.join(salonportalPath, "aide", "index.html");
  if (fs.existsSync(filePath)) {
    return sendPublicHtml(res, filePath);
  }
  return res
    .status(404)
    .send(`<h1>404 - Centre d'aide introuvable</h1><p><a href="/">Retour à Skedisy</a></p>`);
}
app.get(["/aide", "/aide/", "/help", "/help/"], serveAideIndex);
app.get(["/aide/clientes", "/aide/clientes.html"], (req, res) => {
  const filePath = path.join(salonportalPath, "aide", "clientes.html");
  if (fs.existsSync(filePath)) {
    sendPublicHtml(res, filePath);
  } else {
    res.status(404).send(`<h1>404</h1><p><a href="/aide/">Centre d'aide</a></p>`);
  }
});
app.get(["/aide/salon", "/aide/salon.html"], (req, res) => {
  const filePath = path.join(salonportalPath, "aide", "salon.html");
  if (fs.existsSync(filePath)) {
    sendPublicHtml(res, filePath);
  } else {
    res.status(404).send(`<h1>404</h1><p><a href="/aide/">Centre d'aide</a></p>`);
  }
});
app.get(["/aide/professionnel", "/aide/professionnel.html"], (req, res) => {
  const filePath = path.join(salonportalPath, "aide", "professionnel.html");
  if (fs.existsSync(filePath)) {
    sendPublicHtml(res, filePath);
  } else {
    res.status(404).send(`<h1>404</h1><p><a href="/aide/">Centre d'aide</a></p>`);
  }
});

// Public salon onboarding: claim (token) OR 3-step self-register (ads)
const salonOnboardingHtml = require("./lib/salonOnboardingHtml");

function serveSalonOnboardingPage(req, res) {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");

  const { injectTrackingSnippet } = require("./services/partnero.service");
  const filePath = path.join(__dirname, "public", "salon-claim.html");
  try {
    if (fs.existsSync(filePath)) {
      const fromDisk = fs.readFileSync(filePath, "utf8");
      // Prefer disk only if it has the 3-step register flow (avoids stale prod file / old inline)
      if (fromDisk.includes('id="registerMode"')) {
        return res.type("html").send(injectTrackingSnippet(fromDisk));
      }
      console.warn(
        `[Salon Onboarding] Stale salon-claim.html at ${filePath} — serving bundled 3-step page`
      );
    } else {
      console.warn(`[Salon Onboarding] Missing ${filePath} — serving bundled 3-step page`);
    }
  } catch (err) {
    console.warn("[Salon Onboarding] Could not read salon-claim.html:", err.message);
  }

  return res.type("html").send(injectTrackingSnippet(salonOnboardingHtml));
}

app.get(["/salon/claim", "/salon/rejoindre", "/rejoindre"], serveSalonOnboardingPage);

// Explicit public POST endpoints (belt-and-suspenders vs router mount + /api alias)
const claimControllerPublic = require("./controller/salon/claim.controller");
const multerOnboarding = require("multer");
const onboardingUpload = multerOnboarding({
  storage: require("./middleware/multer"),
  limits: { fileSize: 8 * 1024 * 1024 },
});
const selfRegisterUpload = onboardingUpload.fields([
  { name: "salonImage", maxCount: 1 },
  { name: "expertImage", maxCount: 1 },
  { name: "image", maxCount: 1 },
]);
app.post(["/salon/claim", "/api/salon/claim"], claimControllerPublic.claimSalon);
app.post(
  ["/salon/self-register", "/api/salon/self-register"],
  selfRegisterUpload,
  claimControllerPublic.selfRegister
);
app.post(
  ["/salon/check-register", "/api/salon/check-register"],
  claimControllerPublic.checkRegisterAvailability
);

const subscriptionBillingPublic = require("./controller/salon/subscriptionBilling.controller");
const demoRequestService = require("./services/demoRequest.service");
app.post(
  [
    "/salon/onboarding-checkout",
    "/api/salon/onboarding-checkout",
    "/api/public/salon/onboarding-checkout",
  ],
  subscriptionBillingPublic.createOnboardingCheckout
);
app.get(
  [
    "/api/public/salon/demo-invite/:token",
    "/salon/demo-invite/:token",
  ],
  async function (req, res) {
    try {
      const invite = await demoRequestService.getInviteByToken(req.params.token);
      if (!invite || invite.invalid) {
        return res.status(200).json({ status: false, message: "Invitation introuvable." });
      }
      if (invite.expired) {
        return res.status(200).json({ status: false, message: "Ce lien a expiré." });
      }
      return res.status(200).json({ status: true, data: invite });
    } catch (error) {
      return res.status(200).json({ status: false, message: error.message });
    }
  }
);
app.get(
  [
    "/salon/onboarding-checkout/verify",
    "/api/salon/onboarding-checkout/verify",
    "/api/public/salon/onboarding-checkout/verify",
  ],
  subscriptionBillingPublic.verifyOnboardingCheckout
);

// Public web route for salon pages (for sharing and deep linking)
// New format: /salon/slug-shortId (e.g., /salon/coiffure-beaute-brasil-6885e2)
// Never return HTML for panel API clients (key/Authorization) — that caused
// "API unreachable (404 HTML)" when a route was missing.
const salonController = require("./controller/user/salon.controller");
app.get("/salon/:slugWithId", function (req, res, next) {
  if (req.headers.key || req.headers.authorization) {
    return res.status(404).json({
      status: false,
      message: `API route not found: ${req.method} ${req.path}`,
    });
  }
  return salonController.serveSalonWebPage(req, res, next);
});

// Public web route for category pages
// New format: /category/category-name-shortId (e.g., /category/body-care-spa-68af94)
const categoryController = require("./controller/user/category.controller");
app.get("/category/:slugWithId", categoryController.serveCategoryPage);

// Public web route for service pages
// New format: /service/service-name-shortId (e.g., /service/facial-treatment-6842cd)
const serviceController = require("./controller/user/service.controller");
app.get("/service/:slugWithId", serviceController.serveServicePage);

// Public onboarding catalogue (salon join / claim form)
app.get(
  "/api/public/onboarding/services",
  claimControllerPublic.listOnboardingServices
);
app.get(
  "/api/public/onboarding/plans",
  claimControllerPublic.listOnboardingPlans
);

// Public API endpoint for categories (for frontend)
app.get("/api/public/categories", async (req, res) => {
  try {
    const Category = require("./models/category.model");
    const language = req.query.language || 'fr'; // Get language from query, default to French
    
    const categories = await Category.find({ isDelete: { $ne: true }, status: true })
      .select("name nameEn nameFr namePt image _id")
      .sort({ createdAt: -1 });
    
    // Map categories with translated names based on language
    const translatedCategories = categories.map(category => {
      let translatedName = category.name; // Default fallback
      
      if (language === 'en' && category.nameEn) {
        translatedName = category.nameEn;
      } else if (language === 'fr' && category.nameFr) {
        translatedName = category.nameFr;
      } else if (language === 'pt' && category.namePt) {
        translatedName = category.namePt;
      } else if (category.name) {
        translatedName = category.name;
      }
      
      return {
        _id: category._id,
        name: translatedName,
        image: category.image,
      };
    });
    
    return res.json({
      status: true,
      data: translatedCategories,
    });
  } catch (error) {
    console.error("[Public Categories] Error:", error);
    return res.status(500).json({
      status: false,
      error: error.message || "Internal Server Error",
    });
  }
});

// Public API endpoint for salons by category (for category page)
app.get("/api/public/salons-by-category", categoryController.getSalonsByCategory);
app.get("/api/public/experts-by-category", categoryController.getExpertsByCategory);
app.get("/api/public/search-salons", categoryController.searchSalonsPublic);
app.get("/api/public/search-suggestions", categoryController.getSearchSuggestions);

app.get("/recherche", function (req, res) {
  const searchPage = path.join(salonportalPath, "search-results.html");
  if (fs.existsSync(searchPage)) {
    return sendPublicHtml(res, searchPage);
  }
  res.status(404).send("Search page not found");
});

const publicWebBooking = require("./controller/user/publicWebBooking.controller");
app.get("/api/public/booking/slots", publicWebBooking.publicCheckSlots);
app.get("/api/public/booking/experts", publicWebBooking.publicExpertsForService);
app.post("/api/public/guest/send-otp", publicWebBooking.publicGuestSendOtp);
app.post("/api/public/guest/verify-otp", publicWebBooking.publicGuestVerifyOtp);
app.get("/api/public/booking/payment-settings", publicWebBooking.publicPaymentSettings);
app.get("/api/public/booking/coupons", publicWebBooking.publicListCoupons);
app.post("/api/public/booking/validate-coupon", publicWebBooking.publicValidateCoupon);
app.post("/api/public/booking/stripe-intent", publicWebBooking.publicCreateStripePaymentIntent);
app.post("/api/public/booking/create", publicWebBooking.publicCreateBooking);
app.get("/api/public/booking/cancel", publicWebBooking.publicCancelBooking);
app.get("/api/public/booking/lifecycle", publicWebBooking.publicBookingLifecycle);
app.post("/api/public/booking/cancel-json", publicWebBooking.publicCancelBookingJson);
app.post("/api/public/booking/reschedule", publicWebBooking.publicRescheduleBooking);

const publicAfroDemand = require("./controller/user/publicAfroDemand.controller");
const multer = require("multer");
const storage = require("./middleware/multer");
const demandPhotoUpload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
});
app.get("/api/public/demand/services", publicAfroDemand.publicListDemandServices);
app.post("/api/public/demand/quote", publicAfroDemand.publicQuoteDemand);
app.post("/api/public/demand/create", publicAfroDemand.publicCreateDemand);
app.post(
  "/api/public/demand/upload-photo",
  demandPhotoUpload.single("photo"),
  publicAfroDemand.publicUploadDemandPhoto
);
app.post("/api/public/demand/stripe-intent", publicAfroDemand.publicDemandStripeIntent);
app.post("/api/public/demand/confirm-deposit", publicAfroDemand.publicConfirmDeposit);
app.post("/api/public/demand/convert", publicAfroDemand.publicConvertDemand);
app.get("/api/public/demand/:id", publicAfroDemand.publicGetDemand);

const publicRebook = require("./controller/user/publicRebook.controller");
app.get("/api/public/rebook/:token", publicRebook.publicGetRebookContext);

const publicClientHistory = require("./controller/user/publicClientHistory.controller");
app.get("/api/public/client/salon-history", publicClientHistory.publicClientSalonHistory);
app.get("/api/public/client/upcoming", publicClientHistory.publicClientUpcoming);

const publicBeautyProfile = require("./controller/user/publicBeautyProfile.controller");
app.get("/api/public/client/beauty-profile", publicBeautyProfile.publicGetBeautyProfile);
app.patch("/api/public/client/beauty-profile", publicBeautyProfile.publicUpdateBeautyProfile);
app.post("/api/public/client/prep-confirm", publicBeautyProfile.publicConfirmPrep);
app.get("/p/:token", publicBeautyProfile.servePrepConfirmPage);
app.get("/api/public/client/prep-confirm/:token", publicBeautyProfile.servePrepConfirmPage);

const multerMessaging = require("multer");
const messagingStorage = require("./middleware/multer");
const messagingUpload = multerMessaging({ storage: messagingStorage });
app.get("/api/public/messaging/thread", (req, res, next) => {
  const publicMessaging = require("./controller/user/publicMessaging.controller");
  return publicMessaging.publicGetThread(req, res, next);
});
app.post(
  "/api/public/messaging/send",
  messagingUpload.fields([{ name: "photos", maxCount: 4 }]),
  (req, res, next) => {
    const publicMessaging = require("./controller/user/publicMessaging.controller");
    return publicMessaging.publicSendMessage(req, res, next);
  }
);

const publicWebProduct = require("./controller/user/publicWebProduct.controller");
app.get("/api/public/product/detail", publicWebProduct.publicProductDetail);
app.get("/api/public/product/addresses", publicWebProduct.publicUserAddresses);
app.post("/api/public/product/address", publicWebProduct.publicStoreAddress);
app.patch("/api/public/product/address/select", publicWebProduct.publicSelectAddress);
app.post("/api/public/product/order", publicWebProduct.publicCreateOrder);

const publicClientAuth = require("./controller/user/publicClientAuth.controller");
// Belt-and-suspenders: never index auth / private account flows
app.use(["/compte", "/compte/"], (req, res, next) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  next();
});
app.get("/compte/connexion", publicClientAuth.serveLoginPage);
app.get("/compte/inscription", publicClientAuth.serveSignupPage);
app.post("/api/public/auth/login", publicClientAuth.publicLogin);
app.post("/api/public/auth/register", publicClientAuth.publicRegister);

const publicClientAccount = require("./controller/user/publicClientAccount.controller");
app.get("/compte/reservations", publicClientAccount.serveReservationsPage);
app.get("/compte/notifications", publicClientAccount.serveNotificationsPage);
app.get("/compte/messages", publicClientAccount.serveMessagesPage);
app.get("/compte/signaler", publicClientAccount.serveReportPage);
app.get("/compte/profil", publicClientAccount.serveProfilePage);
app.get("/api/public/client/bookings", publicClientAccount.publicClientBookings);
app.get(
  "/api/public/client/notifications",
  publicClientAccount.publicClientNotifications
);
app.get(
  "/api/public/client/conversations",
  publicClientAccount.publicClientConversations
);
app.get(
  "/api/public/client/conversation-messages",
  publicClientAccount.publicClientConversationMessages
);
app.delete(
  "/api/public/client/notifications",
  publicClientAccount.publicDeleteNotification
);
app.post("/api/public/client/complain", publicClientAccount.publicRaiseComplain);

app.get("/api/public/blog", publicBlog.listPublished);
app.get("/api/public/blog/:slug", publicBlog.getBySlug);

// SEO: Sitemap and Robots.txt
const sitemapController = require("./controller/user/sitemap.controller");
app.get("/sitemap.xml", sitemapController.generateSitemap);
app.get("/robots.txt", sitemapController.generateRobots);

async function updateAttendance(expertId, action) {
  try {
    const todayDate = moment().format("YYYY-MM-DD");

    let attendanceRecord = await Attendance.findOne({
      expertId,
      month: moment().format("YYYY-MM"),
    }).populate("expertId");

    let savedAttendance;

    if (!attendanceRecord) {
      attendanceRecord = new Attendance();
      attendanceRecord.expertId = expertId;
      attendanceRecord.month = moment().format("YYYY-MM");
    }

    const dateIndex = attendanceRecord.attendDates.indexOf(todayDate);
    const absentIndex = attendanceRecord.absentDates.indexOf(todayDate);

    if (action === "attend") {
      if (dateIndex !== -1) {
        console.log(`Attendance for today has already been marked for ${expertId}`);
        return;
      }

      if (absentIndex !== -1) {
        attendanceRecord.absentCount -= 1;
        attendanceRecord.absentDates.splice(absentIndex, 1);
      }

      attendanceRecord.attendCount += 1;
      attendanceRecord.attendDates.push(todayDate);
    } else if (action === "absent") {
      if (absentIndex !== -1 || dateIndex !== -1) {
        console.log(`Attendance for today has already been marked for ${expertId}`);
        return;
      }

      if (dateIndex !== -1) {
        attendanceRecord.attendCount -= 1;
        attendanceRecord.attendDates.splice(dateIndex, 1);
      }

      attendanceRecord.absentCount += 1;
      attendanceRecord.absentDates.push(todayDate);
    }

    attendanceRecord.totalDays = attendanceRecord.attendCount + attendanceRecord.absentCount;

    const expert = await Expert.findById(expertId);
    await expert.save();

    attendanceRecord.salonId = expert.salonId;
    savedAttendance = await attendanceRecord.save();

    console.log(`${action === "attend" ? "Attendance" : "Absent"} marked successfully for ${expertId}`);
  } catch (error) {
    console.log("error", error);
  }
}

// Expert who are not attend are count as absent for the day
cron.schedule("55 23 * * *", async () => {
  try {
    const allExperts = await Expert.find({ isDelete: false });

    for (const expert of allExperts) {
      const expertId = expert._id;
      await updateAttendance(expertId, "absent");
    }

    const expert = await Expert.updateMany({ isDelete: false }, { isAttend: false, showDialog: false });

    console.log("Cron job executed successfully.");
  } catch (error) {
    console.error("Error executing cron job:", error);
  }
});

// Booking cancel
cron.schedule("55 23 * * *", async () => {
  try {
    const todayDate = moment().format("YYYY-MM-DD");
    console.log("todayDate", todayDate);

    const bookingsToUpdate = await Booking.find({
      status: { $in: ["pending", "confirm"] },
      date: todayDate,
    });

    for (const booking of bookingsToUpdate) {
      booking.status = "cancel";
      booking.cancel.reason = "autoCancel by system";
      booking.cancel.person = "admin";
      booking.cancel.time = moment().format("HH:mm a");
      booking.cancel.date = moment().format("YYYY-MM-DD");
      await booking.save();
    }

    console.log(`${bookingsToUpdate.length} bookings updated successfully.`);
  } catch (error) {
    console.error("Error executing cron job:", error);
  }
});

// Define a cron job to run monthly
cron.schedule("55 23 28-31 * *", async () => {
  try {
    const salons = await Salon.find();
    const today = moment().format("YYYY-MM-DD");

    for (const salon of salons) {
      const completedBookings = await Booking.find({
        salonId: salon._id,
        status: "completed",
        isSettle: false,
        isDelete: false,
      });

      let salonEarning = 0;
      let salonCommission = 0;

      for (const booking of completedBookings) {
        salonEarning += booking.salonEarning;
        salonCommission += booking.salonCommission;

        await SalonSettlement.findOneAndUpdate(
          { salonId: salon._id },
          {
            salonId: salon._id,
            $addToSet: { bookingId: booking._id },
            salonEarning,
            salonCommission,
            salonCommissionPercent: booking.platformFeePercent,
            finalAmount: salonEarning,
            date: today,
          },
          { upsert: true }
        );
      }
    }

    const experts = await Expert.find({ isDelete: false });
    for (const expert of experts) {
      const completedBookings = await Booking.find({
        expertId: expert._id,
        status: "completed",
        isSettle: false,
        isDelete: false,
      });

      let expertEarning = 0;
      for (const booking of completedBookings) {
        expertEarning += booking.expertEarning;

        await ExpertSettlement.findOneAndUpdate(
          { expertId: expert._id },
          {
            salonId: expert.salonId,
            $addToSet: { bookingId: booking._id },
            expertEarning: expertEarning,
            finalAmount: expertEarning,
            date: today,
          },
          { upsert: true }
        );

        await Booking.findByIdAndUpdate(booking._id, { isSettle: true });
      }
    }

    console.log("Monthly settlement completed successfully.");
  } catch (error) {
    console.error("Error occurred during monthly settlement:", error);
  }
});

// SMS Reminder: Send 24-hour appointment reminders (≈ J-1)
// Runs every hour at minute 0 to check for appointments 24 hours from now
cron.schedule("0 * * * *", async () => {
  try {
    // Check Twilio configuration
    if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_PHONE_NUMBER) {
      console.log("[SMS Cron] 24h reminder job skipped - Twilio not configured");
      return;
    }

    const now = moment();
    const tomorrow = moment().add(24, "hours");
    const tomorrowDate = tomorrow.format("YYYY-MM-DD");

    const bookings = await Booking.find({
      date: tomorrowDate,
      status: { $in: ["pending", "confirm"] },
      smsReminder24hSent: false,
      isDelete: false,
    })
      .populate("userId", "fname lname mobile")
      .populate("salonId", "name serviceIds")
      .populate("expertId", "fname lname")
      .populate("serviceId", "_id");

    console.log(`[SMS Cron] Found ${bookings.length} bookings for 24-hour SMS reminders on ${tomorrowDate}`);

    for (const booking of bookings) {
      try {
        // Calculate appointment datetime
        const bookingStartTime = booking.startTime || booking.time[0] || "";
        if (!bookingStartTime) {
          console.log(`Skipping booking ${booking.bookingId} - no start time`);
          continue;
        }

        // Parse booking datetime
        const bookingDateTime = moment(`${booking.date} ${bookingStartTime}`, ["YYYY-MM-DD hh:mm A", "YYYY-MM-DD HH:mm A", "YYYY-MM-DD HH:mm", "YYYY-MM-DD hh:mm"]);
        
        // Check if appointment is approximately 24 hours away (within 1 hour window)
        const hoursUntilAppointment = bookingDateTime.diff(now, "hours", true);
        
        if (hoursUntilAppointment >= 23 && hoursUntilAppointment <= 25) {
          // Skip if user is blocked or doesn't have mobile
          if (booking.userId && booking.userId.mobile && booking.userId.mobile.trim() !== "") {
            const result = await sendAppointmentReminder(booking, "24h");

            if (result.success) {
              booking.smsReminder24hSent = true;
              if (result.prepChecklistIncluded) {
                booking.smsPrepChecklistSent = true;
              }
              await booking.save();
              console.log(`24h SMS reminder sent successfully for booking ${booking.bookingId}`);
            } else {
              console.error(`Failed to send 24h SMS reminder for booking ${booking.bookingId}:`, result.error);
            }
          } else {
            console.log(`Skipping booking ${booking.bookingId} - user has no mobile number`);
          }
        }
      } catch (error) {
        console.error(`Error processing 24h SMS reminder for booking ${booking.bookingId}:`, error);
      }
    }
  } catch (error) {
    console.error("Error executing 24-hour SMS reminder cron job:", error);
  }
});

// Prep J-1 evening catch-up: all tomorrow bookings not yet reminded (calendar day-before @ 18:00)
cron.schedule("0 18 * * *", async () => {
  try {
    if (
      !process.env.TWILIO_ACCOUNT_SID ||
      !process.env.TWILIO_AUTH_TOKEN ||
      !process.env.TWILIO_PHONE_NUMBER
    ) {
      console.log("[SMS Cron] J-1 prep job skipped - Twilio not configured");
      return;
    }

    const tomorrowDate = moment().add(1, "day").format("YYYY-MM-DD");
    const bookings = await Booking.find({
      date: tomorrowDate,
      status: { $in: ["pending", "confirm"] },
      smsReminder24hSent: false,
      isDelete: false,
    })
      .populate("userId", "fname lname mobile")
      .populate("salonId", "name serviceIds")
      .populate("expertId", "fname lname")
      .populate("serviceId", "_id");

    console.log(
      `[SMS Cron] J-1 evening prep: ${bookings.length} bookings for ${tomorrowDate}`
    );

    for (const booking of bookings) {
      try {
        if (
          !booking.userId ||
          !booking.userId.mobile ||
          !String(booking.userId.mobile).trim()
        ) {
          continue;
        }
        const result = await sendAppointmentReminder(booking, "j1");
        if (result.success) {
          booking.smsReminder24hSent = true;
          if (result.prepChecklistIncluded) {
            booking.smsPrepChecklistSent = true;
          }
          await booking.save();
          console.log(`J-1 prep SMS sent for booking ${booking.bookingId}`);
        } else {
          console.error(
            `Failed J-1 prep SMS for ${booking.bookingId}:`,
            result.error
          );
        }
      } catch (error) {
        console.error(
          `Error processing J-1 prep for booking ${booking.bookingId}:`,
          error
        );
      }
    }
  } catch (error) {
    console.error("Error executing J-1 prep SMS cron job:", error);
  }
});

// SMS Reminder: Send 2-hour appointment reminders
// Runs every 15 minutes to check for appointments 2 hours from now
cron.schedule("*/15 * * * *", async () => {
  try {
    // Check Twilio configuration
    if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_PHONE_NUMBER) {
      console.log("[SMS Cron] 2h reminder job skipped - Twilio not configured");
      return;
    }

    const twoHoursLater = moment().add(2, "hours");
    const targetDate = twoHoursLater.format("YYYY-MM-DD");
    const targetTime = twoHoursLater.format("HH:mm");

    // Find bookings that are approximately 2 hours away
    const bookings = await Booking.find({
      date: targetDate,
      status: { $in: ["pending", "confirm"] },
      smsReminder2hSent: false,
      isDelete: false,
    })
      .populate("userId", "fname lname mobile")
      .populate("salonId", "name serviceIds")
      .populate("expertId", "fname lname")
      .populate("serviceId", "_id");

    // Filter bookings where the start time is close to 2 hours from now
    const filteredBookings = bookings.filter((booking) => {
      const bookingStartTime = booking.startTime || booking.time[0] || "";
      if (!bookingStartTime) return false;

      // Parse booking time (format: "HH:mm A" or "HH:mm")
      const bookingTime = moment(bookingStartTime, ["hh:mm A", "HH:mm A", "HH:mm", "hh:mm"]);
      const currentTime = moment(targetTime, "HH:mm");

      // Check if booking time is within 15 minutes of target time (2 hours from now)
      const timeDiff = Math.abs(bookingTime.diff(currentTime, "minutes"));
      return timeDiff <= 15;
    });

    console.log(`[SMS Cron] Found ${filteredBookings.length} bookings for 2-hour SMS reminders on ${targetDate}`);

    for (const booking of filteredBookings) {
      try {
        // Skip if user is blocked or doesn't have mobile
        if (booking.userId && booking.userId.mobile && booking.userId.mobile.trim() !== "") {
          const result = await sendAppointmentReminder(booking, "2h");

          if (result.success) {
            booking.smsReminder2hSent = true;
            await booking.save();
            console.log(`2h SMS reminder sent successfully for booking ${booking.bookingId}`);
          } else {
            console.error(`Failed to send 2h SMS reminder for booking ${booking.bookingId}:`, result.error);
          }
        } else {
          console.log(`Skipping booking ${booking.bookingId} - user has no mobile number`);
        }
      } catch (error) {
        console.error(`Error processing 2h SMS reminder for booking ${booking.bookingId}:`, error);
      }
    }
  } catch (error) {
    console.error("Error executing 2-hour SMS reminder cron job:", error);
  }
});

// Protective-style rebooking nudges (StyleSeat-inspired) — daily 09:00
cron.schedule("15 2 * * *", async () => {
  try {
    const lifecycle = require("./services/salonAccountLifecycle.service");
    const result = await lifecycle.expireEndedCancelAtPeriodEnd();
    console.log(
      `[Billing expire] scanned=${result.scanned} expired=${result.expired}`
    );
  } catch (error) {
    console.error("[Billing expire] failed:", error);
  }
});

cron.schedule("0 9 * * *", async () => {
  try {
    console.log("[Rebook Cron] Starting due rebook reminders…");
    const result = await processDueRebookReminders(new Date());
    console.log(
      `[Rebook Cron] scanned=${result.scanned} sent=${result.sent} skipped=${result.skipped}`
    );
  } catch (error) {
    console.error("[Rebook Cron] failed:", error);
  }
});

app.use("/storage", express.static(path.join(__dirname, "storage")));
app.use("/salonpanel/storage", express.static(path.join(__dirname, "storage")));

async function handlePublicDemoRequest(req, res) {
  try {
    const email = String(req.body?.email || "").trim();
    const result = await demoRequestService.createPublicRequest(
      email,
      req.body?.source || "professionnel"
    );
    return res.json({ success: true, status: true, data: result });
  } catch (err) {
    const code = err.statusCode === 400 ? 400 : 500;
    return res.status(code).json({
      success: false,
      status: false,
      error: err.message,
      message: err.message,
    });
  }
}

app.post("/api/send-demo-request", express.json(), handlePublicDemoRequest);
app.post("/api/public/demo-request", express.json(), handlePublicDemoRequest);

// Serve static files for admin dashboard at /admin/ path
app.use("/admin", express.static(path.join(__dirname, "public")));
// Direct route for admin dashboard (exact /admin path)
app.get("/admin", function (req, res) {
  res.status(200).sendFile(path.join(__dirname, "public", "index.html"));
});
// SPA fallback for admin UI — but never swallow real API misses as HTML
app.get("/admin/*", function (req, res, next) {
  if (req.headers.key || req.headers.authorization) {
    return res.status(404).json({
      status: false,
      message: `API route not found: ${req.method} ${req.path}`,
    });
  }
  res.status(200).sendFile(path.join(__dirname, "public", "index.html"));
});

// Serve static files for salonportal at /salonportal/ path (backward compatibility)
app.use("/salonportal", express.static(salonportalPath));
// Direct route for salonportal index.html (backward compatibility)
app.get("/salonportal/*", function (req, res) {
  sendPublicHtml(res, path.join(salonportalPath, "index.html"));
});

// Runtime config for salon panel (API key + base URL) — must be before static /salonpanel
app.get("/salonpanel/runtime-config.js", (req, res) => {
  const host = req.get("host") || "skedisy.com";
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  const apiBase = `${proto}://${host}/`;
  const apiKey = process.env.secretKey || "";
  res.type("application/javascript");
  res.set("Cache-Control", "no-store");
  res.send(
    `window.__SKEDISY_SALON__=${JSON.stringify({ apiBase, apiKey })};`
  );
});

// Blog author panel — same auth pattern as salon panel
app.get("/blogadmin/runtime-config.js", (req, res) => {
  const host = req.get("host") || "skedisy.com";
  const proto = req.get("x-forwarded-proto") || req.protocol || "https";
  const apiBase = `${proto}://${host}/`;
  const apiKey = process.env.secretKey || "";
  res.type("application/javascript");
  res.set("Cache-Control", "no-store");
  res.send(
    `window.__SKEDISY_BLOG__=${JSON.stringify({ apiBase, apiKey })};`
  );
});

const blogadminPath = path.join(__dirname, "blogadmin");
const blogadminIndex = path.join(blogadminPath, "index.html");
if (fs.existsSync(blogadminIndex)) {
  app.use("/blogadmin", express.static(blogadminPath));
  app.get(["/blogadmin", "/blogadmin/", "/blogadmin/*"], (req, res) => {
    if (req.headers.key || req.headers.authorization) {
      return res.status(404).json({
        status: false,
        message: `API route not found: ${req.method} ${req.path}`,
      });
    }
    res.status(200).sendFile(blogadminIndex);
  });
}

// Serve static files for salon panel at /salonpanel/ path
const salonPath = path.join(__dirname, "salon");
const salonIndexPath = path.join(salonPath, "index.html");

if (fs.existsSync(salonIndexPath)) {
  // Salon panel is built and deployed
  app.use("/salonpanel", express.static(salonPath));
  app.use("/salonPanel", express.static(salonPath)); // Handle /salonPanel/ (capital P)
  app.use("/SalonPanel", express.static(salonPath)); // Handle /SalonPanel/ (both capital)
  
  // SPA fallback — never swallow API-looking requests as HTML (panel clients send key/Authorization)
  const salonPanelSpaFallback = function (req, res) {
    if (req.headers.key || req.headers.authorization) {
      return res.status(404).json({
        status: false,
        message: `API route not found: ${req.method} ${req.path}`,
      });
    }
    // Login/panel is Disallow in robots.txt — reinforce noindex if ever crawled
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
    res.status(200).sendFile(salonIndexPath);
  };
  app.get("/salonpanel/*", salonPanelSpaFallback);
  app.get("/salonPanel/*", salonPanelSpaFallback);
  app.get("/SalonPanel/*", salonPanelSpaFallback);
} else {
  // Salon panel not built - show helpful error message
  console.warn(`[Salon Panel] Salon panel not found at ${salonIndexPath}. Please build and deploy the salon frontend.`);
  
  // Handle all case variations with error message
  const handleSalonPanelError = function (req, res) {
    res.status(404).send(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Salon Panel Not Found</title>
          <style>
            body { font-family: Arial, sans-serif; padding: 50px; text-align: center; background: #f5f5f5; }
            .container { max-width: 600px; margin: 0 auto; background: white; padding: 30px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
            h1 { color: #e74c3c; }
            code { background: #f4f4f4; padding: 2px 6px; border-radius: 3px; font-family: monospace; }
            pre { background: #f4f4f4; padding: 15px; border-radius: 5px; text-align: left; overflow-x: auto; }
          </style>
        </head>
        <body>
          <div class="container">
            <h1>Salon Panel Not Configured</h1>
            <p>The salon panel frontend has not been built and deployed.</p>
            <p><strong>Expected location:</strong> <code>${salonIndexPath}</code></p>
            <p>To fix this, run the following commands on your server:</p>
            <pre>cd /home/admin/salon
npm install
npm run build
mkdir -p ${salonPath}
cp -r build/* ${salonPath}/</pre>
            <p>Or use the installation script which should handle this automatically.</p>
          </div>
        </body>
      </html>
    `);
  };
  
  app.get("/salonpanel/*", handleSalonPanelError);
  app.get("/salonPanel/*", handleSalonPanelError);
  app.get("/SalonPanel/*", handleSalonPanelError);
}



app.use(function partneroPublicHtmlMiddleware(req, res, next) {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const pathname = req.path || "/";
  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/stripe/") ||
    pathname.startsWith("/salonpanel") ||
    pathname.startsWith("/SalonPanel") ||
    pathname.startsWith("/blogadmin") ||
    pathname.startsWith("/admin") ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/.well-known/")
  ) {
    return next();
  }
  const ext = path.extname(pathname);
  if (ext && ext !== ".html") return next();
  let rel = pathname === "/" ? "index.html" : pathname.replace(/^\//, "");
  if (rel.endsWith("/")) rel += "index.html";
  const candidates = rel.endsWith(".html")
    ? [rel]
    : [`${rel}.html`, path.join(rel, "index.html")];
  const root = path.resolve(salonportalPath);
  for (const c of candidates) {
    const full = path.resolve(root, c);
    if (!full.startsWith(root)) continue;
    if (fs.existsSync(full) && /\.html$/i.test(full)) {
      return sendPublicHtml(res, full);
    }
  }
  return next();
});

// Serve static files for salonportal at root path (main page) - MUST BE LAST
app.use("/", express.static(salonportalPath));
// Direct route for salonportal as main page - MUST BE LAST
app.get("/", function (req, res) {
  sendPublicHtml(res, path.join(salonportalPath, "index.html"));
});

// Final API-friendly 404 (avoid Express HTML "Cannot GET" for panel clients)
app.use((req, res) => {
  const isApiClient = !!(
    req.headers.key ||
    req.headers.authorization ||
    req.path.startsWith("/api/") ||
    (req.headers.accept || "").includes("application/json")
  );
  if (isApiClient) {
    return res.status(404).json({
      status: false,
      message: `API route not found: ${req.method} ${req.path}`,
    });
  }
  return res.status(404).type("text").send("Not found");
});

app.listen(port, () => {
  console.log(`magic happen on ${port}`);
  const partneroBoot = require("./services/partnero.service");
  if (partneroBoot.hasApiKey()) {
    console.log("[Partnero] ✓ PARTNERO_API_KEY set (signups + commissions API)");
  } else {
    console.warn(
      "[Partnero] ⚠ PARTNERO_API_KEY missing — clicks only unless Stripe Checkout client_reference_id is set"
    );
  }
  if (String(process.env.STRIPE_SUBSCRIPTION_WEBHOOK_SECRET || "").trim()) {
    console.log("[Stripe] ✓ STRIPE_SUBSCRIPTION_WEBHOOK_SECRET set (/stripe/subscription/webhook)");
  } else {
    console.warn(
      "[Stripe] ⚠ STRIPE_SUBSCRIPTION_WEBHOOK_SECRET missing — Stripe test/live webhooks get HTTP 500"
    );
  }
  
  // Check SMS/Twilio configuration on startup
  if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) {
    console.log("[SMS Service] ✓ Twilio SMS service is configured and ready");
    console.log(`[SMS Service] Phone Number: ${process.env.TWILIO_PHONE_NUMBER}`);
  } else {
    console.warn("[SMS Service] ⚠ WARNING: Twilio SMS service is NOT configured");
    console.warn("[SMS Service] SMS reminders will not be sent. Please configure:");
    console.warn("[SMS Service]   - TWILIO_ACCOUNT_SID");
    console.warn("[SMS Service]   - TWILIO_AUTH_TOKEN");
    console.warn("[SMS Service]   - TWILIO_PHONE_NUMBER");
  }
  
  // Check Gemini AI configuration on startup (same pattern as Twilio)
  if (process.env.GEMINI_API_KEY) {
    console.log("[AI Service] ✓ Gemini API is configured and ready");
  } else {
    console.warn("[AI Service] ⚠ WARNING: Gemini API is NOT configured");
    console.warn("[AI Service] AI concierge features will not work. Please configure:");
    console.warn("[AI Service]   - GEMINI_API_KEY (get free key from https://aistudio.google.com/app/apikey)");
  }
  
  // Check Ollama (optional - only needed as fallback)
  if (process.env.OLLAMA_HOST) {
    console.log("[AI Service] ℹ Ollama is configured (optional fallback)");
  } else {
    console.log("[AI Service] ℹ Ollama not configured (optional - only needed if you want local AI fallback)");
  }
});
