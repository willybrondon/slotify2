const express = require("express");
const route = express.Router();

const multer = require("multer");
const storage = require("../../middleware/multer");
const upload = multer({ storage });

const checkAccessWithSecretKey = require("../../middleware/checkAccess");

const salonController = require("../../controller/salon/salon.controller");
const claimController = require("../../controller/salon/claim.controller");
const subscriptionBillingController = require("../../controller/salon/subscriptionBilling.controller");
const accountDeletionController = require("../../controller/salon/accountDeletion.controller");
const salon = require("../../middleware/salon");

route.post("/login", checkAccessWithSecretKey(), salonController.login);

// Salon claim endpoint (public - no auth required for claiming)
route.post("/claim", claimController.claimSalon);

// Public self-registration (ads / 3-step join — no auth) + optional photos
route.post(
  "/self-register",
  upload.fields([
    { name: "salonImage", maxCount: 1 },
    { name: "expertImage", maxCount: 1 },
    { name: "image", maxCount: 1 },
  ]),
  claimController.selfRegister
);
route.post("/check-register", claimController.checkRegisterAvailability);

route.get("/profile", salon, checkAccessWithSecretKey(), salonController.profile);

route.patch("/update", salon, upload.fields([{ name: "image", maxCount: 10 }, { name: "mainImage" }, { name: "heroImage" }]), checkAccessWithSecretKey(), salonController.update);
route.patch("/serviceDetailCard", checkAccessWithSecretKey(), salon, salonController.updateServiceDetailCard);
route.get("/prepTemplates", checkAccessWithSecretKey(), salon, salonController.getPrepTemplates);

route.post("/updateSalonPassword", checkAccessWithSecretKey(), salon, salonController.updateSalonPassword);

route.put("/isActive", checkAccessWithSecretKey(), salon, salonController.isActive);

route.get("/salonTime", checkAccessWithSecretKey(), salon, salonController.getSalonTime);

route.patch("/updatePassword", checkAccessWithSecretKey(), salon, salonController.updatePassword);

route.get("/getCurrency", checkAccessWithSecretKey(), salon, salonController.getCurrency);

route.patch("/addServices", checkAccessWithSecretKey(), salon, salonController.addServices);

route.patch("/removeService", checkAccessWithSecretKey(), salon, salonController.removeService);

route.patch("/updateSalonTime", checkAccessWithSecretKey(), salon, salonController.updateSalonTime);

route.patch("/manageBreak", checkAccessWithSecretKey(), salon, salonController.manageBreak);

route.get("/fetchSalonWalletHistory", checkAccessWithSecretKey(), salon, salonController.fetchSalonWalletHistory);
route.post("/depositeToWallet", checkAccessWithSecretKey(), salon, salonController.depositeToWallet);
route.get("/walletHistory", checkAccessWithSecretKey(), salon, salonController.walletHistory);
route.get("/createStripeCheckoutSession", checkAccessWithSecretKey(), salon, salonController.createStripeCheckoutSession);
route.get("/handleStripePaymentSuccess", checkAccessWithSecretKey(), salon, salonController.handleStripePaymentSuccess);

// SaaS subscription (Price IDs from admin) + Partnero sales via webhook
route.get(
  "/subscription/status",
  checkAccessWithSecretKey(),
  salon,
  subscriptionBillingController.getSubscriptionStatus
);
route.post(
  "/subscription/checkout",
  checkAccessWithSecretKey(),
  salon,
  subscriptionBillingController.createCheckout
);
route.post(
  "/subscription/billing-portal",
  checkAccessWithSecretKey(),
  salon,
  subscriptionBillingController.createBillingPortal
);
route.get(
  "/account/deletion",
  checkAccessWithSecretKey(),
  salon,
  accountDeletionController.getStatus
);
route.post(
  "/account/deletion",
  checkAccessWithSecretKey(),
  salon,
  accountDeletionController.requestDeletion
);
route.post(
  "/subscription/cancel",
  checkAccessWithSecretKey(),
  salon,
  accountDeletionController.cancelSubscription
);
route.post(
  "/account/suspend",
  checkAccessWithSecretKey(),
  salon,
  accountDeletionController.suspendSalon
);
route.post(
  "/account/resume",
  checkAccessWithSecretKey(),
  salon,
  accountDeletionController.resumeSalon
);
route.get("/createMTNMomoPaymentRequest", checkAccessWithSecretKey(), salon, salonController.createMTNMomoPaymentRequest);
route.get("/checkMTNMomoPaymentStatus", checkAccessWithSecretKey(), salon, salonController.checkMTNMomoPaymentStatus);
route.post("/handleMTNMomoPaymentCallback", salonController.handleMTNMomoPaymentCallback);

module.exports = route;
