const crypto = require("crypto");
const LiveShare = require("./models/liveShare");
const dns = require("dns");
dns.setServers(["8.8.8.8", "8.8.4.4"]);

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");

require("dotenv").config();

const authRoutes = require("./routes/authRoutes");
const adminRoutes = require("./routes/adminRoutes");
const tripRoutes = require("./routes/tripRoutes");
const liveShareRoutes = require("./routes/liveShareRoutes");
const app = express();
// Make Socket.IO available to API routes


// Allow the local Vite app and the deployed frontend URL.
const allowedOrigins = [
  "http://localhost:5173",
  process.env.FRONTEND_URL,
].filter(Boolean);

const corsOptions = {
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error("This frontend origin is not allowed by CORS."));
  },
};

// Create HTTP server
const server = http.createServer(app);

// Initialize Socket.IO
const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
  },
});
// Make Socket.IO available to API routes
app.set("io", io);

// Middleware
app.use(cors(corsOptions));

app.use(express.json());

// Existing routes
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/trips", tripRoutes);
app.use("/api/live-share", liveShareRoutes);

// Test route
// PUBLIC LIVE LOCATION VIEWER
app.get("/share/:token", (req, res) => {
  const token = req.params.token;

  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(404).send("Invalid sharing link.");
  }

  res.set("Cache-Control", "no-store");

  const safeToken = JSON.stringify(token);

  res.type("html").send(`<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>VIPUL TRACKER - Live Location</title>
  <link
    rel="stylesheet"
    href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
  />
  <style>
    body { margin: 0; font-family: Arial, sans-serif; }
    header { padding: 16px; background: #123456; color: white; }
    #map { height: 75vh; }
    #status { padding: 12px; }
  </style>
</head>
<body>
  <header>
    <h2>VIPUL TRACKER</h2>
    <p>Live location shared with permission</p>
  </header>

  <div id="status">Connecting to live location...</div>
  <div id="map"></div>

  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>

  <script>
    const shareToken = ${safeToken};

    const map = L.map('map').setView([22.7196, 75.8577], 13);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    let marker = null;
    let firstLocation = true;

    async function updateLocation() {
      try {
        const response = await fetch(
          '/api/live-share/public/' + shareToken,
          { cache: 'no-store' }
        );

        const result = await response.json();

        if (!response.ok || !result.active) {
          document.getElementById('status').textContent =
            'Sharing stopped or expired.';
          return;
        }

        if (!result.location) {
          document.getElementById('status').textContent =
            'Waiting for the first GPS location...';
          return;
        }

        const lat = Number(result.location.latitude);
        const lng = Number(result.location.longitude);

        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

        const position = [lat, lng];

        if (!marker) {
          marker = L.marker(position).addTo(map);
        } else {
          marker.setLatLng(position);
        }

        if (firstLocation) {
          map.setView(position, 16);
          firstLocation = false;
        }

        document.getElementById('status').textContent =
          'Live location updated: ' +
          new Date(result.location.recordedAt).toLocaleString();

      } catch (error) {
        document.getElementById('status').textContent =
          'Unable to connect to live location.';
      }
    }

    updateLocation();
    setInterval(updateLocation, 5000);
  </script>
</body>
</html>`);
});
app.get("/", (req, res) => {
  res.send("Backend server is running successfully!");
});

// Socket.IO connection
// Secure Socket.IO live sharing
io.on("connection", (socket) => {
  console.log("User connected:", socket.id);

  socket.on("join-live-share", async (payload = {}) => {
    try {
      const shareToken = payload.shareToken;

      if (
        typeof shareToken !== "string" ||
        !/^[a-f0-9]{64}$/i.test(shareToken)
      ) {
        socket.emit("share-error", {
          message: "Invalid sharing link.",
        });
        return;
      }

      const tokenHash = crypto
        .createHash("sha256")
        .update(shareToken)
        .digest("hex");

      const share = await LiveShare.findOne({
        tokenHash,
        status: "active",
        expiresAt: { $gt: new Date() },
      }).select("tokenHash lastLocation expiresAt");

      if (!share) {
        socket.emit("share-error", {
          message: "Sharing has stopped or expired.",
        });
        return;
      }

      await socket.join(`live-share:${share.tokenHash}`);

      socket.emit("share-joined", {
        active: true,
        location: share.lastLocation || null,
        expiresAt: share.expiresAt,
      });
    } catch (error) {
      console.error("Live viewer error:", error);

      socket.emit("share-error", {
        message: "Unable to join live sharing.",
      });
    }
  });

  socket.on("disconnect", () => {
    console.log("User disconnected:", socket.id);
  });
});

// Connect MongoDB
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log("MongoDB connected successfully!");

    const PORT = process.env.PORT || 5000;

    server.listen(PORT, "0.0.0.0", () => {
      console.log(`Server running on port ${PORT}`);
      console.log("Socket.IO server is ready!");
    });
  })
  .catch((error) => {
    console.error("MongoDB connection failed:", error.message);
  });
