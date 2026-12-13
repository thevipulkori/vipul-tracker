const mongoose = require("mongoose");

const liveShareSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    tokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    status: {
      type: String,
      enum: ["active", "stopped", "expired"],
      default: "active",
      index: true,
    },

    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },

    lastLocation: {
      latitude: Number,
      longitude: Number,
      accuracy: Number,
      speed: Number,
      recordedAt: Date,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model("LiveShare", liveShareSchema);