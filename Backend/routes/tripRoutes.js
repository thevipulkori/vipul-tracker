
const express = require("express");
const mongoose = require("mongoose");
const Trip = require("../models/trip");
const { verifyToken } = require("../middleware/authMiddleware");

const router = express.Router();

// Save a trip to MongoDB
router.post("/", verifyToken, async (req, res) => {
  try {
    const {
      deviceTripId,
      startedAt,
      endedAt,
      durationSeconds,
      distanceKm,
      routePoints,
      stops,
    } = req.body;

    if (
      !deviceTripId ||
      !startedAt ||
      !endedAt ||
     !Number.isFinite(new Date(startedAt).getTime()) ||
     !Number.isFinite(new Date(endedAt).getTime())
    ) {
      return res.status(400).json({
        message: "Valid trip ID, start time and end time are required.",
      });
    }

    if (
      (routePoints && !Array.isArray(routePoints)) ||
      (stops && !Array.isArray(stops)) ||
      (routePoints && routePoints.length > 50000) ||
      (stops && stops.length > 5000)
    ) {
      return res.status(400).json({
        message: "Invalid or oversized trip data.",
      });
    }

    const trip = await Trip.findOneAndUpdate(
      {
        user: req.user._id,
        deviceTripId: String(deviceTripId),
      },
      {
        $set: {
          startedAt: new Date(startedAt),
          endedAt: new Date(endedAt),
          durationSeconds: Number(durationSeconds) || 0,
          distanceKm: Number(distanceKm) || 0,
          routePoints: routePoints || [],
          stops: stops || [],
        },
      },
      {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    res.status(200).json({
      message: "Trip saved to cloud successfully!",
      trip,
    });
  } catch (error) {
    console.error("Save trip error:", error);

    res.status(500).json({
      message: "Unable to save trip.",
    });
  }
});

// Get all trips belonging to the logged-in user
router.get("/", verifyToken, async (req, res) => {
  try {
    const trips = await Trip.find({
      user: req.user._id,
    }).sort({ startedAt: -1 });

    res.json({
      count: trips.length,
      trips,
    });
  } catch (error) {
    res.status(500).json({
      message: "Unable to fetch trips.",
    });
  }
});

// Get one trip belonging to the logged-in user
router.get("/:id", verifyToken, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        message: "Invalid trip ID.",
      });
    }

    const trip = await Trip.findOne({
      _id: req.params.id,
      user: req.user._id,
    });

    if (!trip) {
      return res.status(404).json({
        message: "Trip not found.",
      });
    }

    res.json({ trip });
  } catch (error) {
    res.status(500).json({
      message: "Unable to fetch trip.",
    });
  }
});
// DELETE ONE CLOUD TRIP
router.delete("/:id", verifyToken, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({
        message: "Invalid trip ID.",
      });
    }

    const deletedTrip = await Trip.findOneAndDelete({
      _id: req.params.id,
      user: req.user._id,
    });

    if (!deletedTrip) {
      return res.status(404).json({
        message: "Trip not found.",
      });
    }

    res.json({
      message: "Cloud trip deleted successfully.",
    });
  } catch (error) {
    console.error("Delete cloud trip error:", error);

    res.status(500).json({
      message: "Unable to delete cloud trip.",
    });
  }
});
module.exports = router;
