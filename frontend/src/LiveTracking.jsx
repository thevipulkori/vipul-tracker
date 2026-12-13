
import { useState } from "react";
import { MapContainer, TileLayer, Marker, Popup } from "react-leaflet";
import "leaflet/dist/leaflet.css";

function LiveTracking() {
  const [sharing, setSharing] = useState(false);
  const [position, setPosition] = useState(null);
  const [message, setMessage] = useState("");

  const startSharing = () => {
    if (!navigator.geolocation) {
      setMessage("Your browser does not support location.");
      return;
    }

    setMessage("Requesting location permission...");

    navigator.geolocation.getCurrentPosition(
      (location) => {
        const newPosition = [
          location.coords.latitude,
          location.coords.longitude,
        ];

        setPosition(newPosition);
        setSharing(true);
        setMessage("Your location is available on this device.");
      },
      (error) => {
        setMessage(error.message || "Unable to access your location.");
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  };

  const stopSharing = () => {
    setSharing(false);
    setPosition(null);
    setMessage("Location sharing stopped.");
  };

  return (
    <section className="tracking-section">
      <h2>Live Location Tracking</h2>
      <p>Share your location only when you choose to.</p>

      <div className="tracking-controls">
        {!sharing ? (
          <button onClick={startSharing}>
            Start Location Sharing
          </button>
        ) : (
          <button onClick={stopSharing}>
            Stop Location Sharing
          </button>
        )}
      </div>

      {message && <p>{message}</p>}

      <div style={{ height: "450px", width: "100%", marginTop: "20px" }}>
        <MapContainer
          center={position || [22.7196, 75.8577]}
          zoom={position ? 16 : 12}
          style={{ height: "100%", width: "100%" }}
        >
          <TileLayer
            attribution='&copy; OpenStreetMap contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {position && (
            <Marker position={position}>
              <Popup>Your current location</Popup>
            </Marker>
          )}
        </MapContainer>
      </div>
    </section>
  );
}

export default LiveTracking;
