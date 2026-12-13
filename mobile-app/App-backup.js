
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import * as Location from 'expo-location';

import {
  Map,
  Camera,
  UserLocation,
  GeoJSONSource,
  Layer,
} from '@maplibre/maplibre-react-native';

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_CENTER = [75.8577, 22.7196];

// Calculate distance between two GPS coordinates in metres.
function calculateDistance(lat1, lon1, lat2, lon2) {
  const toRadians = (value) => (value * Math.PI) / 180;
  const earthRadius = 6371000;

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) ** 2;

  return earthRadius * 2 * Math.atan2(
    Math.sqrt(a),
    Math.sqrt(1 - a)
  );
}

function formatDuration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  return [
    hours,
    minutes,
    secs,
  ].map((value) => String(value).padStart(2, '0')).join(':');
}

export default function App() {
  const cameraRef = useRef(null);
  const routePointsRef = useRef([]);

  const [location, setLocation] = useState(null);
  const [speed, setSpeed] = useState(0);
  const [distance, setDistance] = useState(0);
  const [routePoints, setRoutePoints] = useState([]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isTracking, setIsTracking] = useState(false);
  const [message, setMessage] = useState('Tracking is stopped');

  // Create GeoJSON for the route line.
  const routeGeoJSON = useMemo(() => ({
    type: 'FeatureCollection',
    features: routePoints.length >= 2
      ? [
          {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: routePoints,
            },
          },
        ]
      : [],
  }), [routePoints]);

  // GPS tracking.
  useEffect(() => {
    let subscription;

    const startWatching = async () => {
      if (!isTracking) return;

      try {
        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            timeInterval: 3000,
            distanceInterval: 1,
          },
          (newLocation) => {
            const coords = newLocation.coords;

            setLocation(coords);

            if (coords.speed != null && coords.speed >= 0) {
              setSpeed(coords.speed * 3.6);
            } else {
              setSpeed(0);
            }

            // Ignore inaccurate GPS readings for route calculation.
            if (
              coords.accuracy == null ||
              coords.accuracy > 50
            ) {
              return;
            }

            const newPoint = [
              coords.longitude,
              coords.latitude,
            ];

            cameraRef.current?.easeTo({
              center: newPoint,
              duration: 700,
            });

            const previousPoints = routePointsRef.current;

            // Save the first GPS point.
            if (previousPoints.length === 0) {
              const firstRoute = [newPoint];

              routePointsRef.current = firstRoute;
              setRoutePoints(firstRoute);
              setMessage('Live tracking is active');
              return;
            }

            const previousPoint =
              previousPoints[previousPoints.length - 1];

            const segmentDistance = calculateDistance(
              previousPoint[1],
              previousPoint[0],
              newPoint[1],
              newPoint[0]
            );

            // Ignore tiny GPS fluctuations and very large jumps.
            if (segmentDistance < 3 || segmentDistance > 500) {
              return;
            }

            const updatedRoute = [
              ...previousPoints,
              newPoint,
            ];

            routePointsRef.current = updatedRoute;
            setRoutePoints(updatedRoute);

            setDistance((previousDistance) =>
              previousDistance + segmentDistance / 1000
            );

            setMessage('Live tracking is active');
          }
        );
      } catch (error) {
        console.log('GPS error:', error);
        setMessage('Unable to start tracking');
        setIsTracking(false);
      }
    };

    startWatching();

    return () => {
      if (subscription) {
        subscription.remove();
      }
    };
  }, [isTracking]);

  // Trip timer.
  useEffect(() => {
    if (!isTracking) return;

    const timer = setInterval(() => {
      setElapsedSeconds((previous) => previous + 1);
    }, 1000);

    return () => clearInterval(timer);
  }, [isTracking]);

  const startTracking = async () => {
    try {
      const { status } =
        await Location.requestForegroundPermissionsAsync();

      if (status !== 'granted') {
        setMessage('Location permission denied');
        return;
      }

      // Reset previous trip data.
      routePointsRef.current = [];
      setRoutePoints([]);
      setDistance(0);
      setElapsedSeconds(0);
      setSpeed(0);

      setMessage('Starting live tracking...');
      setIsTracking(true);
    } catch (error) {
      console.log(error);
      setMessage('Permission error');
    }
  };

  const stopTracking = () => {
    setIsTracking(false);
    setSpeed(0);
    setMessage('Tracking is stopped');
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>VIPUL TRACKER</Text>
        <Text style={styles.subtitle}>Live GPS Tracking</Text>
      </View>

      <View style={styles.mapContainer}>
        <Map
          style={styles.map}
          mapStyle={MAP_STYLE}
        >
          <Camera
            ref={cameraRef}
            initialViewState={{
              center: DEFAULT_CENTER,
              zoom: 14,
            }}
          />

          <GeoJSONSource
            id="trip-route-source"
            data={routeGeoJSON}
          >
            <Layer
              id="trip-route-line"
              type="line"
              paint={{
                'line-color': '#1565C0',
                'line-width': 5,
                'line-opacity': 0.9,
              }}
            />
          </GeoJSONSource>

          <UserLocation
            animated
            accuracy
          />
        </Map>
      </View>

      <View style={styles.panel}>
        <Text style={styles.status}>{message}</Text>

        <View style={styles.statsRow}>
          <View style={styles.statBox}>
            <Text style={styles.statLabel}>DISTANCE</Text>
            <Text style={styles.statValue}>
              {distance.toFixed(3)}
            </Text>
            <Text style={styles.statUnit}>km</Text>
          </View>

          <View style={styles.statBox}>
            <Text style={styles.statLabel}>TRIP TIME</Text>
            <Text style={styles.timerValue}>
              {formatDuration(elapsedSeconds)}
            </Text>
            <Text style={styles.statUnit}>hh:mm:ss</Text>
          </View>
        </View>

        <View style={styles.speedBox}>
          <Text style={styles.speedLabel}>CURRENT SPEED</Text>
          <Text style={styles.speed}>
            {speed.toFixed(1)}
          </Text>
          <Text style={styles.unit}>km/h</Text>
        </View>

        <View style={styles.locationBox}>
          <Text style={styles.heading}>GPS INFORMATION</Text>

          <Text style={styles.info}>
            Latitude: {location
              ? location.latitude.toFixed(6)
              : '--'}
          </Text>

          <Text style={styles.info}>
            Longitude: {location
              ? location.longitude.toFixed(6)
              : '--'}
          </Text>

          <Text style={styles.info}>
            Accuracy: {location?.accuracy != null
              ? `${location.accuracy.toFixed(1)} metres`
              : '--'}
          </Text>
        </View>

        {!isTracking ? (
          <TouchableOpacity
            style={styles.startButton}
            onPress={startTracking}
          >
            <Text style={styles.buttonText}>
              START NEW TRIP
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.stopButton}
            onPress={stopTracking}
          >
            <Text style={styles.buttonText}>
              END TRIP
            </Text>
          </TouchableOpacity>
        )}

        <Text style={styles.footer}>
          Foreground GPS trip tracking
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#e8f5e9',
  },
  header: {
    paddingTop: 48,
    paddingBottom: 12,
    alignItems: 'center',
  },
  title: {
    fontSize: 25,
    fontWeight: 'bold',
    color: '#1b5e20',
  },
  subtitle: {
    fontSize: 15,
    marginTop: 4,
    color: '#333',
  },
  mapContainer: {
    flex: 1,
    marginHorizontal: 12,
    borderRadius: 16,
    overflow: 'hidden',
    minHeight: 180,
  },
  map: {
    flex: 1,
  },
  panel: {
    padding: 12,
  },
  status: {
    textAlign: 'center',
    color: '#1b5e20',
    fontSize: 13,
    marginBottom: 8,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  statBox: {
    flex: 1,
    backgroundColor: '#fff',
    padding: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  statLabel: {
    color: '#555',
    fontSize: 12,
    fontWeight: 'bold',
  },
  statValue: {
    fontSize: 25,
    color: '#1b5e20',
    fontWeight: 'bold',
    marginTop: 4,
  },
  timerValue: {
    fontSize: 21,
    color: '#1b5e20',
    fontWeight: 'bold',
    marginTop: 7,
  },
  statUnit: {
    fontSize: 12,
    color: '#666',
  },
  speedBox: {
    backgroundColor: '#1b5e20',
    padding: 10,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 9,
  },
  speedLabel: {
    color: '#fff',
    fontSize: 13,
  },
  speed: {
    color: '#fff',
    fontSize: 34,
    fontWeight: 'bold',
  },
  unit: {
    color: '#fff',
    fontSize: 14,
  },
  locationBox: {
    backgroundColor: '#fff',
    padding: 10,
    borderRadius: 12,
    marginTop: 9,
  },
  heading: {
    fontSize: 14,
    fontWeight: 'bold',
    marginBottom: 5,
    color: '#1b5e20',
  },
  info: {
    fontSize: 12,
    marginVertical: 2,
    color: '#333',
  },
  startButton: {
    backgroundColor: '#2e7d32',
    padding: 14,
    borderRadius: 12,
    marginTop: 9,
  },
  stopButton: {
    backgroundColor: '#c62828',
    padding: 14,
    borderRadius: 12,
    marginTop: 9,
  },
  buttonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 16,
    textAlign: 'center',
  },
  footer: {
    textAlign: 'center',
    color: '#666',
    fontSize: 11,
    marginTop: 6,
  },
});
