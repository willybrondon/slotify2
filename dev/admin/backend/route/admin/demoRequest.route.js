const express = require("express");
const route = express.Router();
const demoRequestController = require("../../controller/admin/demoRequest.controller");

route.get("/", demoRequestController.list);
route.patch("/:id", demoRequestController.update);
route.post("/:id/invite", demoRequestController.sendInvite);

module.exports = route;
