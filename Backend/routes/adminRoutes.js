const express = require("express");
const User = require("../models/user");
const LiveShare = require("../models/liveShare");

const { verifyToken, verifyAdmin } =
  require("../middleware/authMiddleware");

const router = express.Router();

// Get all registered users (Admin only)
router.get(
  "/users",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const users = await User.find().select("-password");

      res.status(200).json({
        message: "Users fetched successfully",
        totalUsers: users.length,
        users,
      });
    } catch (error) {
      console.error("Admin users error:", error);
      res.status(500).json({
        message: "Failed to fetch users",
      });
    }
  }
);

// Get only users who have explicitly started live location sharing.
// A stopped or expired session is never returned.
router.get(
  "/live-locations",
  verifyToken,
  verifyAdmin,
  async (req, res) => {
    try {
      const now = new Date();

      const shares = await LiveShare.find({
        status: "active",
        expiresAt: { $gt: now },
      })
        .populate("owner", "fullName email")
        .select("owner lastLocation expiresAt createdAt")
        .sort({ "lastLocation.recordedAt": -1 });

      const activeShares = shares
        .filter((share) => share.owner)
        .map((share) => ({
          shareId: share._id,
          user: {
            id: share.owner._id,
            fullName: share.owner.fullName,
            email: share.owner.email,
          },
          location: share.lastLocation || null,
          expiresAt: share.expiresAt,
          sharingStartedAt: share.createdAt,
        }));

      res.status(200).json({
        message: "Active shared locations fetched successfully",
        totalSharing: activeShares.length,
        activeShares,
      });
    } catch (error) {
      console.error("Admin live locations error:", error);
      res.status(500).json({
        message: "Failed to fetch active shared locations",
      });
    }
  }
);

module.exports = router;
