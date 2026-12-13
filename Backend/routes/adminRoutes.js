const express = require("express");
const User = require("../models/user");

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
        users: users,
      });
    } catch (error) {
      res.status(500).json({
        message: "Failed to fetch users",
      });
    }
  }
);

module.exports = router;