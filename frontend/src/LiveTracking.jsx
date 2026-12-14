import { useCallback, useEffect, useMemo, useState } from "react";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";

// Set VITE_API_BASE_URL in the frontend deployment environment.
// Example: https://your-backend-domain.com/api
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api";

const DEFAULT_CENTER = [22.7196, 75.8577];

function RecenterMap({ position }) {
  const map = useMap();

  useEffect(() => {
    if (position) {
      map.flyTo(position, 16, { duration: 0.7 });
    }
  }, [map, position]);

  return null;
}

function formatTime(value) {
  if (!value) return "No GPS update yet";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleString();
}

function LiveTracking() {
  const [shares, setShares] = useState([]);
  const [selectedShareId, setSelectedShareId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [lastRefresh, setLastRefresh] = useState(null);

  const fetchLiveLocations = useCallback(async () => {
    const token = localStorage.getItem("token");

    if (!token) {
      setError("Please log in again to view live locations.");
      setLoading(false);
      return;
    }

    try {
      const response = await fetch(`${API_BASE_URL}/admin/live-locations`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      });

      const data = await response.json();

      if (response.status === 401 || response.status === 403) {
        throw new Error(
          data.message || "You do not have permission to view live locations."
        );
      }

      if (!response.ok) {
        throw new Error(data.message || "Unable to load live locations.");
      }

      const activeShares = data.activeShares || [];
      setShares(activeShares);
      setLastRefresh(new Date());

      setSelectedShareId((currentId) => {
        if (activeShares.some((share) => share.shareId === currentId)) {
          return currentId;
        }
        return activeShares[0]?.shareId || "";
      });

      setError("");
    } catch (err) {
      setError(err.message || "Unable to connect to the server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLiveLocations();
    const intervalId = window.setInterval(fetchLiveLocations, 5000);
    return () => window.clearInterval(intervalId);
  }, [fetchLiveLocations]);

  const selectedShare = useMemo(
    () => shares.find((share) => share.shareId === selectedShareId),
    [shares, selectedShareId]
  );

  const selectedPosition =
    selectedShare?.location &&
    selectedShare.location.latitude != null &&
    selectedShare.location.longitude != null &&
    Number.isFinite(Number(selectedShare.location.latitude)) &&
    Number.isFinite(Number(selectedShare.location.longitude))
      ? [
          Number(selectedShare.location.latitude),
          Number(selectedShare.location.longitude),
        ]
      : null;

  return (
    <section className="tracking-section">
      <div className="tracking-heading">
        <div>
          <h2>Live User Locations</h2>
          <p>
            Only users who have actively enabled location sharing appear here.
            Location data refreshes every 5 seconds.
          </p>
        </div>
        <button type="button" onClick={fetchLiveLocations}>
          Refresh now
        </button>
      </div>

      <div className="tracking-summary">
        <strong>{shares.length}</strong>
        <span>users sharing location now</span>
        {lastRefresh && (
          <small>Last refreshed: {lastRefresh.toLocaleTimeString()}</small>
        )}
      </div>

      {error && <div className="dashboard-error">{error}</div>}
      {loading && <div className="dashboard-message">Loading shared locations...</div>}

      {!loading && !error && shares.length === 0 && (
        <div className="empty-state">
          <h3>No users are sharing their location right now</h3>
          <p>
            When a user starts live sharing in the VIPUL TRACKER mobile app,
            their location will appear here. If they stop sharing or their
            session expires, they will disappear from this list.
          </p>
        </div>
      )}

      {shares.length > 0 && (
        <div className="live-tracking-layout">
          <div className="live-user-list">
            <h3>Currently sharing</h3>
            {shares.map((share) => (
              <button
                type="button"
                key={share.shareId}
                className={`live-user-card ${selectedShareId === share.shareId ? "selected" : ""}`}
                onClick={() => setSelectedShareId(share.shareId)}
              >
                <span className="live-user-avatar">
                  {share.user.fullName?.charAt(0).toUpperCase() || "U"}
                </span>
                <span className="live-user-details">
                  <strong>{share.user.fullName}</strong>
                  <small>{share.user.email}</small>
                  <small>
                    GPS: {formatTime(share.location?.recordedAt)}
                  </small>
                </span>
                <span className="live-status-dot" aria-label="Sharing active" />
              </button>
            ))}
          </div>

          <div className="live-map-panel">
            {selectedShare && (
              <div className="selected-user-info">
                <strong>{selectedShare.user.fullName}</strong>
                <span>{selectedShare.user.email}</span>
                {selectedShare.location ? (
                  <>
                    <span>
                      Speed:{" "}
                      {selectedShare.location.speed != null &&
                      Number.isFinite(Number(selectedShare.location.speed))
                        ? `${(Number(selectedShare.location.speed) * 3.6).toFixed(1)} km/h`
                        : "Unavailable"}
                    </span>
                    <span>
                      GPS accuracy:{" "}
                      {selectedShare.location.accuracy != null &&
                      Number.isFinite(Number(selectedShare.location.accuracy))
                        ? `${Number(selectedShare.location.accuracy).toFixed(0)} m`
                        : "Unavailable"}
                    </span>
                    <span>
                      Last GPS update: {formatTime(selectedShare.location.recordedAt)}
                    </span>
                  </>
                ) : (
                  <span>Waiting for the user's first GPS update.</span>
                )}
              </div>
            )}

            <div className="admin-live-map">
              <MapContainer
                center={selectedPosition || DEFAULT_CENTER}
                zoom={selectedPosition ? 16 : 5}
                style={{ height: "100%", width: "100%" }}
              >
                <TileLayer
                  attribution='&copy; OpenStreetMap contributors'
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
                <RecenterMap position={selectedPosition} />

                {shares.map((share) => {
                  const location = share.location;
                  if (
                    !location ||
                    location.latitude == null ||
                    location.longitude == null ||
                    !Number.isFinite(Number(location.latitude)) ||
                    !Number.isFinite(Number(location.longitude))
                  ) {
                    return null;
                  }

                  return (
                    <Marker
                      key={share.shareId}
                      position={[
                        Number(location.latitude),
                        Number(location.longitude),
                      ]}
                      eventHandlers={{
                        click: () => setSelectedShareId(share.shareId),
                      }}
                    >
                      <Popup>
                        <strong>{share.user.fullName}</strong>
                        <br />
                        {share.user.email}
                        <br />
                        Updated: {formatTime(location.recordedAt)}
                      </Popup>
                    </Marker>
                  );
                })}
              </MapContainer>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default LiveTracking;
