
const mongoose = require("mongoose");

const tripSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },

    deviceTripId: {
      type: String,
      required: true,
    },

    startedAt: {
      type: Date,
      required: true,
    },

    endedAt: {
      type: Date,
      required: true,
    },

    durationSeconds: {
      type: Number,
      default: 0,
    },

    distanceKm: {
      type: Number,
      default: 0,
    },

    routePoints: [
      {
        latitude: Number,
        longitude: Number,
        timestamp: Date,
        accuracy: Number,
        speed: Number,
      },
    ],

    stops: [
      {
        latitude: Number,
        longitude: Number,
        startedAt: Date,
        endedAt: Date,
        durationSeconds: Number,
        status: String,
      },
    ],
  },
  { timestamps: true }
);

tripSchema.index(
  { user: 1, deviceTripId: 1 },
  { unique: true }
);

module.exports = mongoose.model("Trip", tripSchema);
