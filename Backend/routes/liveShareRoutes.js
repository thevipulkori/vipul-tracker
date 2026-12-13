const express = require("express");
const crypto = require("crypto");
const mongoose = require("mongoose");

const LiveShare = require("../models/liveShare");
const { verifyToken } = require("../middleware/authMiddleware");

const router = express.Router();

function hashShareToken(token) {
  return crypto
    .createHash("sha256")
    .update(token)
    .digest("hex");
}

// START LIVE SHARING
router.post("/start", verifyToken, async (req, res) => {
  try {
    const requestedMinutes =
      req.body.expiresInMinutes === undefined
        ? 60
        : Number(req.body.expiresInMinutes);

    if (
      !Number.isInteger(requestedMinutes) ||
      requestedMinutes < 5 ||
      requestedMinutes > 1440
    ) {
      return res.status(400).json({
        message: "Sharing duration must be between 5 and 1440 minutes.",
      });
    }

    // Stop any previous active sharing sessions for this owner
    await LiveShare.updateMany(
      {
        owner: req.user._id,
        status: "active",
      },
      {
        $set: { status: "stopped" },
      }
    );

    // Generate a private random sharing token
    const shareToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashShareToken(shareToken);

    const expiresAt = new Date(
      Date.now() + requestedMinutes * 60 * 1000
    );

    const share = await LiveShare.create({
      owner: req.user._id,
      tokenHash,
      status: "active",
      expiresAt,
    });

    // Return the original secret token only once
    res.status(201).json({
      message: "Live sharing started successfully.",
      shareId: share._id,
      shareToken,
      expiresAt,
    });
  } catch (error) {
    console.error("Start live sharing error:", error);

    res.status(500).json({
      message: "Unable to start live sharing.",
    });
  }
});

// UPDATE OWNER'S LIVE LOCATION
router.post("/:id/location", verifyToken, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        message: "Invalid sharing session ID.",
      });
    }

    const {
      latitude,
      longitude,
      accuracy,
      speed,
    } = req.body;

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return res.status(400).json({
        message: "Valid GPS coordinates are required.",
      });
    }

    if (
      accuracy !== undefined &&
      (!Number.isFinite(accuracy) || accuracy < 0)
    ) {
      return res.status(400).json({
        message: "Invalid GPS accuracy.",
      });
    }

    if (
      speed !== undefined &&
      (!Number.isFinite(speed) || speed < 0)
    ) {
      return res.status(400).json({
        message: "Invalid GPS speed.",
      });
    }

    const share = await LiveShare.findOneAndUpdate(
      {
        _id: req.params.id,
        owner: req.user._id,
        status: "active",
        expiresAt: { $gt: new Date() },
      },
      {
        $set: {
          lastLocation: {
            latitude,
            longitude,
            accuracy: accuracy ?? null,
            speed: speed ?? null,
            recordedAt: new Date(),
          },
        },
      },
      { new: true, runValidators: true }
    );

    if (!share) {
      return res.status(404).json({
        message: "Sharing session not found, stopped, or expired.",
      });
    }

    // Notify connected viewers when Socket.IO is configured
    const io = req.app.get("io");

    if (io) {
      io.to(`live-share:${share.tokenHash}`).emit(
        "location-update",
        share.lastLocation
      );
    }

    res.json({
      message: "Live location updated.",
      recordedAt: share.lastLocation.recordedAt,
    });
  } catch (error) {
    console.error("Update live location error:", error);

    res.status(500).json({
      message: "Unable to update live location.",
    });
  }
});

// STOP LIVE SHARING
router.post("/:id/stop", verifyToken, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        message: "Invalid sharing session ID.",
      });
    }

    const share = await LiveShare.findOneAndUpdate(
      {
        _id: req.params.id,
        owner: req.user._id,
        status: "active",
      },
      {
        $set: { status: "stopped" },
      },
      { new: true }
    );

    if (!share) {
      return res.status(404).json({
        message: "Active sharing session not found.",
      });
    }

    const io = req.app.get("io");

    if (io) {
      io.to(`live-share:${share.tokenHash}`).emit(
        "sharing-stopped",
        { message: "The owner stopped sharing." }
      );
    }

    res.json({
      message: "Live sharing stopped successfully.",
    });
  } catch (error) {
    console.error("Stop live sharing error:", error);

    res.status(500).json({
      message: "Unable to stop live sharing.",
    });
  }
});

// PUBLIC VIEWER: GET THE LATEST SHARED LOCATION
router.get("/public/:token", async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");

    const token = req.params.token;

    if (!/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(404).json({
        message: "Sharing link is invalid or unavailable.",
      });
    }

    const tokenHash = hashShareToken(token);

    const share = await LiveShare.findOne({
      tokenHash,
      status: "active",
      expiresAt: { $gt: new Date() },
    }).select("lastLocation expiresAt");

    if (!share) {
      return res.status(404).json({
        message: "Sharing has stopped or the link has expired.",
      });
    }

    res.json({
      active: true,
      location: share.lastLocation || null,
      expiresAt: share.expiresAt,
    });
  } catch (error) {
    console.error("Public location error:", error);

    res.status(500).json({
      message: "Unable to retrieve shared location.",
    });
  }
});

module.exports = router;