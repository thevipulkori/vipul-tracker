
import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
} from 'react';

import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
    Share,
  Platform,
  Alert,
} from 'react-native';

import * as Location from 'expo-location';
import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import AuthScreen from './AuthScreen';
import {
  BACKGROUND_LOCATION_TASK,
} from './backgroundLocationTask';

import {
  Map,
  Camera,
  UserLocation,
  GeoJSONSource,
  Layer,
} from '@maplibre/maplibre-react-native';

const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const DEFAULT_CENTER = [75.8577, 22.7196];
// Backend connection for Android emulator
const API_BASE_URL = 'https://vipul-tracker-api.onrender.com/api';

// Secure login storage
const AUTH_TOKEN_KEY = 'vipul_tracker_auth_token';
const STOP_THRESHOLD_SECONDS = 120;
const LONG_STOP_SECONDS = 900;
const STOP_RADIUS_METRES = 40;
const GPS_MAX_ACCURACY = 50;
const GPS_STALE_SECONDS = 20;

const MIN_SPEED_DISTANCE_METRES = 5;
const MAX_REALISTIC_SPEED_KMH = 200;

function calculateDistance(lat1, lon1, lat2, lon2) {
  const toRadians = value => value * Math.PI / 180;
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

function formatDuration(seconds = 0) {
  const safe = Math.max(0, Math.floor(seconds));

  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  return [hours, minutes, secs]
    .map(value => String(value).padStart(2, '0'))
    .join(':');
}

function formatTime(timestamp) {
  if (!timestamp) return '--';

  return new Date(timestamp).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

// Local trip database
let tripDatabasePromise = null;

async function getTripDatabase() {
  if (!tripDatabasePromise) {
    tripDatabasePromise = (async () => {
      const db = await SQLite.openDatabaseAsync('vipul-tracker.db');

      await db.execAsync(`
        PRAGMA journal_mode = WAL;

        CREATE TABLE IF NOT EXISTS trips (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          started_at INTEGER NOT NULL,
          ended_at INTEGER NOT NULL,
          duration_seconds INTEGER NOT NULL,
          distance_km REAL NOT NULL,
          route_point_count INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS trip_points (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          trip_id INTEGER NOT NULL,
          point_index INTEGER NOT NULL,
          longitude REAL NOT NULL,
          latitude REAL NOT NULL,
          FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS trip_stops (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          trip_id INTEGER NOT NULL,
          stop_id TEXT NOT NULL,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          started_at INTEGER NOT NULL,
          ended_at INTEGER,
          duration_seconds INTEGER NOT NULL,
          status TEXT NOT NULL,
          FOREIGN KEY (trip_id) REFERENCES trips(id) ON DELETE CASCADE
        );
      `);

      return db;
    })().catch(error => {
      tripDatabasePromise = null;
      throw error;
    });
  }

  return tripDatabasePromise;
}

async function saveCompletedTrip({
  startedAt,
  endedAt,
  durationSeconds,
  distanceKm,
  routePoints,
  stops,
}) {
  const db = await getTripDatabase();
  let savedTripId = null;

  await db.withTransactionAsync(async () => {
    const result = await db.runAsync(
      `INSERT INTO trips
       (started_at, ended_at, duration_seconds, distance_km, route_point_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        startedAt,
        endedAt,
        durationSeconds,
        distanceKm,
        routePoints.length,
        Date.now(),
      ]
    );

    savedTripId = result.lastInsertRowId;

    for (let index = 0; index < routePoints.length; index += 1) {
      const point = routePoints[index];

      await db.runAsync(
        `INSERT INTO trip_points
         (trip_id, point_index, longitude, latitude)
         VALUES (?, ?, ?, ?)`,
        [savedTripId, index, point[0], point[1]]
      );
    }

    for (const stop of stops) {
      await db.runAsync(
        `INSERT INTO trip_stops
         (trip_id, stop_id, latitude, longitude, started_at, ended_at, duration_seconds, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          savedTripId,
          String(stop.id),
          stop.latitude,
          stop.longitude,
          stop.startedAt,
          stop.endedAt ?? null,
          stop.durationSeconds ?? 0,
          stop.status ?? 'completed',
        ]
      );
    }
  });

  return savedTripId;
}
// CLEAR OLD BACKGROUND GPS POINTS
async function clearBackgroundLocations() {
  const db = await SQLite.openDatabaseAsync('vipul-tracker.db');

  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS background_locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      accuracy REAL,
      speed REAL,
      recorded_at INTEGER NOT NULL
    );
  `);

  await db.runAsync('DELETE FROM background_locations');
}

// READ GPS POINTS RECORDED IN BACKGROUND
async function getBackgroundRoutePoints() {
  const db = await SQLite.openDatabaseAsync('vipul-tracker.db');

  const rows = await db.getAllAsync(`
    SELECT longitude, latitude
    FROM background_locations
    ORDER BY recorded_at ASC, id ASC
  `);

  return rows
    .map(row => [
      Number(row.longitude),
      Number(row.latitude),
    ])
    .filter(point =>
      Number.isFinite(point[0]) &&
      Number.isFinite(point[1])
    );
}
export default function App() {
  const cameraRef = useRef(null);
  const routePointsRef = useRef([]);

  const stopCandidateRef = useRef(null);
  const currentStopRef = useRef(null);
  const lastValidGpsAtRef = useRef(null);
  const lastLocationRef = useRef(null);
  const tripStartedAtRef = useRef(null);

  const [location, setLocation] = useState(null);
  const [speed, setSpeed] = useState(null);
  const [distance, setDistance] = useState(0);

  const [routePoints, setRoutePoints] = useState([]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [isTracking, setIsTracking] = useState(false);
  const [message, setMessage] = useState('Tracking is stopped');

  const [stops, setStops] = useState([]);
  const [currentStop, setCurrentStop] = useState(null);
  const [selectedStop, setSelectedStop] = useState(null);

  // GPS diagnostics
  const [gpsUpdateCount, setGpsUpdateCount] = useState(0);
  const [lastGpsTime, setLastGpsTime] = useState(null);
  const [gpsAge, setGpsAge] = useState(0);
  const [gpsAccuracy, setGpsAccuracy] = useState(null);
  const [candidateSeconds, setCandidateSeconds] = useState(0);

  const [coordinateChanges, setCoordinateChanges] = useState(0);
  const [lastCoordinateChange, setLastCoordinateChange] = useState(null);
  const [lastCoordinateDelta, setLastCoordinateDelta] = useState(0);
  const [speedSource, setSpeedSource] = useState('Waiting for GPS');

  const [backgroundTracking, setBackgroundTracking] = useState(false);

  // Trip history
 const [savedTrips, setSavedTrips] = useState([]);
const [historyLoading, setHistoryLoading] = useState(false);
const [historyVisible, setHistoryVisible] = useState(false);

// Selected saved trip
const [selectedSavedTrip, setSelectedSavedTrip] = useState(null);
const [selectedCloudTrip, setSelectedCloudTrip] = useState(null);
const [savedTripStops, setSavedTripStops] = useState([]);
const [savedTripLoading, setSavedTripLoading] = useState(false);
// Authentication state
const [authToken, setAuthToken] = useState(null);
// Cloud trips
const [cloudTrips, setCloudTrips] = useState([]);
const [tripsLoading, setTripsLoading] = useState(false);
const [showMyTrips, setShowMyTrips] = useState(false);
const [authLoading, setAuthLoading] = useState(true);
// LIVE LOCATION SHARING
const [liveShareId, setLiveShareId] = useState(null);
const [liveShareToken, setLiveShareToken] = useState(null);
const [liveShareExpiresAt, setLiveShareExpiresAt] = useState(null);
const [liveShareLoading, setLiveShareLoading] = useState(false);

const liveShareRef = useRef(null);
const lastShareUpdateAtRef = useRef(0);
// Restore login token when app opens
useEffect(() => {
  async function restoreLogin() {
    try {
      const savedToken = await SecureStore.getItemAsync(
        AUTH_TOKEN_KEY
      );

      if (savedToken) {
        setAuthToken(savedToken);
      }
    } catch (error) {
      console.log('Login restore error:', error);
    } finally {
      setAuthLoading(false);
    }
  }

  restoreLogin();
}, []);

// Save token after successful login
async function handleAuthenticated(token, user) {
  try {
    await SecureStore.setItemAsync(
      AUTH_TOKEN_KEY,
      token
    );

    setAuthToken(token);
    setMessage('Login successful. Welcome to VIPUL TRACKER!');
  } catch (error) {
    console.log('Token save error:', error);
    Alert.alert('Login error', 'Could not save your login session.');
  }
}
// START LIVE SHARING
const startLiveSharing = async () => {
  if (!authToken) {
    Alert.alert('Login required', 'Please login first.');
    return;
  }

  if (!isTracking) {
    Alert.alert(
      'Start tracking first',
      'Please start a trip before sharing your live location.'
    );
    return;
  }

  try {
    setLiveShareLoading(true);

    const response = await fetch(`${API_BASE_URL}/live-share/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        expiresInMinutes: 60,
      }),
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.message || 'Could not start sharing.');
    }

    liveShareRef.current = {
      id: result.shareId,
    };

    setLiveShareId(result.shareId);
    setLiveShareToken(result.shareToken);
    setLiveShareExpiresAt(result.expiresAt);
    lastShareUpdateAtRef.current = 0;

    setMessage('Live location sharing is active.');

    Alert.alert(
      'Sharing started',
      'Your live location sharing is active for up to 60 minutes. You can stop it at any time.'
    );
  } catch (error) {
    Alert.alert('Sharing error', error.message);
  } finally {
    setLiveShareLoading(false);
  }
};

// SEND LIVE GPS LOCATION TO BACKEND
const sendLiveShareLocation = async coords => {
  const session = liveShareRef.current;

  if (!session || !authToken || !coords) return;

  const now = Date.now();

  // Send location at most once every 5 seconds
  if (now - lastShareUpdateAtRef.current < 5000) return;

  lastShareUpdateAtRef.current = now;

  try {
    const response = await fetch(
      `${API_BASE_URL}/live-share/${session.id}/location`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          latitude: Number(coords.latitude),
          longitude: Number(coords.longitude),
          accuracy: Number.isFinite(coords.accuracy)
            ? coords.accuracy
            : undefined,
          speed: Number.isFinite(coords.speed) && coords.speed >= 0
            ? coords.speed * 3.6
            : undefined,
        }),
      }
    );

    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.message || 'Location update failed.');
    }
  } catch (error) {
    console.log('Live sharing location error:', error.message);
  }
};

// STOP LIVE SHARING
const stopLiveSharing = async () => {
  const session = liveShareRef.current;

  if (!session) return;

  try {
    setLiveShareLoading(true);

    const response = await fetch(
      `${API_BASE_URL}/live-share/${session.id}/stop`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
      }
    );
       // SHARE LIVE LOCATION LINK
const shareLiveLocation = async () => {
  if (!liveShareToken) {
    Alert.alert('No active sharing session', 'Start sharing first.');
    return;
  }

  const publicBaseUrl = API_BASE_URL.replace(/\/api\/?$/, '');

  const shareUrl = `${publicBaseUrl}/share/${liveShareToken}`;

  try {
    await Share.share({
      message: `Track my live location using VIPUL TRACKER:\n\n${shareUrl}\n\nThis link expires automatically.`,
    });
  } catch (error) {
    Alert.alert('Share error', error.message);
  }
};
    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.message || 'Could not stop sharing.');
    }

    liveShareRef.current = null;
    setLiveShareId(null);
    setLiveShareToken(null);
    setLiveShareExpiresAt(null);

    setMessage('Live location sharing stopped.');

    Alert.alert('Sharing stopped', 'Your live location is no longer shared.');
  } catch (error) {
    Alert.alert('Stop sharing error', error.message);
  } finally {
    setLiveShareLoading(false);
  }
};
// FETCH TRIPS FROM CLOUD
const fetchCloudTrips = async () => {
  if (!authToken) return;

  try {
    setTripsLoading(true);

    const response = await fetch(`${API_BASE_URL}/trips`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    });

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.message || 'Could not load trips.');
    }

    setCloudTrips(result.trips || []);
  } catch (error) {
    console.log('Fetch cloud trips error:', error);
    Alert.alert('My Trips', error.message || 'Could not load trips.');
  } finally {
    setTripsLoading(false);
  }
};
// OPEN A CLOUD TRIP ON THE MAP
const openCloudTrip = (trip) => {
  try {
    if (isTracking) {
      Alert.alert(
        'Tracking is active',
        'Please end your current trip first.'
      );
      return;
    }

    const cloudRoute = (trip.routePoints || []).map(point => [
      Number(point.longitude),
      Number(point.latitude),
    ]);

    setSelectedCloudTrip(trip);
    setSelectedSavedTrip(null);
    setSavedTripStops([]);
    setSelectedStop(null);

    setRoutePoints(cloudRoute);

    if (cloudRoute.length > 0) {
      const centerLongitude =
        cloudRoute.reduce((sum, point) => sum + point[0], 0) /
        cloudRoute.length;

      const centerLatitude =
        cloudRoute.reduce((sum, point) => sum + point[1], 0) /
        cloudRoute.length;

      setShowMyTrips(false);

      setTimeout(() => {
        cameraRef.current?.easeTo({
          center: [centerLongitude, centerLatitude],
          zoom: 14,
          duration: 1000,
        });
      }, 500);
    } else {
      setShowMyTrips(false);
    }

    setMessage('Viewing cloud trip.');
  } catch (error) {
    console.log('Open cloud trip error:', error);
    Alert.alert('Error', 'Could not open this cloud trip.');
  }
};
// DELETE ONE CLOUD TRIP
const deleteCloudTrip = (trip) => {
  Alert.alert(
    'Delete Cloud Trip?',
    `Are you sure you want to delete Trip #${trip.deviceTripId}?`,
    [
      {
        text: 'Cancel',
        style: 'cancel',
      },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            const response = await fetch(
              `${API_BASE_URL}/trips/${trip._id}`,
              {
                method: 'DELETE',
                headers: {
                  Authorization: `Bearer ${authToken}`,
                },
              }
            );

            const result = await response.json().catch(() => ({}));

            if (!response.ok) {
              throw new Error(
                result.message || 'Could not delete trip.'
              );
            }

            setCloudTrips(previous =>
              previous.filter(item => item._id !== trip._id)
            );

            if (selectedCloudTrip?._id === trip._id) {
              setSelectedCloudTrip(null);
              setRoutePoints([]);
              setShowMyTrips(true);
            }

            Alert.alert('Success', 'Cloud trip deleted successfully.');
          } catch (error) {
            Alert.alert('Delete failed', error.message);
          }
        },
      },
    ]
  );
};
// LOAD TRIPS WHEN MY TRIPS IS OPENED
useEffect(() => {
  if (showMyTrips && authToken) {
    fetchCloudTrips();
  }
}, [showMyTrips, authToken]);
// Logout
function handleLogout() {
  if (isTracking) {
    Alert.alert(
      'Trip is running',
      'Please end your trip before logging out.'
    );
    return;
  }

  Alert.alert(
    'Logout',
    'Are you sure you want to logout?',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Logout',
        style: 'destructive',
        onPress: async () => {
          try {
            await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
            setAuthToken(null);
            setMessage('You have logged out.');
          } catch (error) {
            console.log('Logout error:', error);
            Alert.alert('Error', 'Could not logout.');
          }
        },
      },
    ]
  );
}
  async function getSavedTrips() {
    const db = await getTripDatabase();

    return await db.getAllAsync(
      `SELECT * FROM trips ORDER BY started_at DESC`
    );
  }

  const loadTripHistory = async () => {
    try {
      setHistoryLoading(true);

      const trips = await getSavedTrips();
      setSavedTrips(trips);
    } catch (error) {
      console.error('Trip history error:', error);
      setMessage('Could not load trip history.');
    } finally {
      setHistoryLoading(false);
    }
  };

  async function deleteAllTrips() {
    Alert.alert(
      'Delete all trip history?',
      'This will permanently delete all saved trips from this device.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete All',
          style: 'destructive',
          onPress: async () => {
            try {
              const db = await getTripDatabase();

              await db.withTransactionAsync(async () => {
                await db.runAsync('DELETE FROM trip_points');
                await db.runAsync('DELETE FROM trip_stops');
                await db.runAsync('DELETE FROM trips');
              });

              setSavedTrips([]);
              setMessage('All trip history deleted successfully.');
            } catch (error) {
              console.error('Delete trip history error:', error);
              setMessage('Could not delete trip history.');
            }
          },
        },
      ]
    );
  }

 const openSavedTrip = async (trip) => {
  if (isTracking) {
    Alert.alert(
      'Tracking is active',
      'Please end your current trip before opening a saved trip.'
    );
    return;
  }

  try {
    setSavedTripLoading(true);

    const db = await getTripDatabase();

    const points = await db.getAllAsync(
      `SELECT longitude, latitude
       FROM trip_points
       WHERE trip_id = ?
       ORDER BY point_index ASC`,
      [trip.id]
    );

    const tripStops = await db.getAllAsync(
      `SELECT *
       FROM trip_stops
       WHERE trip_id = ?
       ORDER BY started_at ASC`,
      [trip.id]
    );

    const route = points.map(point => [
      Number(point.longitude),
      Number(point.latitude),
    ]);

    const formattedStops = tripStops.map(stop => ({
      id: String(stop.stop_id),
      latitude: Number(stop.latitude),
      longitude: Number(stop.longitude),
      startedAt: Number(stop.started_at),
      endedAt: stop.ended_at == null ? null : Number(stop.ended_at),
      durationSeconds: Number(stop.duration_seconds),
      status: stop.status,
    }));

    setSelectedSavedTrip(trip);
    setSavedTripStops(formattedStops);
    setSelectedStop(null);
    setRoutePoints(route);

    if (route.length > 0) {
      const centerLongitude =
        route.reduce((sum, point) => sum + point[0], 0) / route.length;

      const centerLatitude =
        route.reduce((sum, point) => sum + point[1], 0) / route.length;

      cameraRef.current?.easeTo({
        center: [centerLongitude, centerLatitude],
        zoom: 13,
        duration: 1000,
      });
    }

    setMessage('Viewing saved trip.');
  } catch (error) {
    console.error('Open saved trip error:', error);
    Alert.alert('Error', 'Could not open this saved trip.');
  } finally {
    setSavedTripLoading(false);
  }
};

const closeSavedTrip = () => {
  setSelectedSavedTrip(null);
  setSavedTripStops([]);
  setSelectedStop(null);
  setRoutePoints([]);
  setMessage('Saved trip closed.');
};

const allStops = useMemo(() => {
  if (selectedSavedTrip) {
    return savedTripStops;
  }

  if (selectedCloudTrip) {
    return (selectedCloudTrip.stops || []).map((stop, index) => ({
      id: String(stop._id || stop.id || index + 1),
      latitude: Number(stop.latitude),
      longitude: Number(stop.longitude),
      startedAt: new Date(stop.startedAt).getTime(),
      endedAt: stop.endedAt
        ? new Date(stop.endedAt).getTime()
        : null,
      durationSeconds: Number(stop.durationSeconds || 0),
      status: stop.status || 'completed',
    }));
  }

  return [...stops, ...(currentStop ? [currentStop] : [])];
}, [
  selectedSavedTrip,
  selectedCloudTrip,
  savedTripStops,
  stops,
  currentStop,
]);
  const routeGeoJSON = useMemo(() => ({
    type: 'FeatureCollection',
    features: routePoints.length >= 2
      ? [{
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: routePoints,
          },
        }]
      : [],
  }), [routePoints]);

  const stopGeoJSON = useMemo(() => ({
    type: 'FeatureCollection',
    features: allStops.map(stop => ({
      type: 'Feature',
      id: stop.id,
      properties: {
        stopId: stop.id,
        durationSeconds: stop.durationSeconds,
        status: stop.status,
      },
      geometry: {
        type: 'Point',
        coordinates: [stop.longitude, stop.latitude],
      },
    })),
  }), [allStops]);

  // Finish an active stop
  const finishStop = timestamp => {
    const activeStop = currentStopRef.current;

    if (!activeStop) return;

    const completedStop = {
      ...activeStop,
      endedAt: timestamp,
      durationSeconds: Math.max(
        0,
        Math.floor((timestamp - activeStop.startedAt) / 1000)
      ),
      status: 'completed',
    };

    setStops(previous => [...previous, completedStop]);

    currentStopRef.current = null;
    setCurrentStop(null);
    setSelectedStop(completedStop);
    setMessage('Movement detected. Stop completed.');
  };

  // Process foreground GPS readings
  const processLocation = coords => {
    if (!coords) return;

    const now = Date.now();

    const latitude = Number(coords.latitude);
    const longitude = Number(coords.longitude);

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      setMessage('Invalid GPS coordinates received.');
      return;
    }

    setLocation({
      latitude,
      longitude,
      accuracy: coords.accuracy,
      timestamp: coords.timestamp,
    });

    setGpsUpdateCount(previous => previous + 1);
    setLastGpsTime(now);
    setGpsAccuracy(coords.accuracy ?? null);

    if (
      coords.accuracy == null ||
      coords.accuracy > GPS_MAX_ACCURACY
    ) {
      setMessage('GPS signal is not accurate enough yet.');
      return;
    }
    // Send accurate GPS location to active sharing session
sendLiveShareLocation(coords);
    const previousLocation = lastLocationRef.current;

    let movementDistance = 0;
    let calculatedSpeed = null;

    if (previousLocation) {
      const timeDifference =
        (now - previousLocation.timestamp) / 1000;

      movementDistance = calculateDistance(
        previousLocation.latitude,
        previousLocation.longitude,
        latitude,
        longitude
      );

      if (
        movementDistance >= MIN_SPEED_DISTANCE_METRES &&
        timeDifference > 0
      ) {
        const calculated =
          (movementDistance / timeDifference) * 3.6;

        if (calculated <= MAX_REALISTIC_SPEED_KMH) {
          calculatedSpeed = calculated;
        }
      }

      if (movementDistance >= MIN_SPEED_DISTANCE_METRES) {
        setCoordinateChanges(previous => previous + 1);
        setLastCoordinateChange(now);
        setLastCoordinateDelta(movementDistance);
      }
    }

    const deviceSpeed =
      coords.speed != null &&
      Number.isFinite(coords.speed) &&
      coords.speed >= 0
        ? coords.speed * 3.6
        : null;

    let currentSpeed = null;

    if (deviceSpeed !== null) {
      currentSpeed = deviceSpeed;
      setSpeedSource('Device GPS');
    } else if (calculatedSpeed !== null) {
      currentSpeed = calculatedSpeed;
      setSpeedSource('Calculated from GPS');
    } else if (previousLocation) {
      currentSpeed = 0;
      setSpeedSource('GPS movement below 5 metres');
    } else {
      setSpeedSource('Waiting for movement');
    }

    setSpeed(currentSpeed);

    lastLocationRef.current = {
      latitude,
      longitude,
      timestamp: now,
    };

    lastValidGpsAtRef.current = now;

    // Stop detection
    const activeStop = currentStopRef.current;
    const candidate = stopCandidateRef.current;
    const anchor = activeStop || candidate;

    const distanceFromAnchor = anchor
      ? calculateDistance(
          anchor.latitude,
          anchor.longitude,
          latitude,
          longitude
        )
      : 0;

    const isMoving =
      anchor !== null &&
      distanceFromAnchor > STOP_RADIUS_METRES;

    if (isMoving) {
      if (activeStop) {
        finishStop(now);
      }

      stopCandidateRef.current = null;
      setCandidateSeconds(0);
      setMessage('Movement detected.');
    } else if (activeStop) {
      setMessage('Person is stopped.');
    } else if (!candidate) {
      stopCandidateRef.current = {
        latitude,
        longitude,
        startedAt: now,
      };

      setCandidateSeconds(0);
      setMessage('Stationary detected. Checking stop duration...');
    }

    // Update map camera
    const newPoint = [longitude, latitude];

    cameraRef.current?.easeTo({
      center: newPoint,
      duration: 500,
    });

    // Record route
    const previousPoints = routePointsRef.current;

    if (previousPoints.length === 0) {
      routePointsRef.current = [newPoint];
      setRoutePoints([newPoint]);
      return;
    }

    const previousPoint =
      previousPoints[previousPoints.length - 1];

    const segmentDistance = calculateDistance(
      previousPoint[1],
      previousPoint[0],
      latitude,
      longitude
    );

    if (segmentDistance < 3 || segmentDistance > 500) {
      return;
    }

    const updatedRoute = [...previousPoints, newPoint];

    routePointsRef.current = updatedRoute;
    setRoutePoints(updatedRoute);

    setDistance(previous => previous + segmentDistance / 1000);
  };

  // Start foreground GPS listener
  useEffect(() => {
    if (!isTracking) return;

    let cancelled = false;
    let subscription = null;

    const startGps = async () => {
      try {
        setMessage('Checking GPS services...');

        const servicesEnabled =
          await Location.hasServicesEnabledAsync();

        if (cancelled) return;

        if (!servicesEnabled) {
          setMessage('Please enable device location services.');
          return;
        }

        const permission =
          await Location.getForegroundPermissionsAsync();

        if (cancelled) return;

        if (permission.status !== 'granted') {
          setMessage('Location permission is not granted.');
          return;
        }

        setMessage('Starting live GPS updates...');

        try {
          const initialLocation =
            await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.High,
            });

          if (!cancelled) {
            processLocation(initialLocation.coords);
          }
        } catch (initialError) {
          console.log('Initial GPS reading:', initialError);
        }

        if (cancelled) return;

        const newSubscription =
          await Location.watchPositionAsync(
            {
              accuracy: Location.Accuracy.High,
              timeInterval: 2000,
              distanceInterval: 0,
            },
            newLocation => {
              if (!cancelled) {
                processLocation(newLocation.coords);
              }
            }
          );

        if (cancelled) {
          newSubscription.remove();
        } else {
          subscription = newSubscription;
          setMessage('Foreground and background GPS active.');
        }
      } catch (error) {
        console.log('GPS subscription error:', error);

        if (!cancelled) {
          setMessage(
            `GPS error: ${error.message || 'Unable to receive location'}`
          );
        }
      }
    };

    startGps();

    return () => {
      cancelled = true;

      if (subscription) {
        subscription.remove();
      }
    };
  }, [isTracking]);

  // Trip timer and stop detection timer
  useEffect(() => {
    if (!isTracking) return;

    const timer = setInterval(() => {
      const now = Date.now();

      setElapsedSeconds(previous => previous + 1);

      const lastGpsAt = lastValidGpsAtRef.current;

      const gpsIsFresh =
        lastGpsAt !== null &&
        now - lastGpsAt <= GPS_STALE_SECONDS * 1000;

      const candidate = stopCandidateRef.current;

      if (candidate) {
        const duration = Math.floor(
          (now - candidate.startedAt) / 1000
        );

        setCandidateSeconds(duration);

        if (
          duration >= STOP_THRESHOLD_SECONDS &&
          gpsIsFresh &&
          !currentStopRef.current
        ) {
          const detectedStop = {
            id: String(candidate.startedAt),
            latitude: candidate.latitude,
            longitude: candidate.longitude,
            startedAt: candidate.startedAt,
            endedAt: null,
            durationSeconds: duration,
            status: 'active',
          };

          currentStopRef.current = detectedStop;
          stopCandidateRef.current = null;

          setCurrentStop(detectedStop);
          setCandidateSeconds(0);
          setMessage('Stop detected successfully!');
        }
      }

      const activeStop = currentStopRef.current;

      if (activeStop) {
        const updatedStop = {
          ...activeStop,
          durationSeconds: Math.floor(
            (now - activeStop.startedAt) / 1000
          ),
        };

        currentStopRef.current = updatedStop;
        setCurrentStop(updatedStop);
      }

      if (!gpsIsFresh && !activeStop) {
        setMessage('GPS updates stopped. Waiting for GPS...');
      }

      setGpsAge(
        lastGpsAt
          ? Math.floor((now - lastGpsAt) / 1000)
          : 0
      );
    }, 1000);

    return () => clearInterval(timer);
  }, [isTracking]);

  // START TRIP
  const startTracking = async () => {
    try {
      setMessage('Requesting location permission...');

      const foregroundPermission =
        await Location.requestForegroundPermissionsAsync();

      if (foregroundPermission.status !== 'granted') {
        setMessage('Please grant foreground location permission.');
        return;
      }

      const servicesEnabled =
        await Location.hasServicesEnabledAsync();

      if (!servicesEnabled) {
        setMessage('Please enable GPS/location services.');
        return;
      }

      setMessage('Requesting background location permission...');

      const backgroundPermission =
        await Location.requestBackgroundPermissionsAsync();

      if (backgroundPermission.status !== 'granted') {
        setMessage(
          'Background permission not granted. Please enable Allow all the time in app settings.'
        );
        return;
      }

      setMessage('Starting background GPS service...');

      const alreadyStarted =
        await Location.hasStartedLocationUpdatesAsync(
          BACKGROUND_LOCATION_TASK
        );

      if (alreadyStarted) {
        await Location.stopLocationUpdatesAsync(
          BACKGROUND_LOCATION_TASK
        );
      }
      // Clear previous background GPS records
await clearBackgroundLocations();

      await Location.startLocationUpdatesAsync(
        BACKGROUND_LOCATION_TASK,
        {
          accuracy: Location.Accuracy.High,
          timeInterval: 5000,
          distanceInterval: 5,
          pausesUpdatesAutomatically: false,
          showsBackgroundLocationIndicator: true,

          ...(Platform.OS === 'android'
            ? {
                foregroundService: {
                  notificationTitle: 'VIPUL TRACKER is active',
                  notificationBody:
                    'Your trip location is being recorded.',
                  notificationColor: '#1b5e20',
                  killServiceOnDestroy: false,
                },
              }
            : {}),
        }
      );

      tripStartedAtRef.current = Date.now();
      routePointsRef.current = [];
      stopCandidateRef.current = null;
      currentStopRef.current = null;
      lastValidGpsAtRef.current = null;
      lastLocationRef.current = null;

      setRoutePoints([]);
      setStops([]);
      setCurrentStop(null);
      setSelectedStop(null);

      setLocation(null);
      setDistance(0);
      setElapsedSeconds(0);
      setSpeed(null);

      setGpsUpdateCount(0);
      setLastGpsTime(null);
      setGpsAge(0);
      setGpsAccuracy(null);
      setCandidateSeconds(0);

      setCoordinateChanges(0);
      setLastCoordinateChange(null);
      setLastCoordinateDelta(0);
      setSpeedSource('Waiting for GPS');

      setBackgroundTracking(true);
      setMessage('Background GPS service started successfully.');

      setIsTracking(true);
    } catch (error) {
      console.log('Start tracking error:', error);

      setBackgroundTracking(false);

      setMessage(
        `Unable to start tracking: ${error.message || 'Unknown error'}`
      );
    }
  };
// UPLOAD COMPLETED TRIP TO CLOUD
const syncTripToCloud = async ({
  deviceTripId,
  startedAt,
  endedAt,
  durationSeconds,
  distanceKm,
  routePoints,
  stops,
}) => {
  if (!authToken) {
    throw new Error('Please login before uploading trips.');
  }

  const tripData = {
    deviceTripId: String(deviceTripId),
    startedAt,
    endedAt,
    durationSeconds,
    distanceKm,

    // Convert local route coordinates into backend format
    routePoints: routePoints.map(point => ({
      longitude: point[0],
      latitude: point[1],
    })),

    // Convert stop information into backend format
    stops: stops.map(stop => ({
      latitude: stop.latitude,
      longitude: stop.longitude,
      startedAt: stop.startedAt,
      endedAt: stop.endedAt ?? null,
      durationSeconds: stop.durationSeconds ?? 0,
      status: stop.status ?? 'completed',
    })),
  };

  const response = await fetch(`${API_BASE_URL}/trips`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    },
    body: JSON.stringify(tripData),
  });

  const result = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      result.message || `Cloud upload failed (${response.status})`
    );
  }

  return result;
};
const stopTracking = async () => {
  try {
    setMessage('Stopping background GPS...');

    const isRunning =
      await Location.hasStartedLocationUpdatesAsync(
        BACKGROUND_LOCATION_TASK
      );

    if (isRunning) {
      await Location.stopLocationUpdatesAsync(
        BACKGROUND_LOCATION_TASK
      );
    }

    const now = Date.now();
    const startedAt = tripStartedAtRef.current || now;

    let finalStops = [...stops];

    if (currentStopRef.current) {
      const activeStop = currentStopRef.current;

      const completedStop = {
        ...activeStop,
        endedAt: now,
        durationSeconds: Math.max(
          0,
          Math.floor((now - activeStop.startedAt) / 1000)
        ),
        status: 'completed',
      };

      finalStops = [...finalStops, completedStop];
      currentStopRef.current = null;
      setCurrentStop(null);
    }

    // Read GPS points recorded in the background
const backgroundRoutePoints = await getBackgroundRoutePoints();

// Prefer background GPS route when it has enough points
const finalRoutePoints =
  backgroundRoutePoints.length >= 2
    ? backgroundRoutePoints
    : [...routePointsRef.current];
// Calculate total distance from GPS points
let finalDistanceMetres = 0;

for (let i = 1; i < finalRoutePoints.length; i++) {
  const previousPoint = finalRoutePoints[i - 1];
  const currentPoint = finalRoutePoints[i];

  const segmentDistance = calculateDistance(
    previousPoint[1],
    previousPoint[0],
    currentPoint[1],
    currentPoint[0]
  );

  if (segmentDistance >= 3 && segmentDistance <= 500) {
    finalDistanceMetres += segmentDistance;
  }
}

const finalDistanceKm = finalDistanceMetres / 1000;
  console.log('VIPUL TRACKER DISTANCE DEBUG', {
  backgroundPoints: backgroundRoutePoints.length,
  foregroundPoints: routePointsRef.current.length,
  selectedPoints: finalRoutePoints.length,
  firstFiveCoordinates: finalRoutePoints.slice(0, 5),
  calculatedMetres: finalDistanceMetres,
  calculatedKm: finalDistanceKm,
});
    const finalDurationSeconds = Math.max(
      0,
      Math.floor((now - startedAt) / 1000)
    );

    setStops(finalStops);

    stopCandidateRef.current = null;
    lastValidGpsAtRef.current = null;
    lastLocationRef.current = null;
    tripStartedAtRef.current = null;

    setCandidateSeconds(0);
    setIsTracking(false);
    setBackgroundTracking(false);
    setSpeed(null);
    setSpeedSource('Tracking stopped');

    // Save locally and then upload to cloud
    try {
      const savedTripId = await saveCompletedTrip({
        startedAt,
        endedAt: now,
        durationSeconds: finalDurationSeconds,
       distanceKm: finalDistanceKm,
        routePoints: finalRoutePoints,
        stops: finalStops,
      });

      setMessage(
        `Trip saved on this device. ID: ${savedTripId}. Uploading to cloud...`
      );

      try {
        await syncTripToCloud({
          deviceTripId: savedTripId,
          startedAt,
          endedAt: now,
          durationSeconds: finalDurationSeconds,
          distanceKm: finalDistanceKm,
          routePoints: finalRoutePoints,
          stops: finalStops,
        });

        setMessage(
          `Trip saved successfully on device and synced to cloud! Trip ID: ${savedTripId}`
        );
      } catch (cloudError) {
        console.log('Cloud upload error:', cloudError);

        setMessage(
          `Trip saved on this device, but cloud upload failed: ${
            cloudError.message || 'Unknown upload error'
          }`
        );
      }
    } catch (saveError) {
      console.log('Trip save error:', saveError);

      setMessage(
        `Trip ended, but local saving failed: ${
          saveError.message || 'Unknown database error'
        }`
      );
    }
  } catch (error) {
    console.log('Stop tracking error:', error);

    setMessage(
      `Could not stop background GPS: ${
        error.message || 'Unknown error'
      }`
    );
  }
};

  const selectStop = stop => {
    setSelectedStop(stop);

    cameraRef.current?.easeTo({
      center: [stop.longitude, stop.latitude],
      zoom: 16,
      duration: 700,
    });
  };

  const handleStopMarkerPress = event => {
    const features = event?.nativeEvent?.features || [];
    const feature = features[0];

    if (!feature) return;

    const stopId = String(feature.properties?.stopId);

    const selected = allStops.find(
      stop => stop.id === stopId
    );

    if (selected) {
      setSelectedStop(selected);
    }
  };
if (authLoading) {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>VIPUL TRACKER</Text>
      <Text>Checking your login...</Text>
    </View>
  );
}

if (!authToken) {
  return <AuthScreen onAuthenticated={handleAuthenticated} />;
}
// MY TRIPS SCREEN
if (showMyTrips) {
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>MY TRIPS</Text>
        <Text style={styles.subtitle}>Your cloud trip history</Text>
      </View>

      <TouchableOpacity
        style={styles.closeButton}
        onPress={() => setShowMyTrips(false)}
      >
        <Text style={styles.buttonText}>BACK TO MAP</Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.startButton}
        onPress={fetchCloudTrips}
        disabled={tripsLoading}
      >
        <Text style={styles.buttonText}>
          {tripsLoading ? 'LOADING...' : 'REFRESH TRIPS'}
        </Text>
      </TouchableOpacity>

      <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent}>
        <Text style={styles.heading}>
          TOTAL TRIPS: {cloudTrips.length}
        </Text>

        {cloudTrips.length === 0 ? (
          <Text style={styles.emptyText}>No cloud trips found.</Text>
        ) : (
 cloudTrips.map(trip => (
  <View key={trip._id}>
    <TouchableOpacity
      style={styles.historyItem}
      onPress={() => openCloudTrip(trip)}
      activeOpacity={0.7}
    >
      <Text style={styles.historyTitle}>
        Trip #{trip.deviceTripId}
      </Text>

      <Text style={styles.info}>
        Date: {new Date(trip.startedAt).toLocaleString('en-IN')}
      </Text>

      <Text style={styles.info}>
        Distance: {Number(trip.distanceKm || 0).toFixed(3)} km
      </Text>

      <Text style={styles.info}>
        Duration: {formatDuration(trip.durationSeconds || 0)}
      </Text>

      <Text style={styles.info}>
        GPS points: {trip.routePoints?.length || 0}
      </Text>

      <Text style={styles.info}>
        Stops: {trip.stops?.length || 0}
      </Text>

      <Text style={styles.info}>
        TAP TO VIEW ROUTE
      </Text>
    </TouchableOpacity>

    <TouchableOpacity
      style={styles.stopButton}
      onPress={() => deleteCloudTrip(trip)}
    >
      <Text style={styles.buttonText}>
        DELETE CLOUD TRIP
      </Text>
    </TouchableOpacity>
  </View>
))
        )}
      </ScrollView>

      <TouchableOpacity
        style={styles.closeButton}
        onPress={handleLogout}
      >
        <Text style={styles.buttonText}>LOGOUT</Text>
      </TouchableOpacity>
    </View>
  );
}
  return (
    <View style={styles.container}>
     <View style={styles.header}>
  <Text style={styles.title}>VIPUL TRACKER</Text>
  <Text style={styles.subtitle}>Live GPS Tracking</Text>

  <TouchableOpacity
    style={styles.myTripsButton}
    onPress={() => setShowMyTrips(true)}
  >
    <Text style={styles.myTripsButtonText}>MY TRIPS</Text>
  </TouchableOpacity>
</View>
{/* LIVE LOCATION SHARING CONTROLS */}
{!showMyTrips && (
  <View style={{ padding: 10, gap: 8 }}>

    {!liveShareId ? (
      <TouchableOpacity
        style={styles.startButton}
        onPress={startLiveSharing}
        disabled={liveShareLoading}
      >
        <Text style={styles.buttonText}>
          {liveShareLoading ? 'STARTING...' : 'START LIVE SHARING'}
        </Text>
      </TouchableOpacity>
    ) : (
      <>
        <Text style={styles.info}>
          LIVE LOCATION SHARING ACTIVE
        </Text>

        <Text style={styles.info}>
          Expires: {new Date(liveShareExpiresAt).toLocaleString('en-IN')}
        </Text>
        <TouchableOpacity
  style={styles.startButton}
  onPress={shareLiveLocation}
>
  <Text style={styles.buttonText}>
    SHARE LOCATION LINK
  </Text>
</TouchableOpacity>
        <TouchableOpacity
          style={styles.stopButton}
          onPress={stopLiveSharing}
          disabled={liveShareLoading}
        >
          <Text style={styles.buttonText}>
            {liveShareLoading ? 'STOPPING...' : 'STOP LIVE SHARING'}
          </Text>
        </TouchableOpacity>
      </>
    )}

  </View>
)}
{showMyTrips && (
  <View style={styles.container}>
    <View style={styles.header}>
      <Text style={styles.title}>MY TRIPS</Text>

      <TouchableOpacity
        onPress={() => setShowMyTrips(false)}
        style={styles.myTripsButton}
      >
        <Text style={styles.myTripsButtonText}>BACK TO MAP</Text>
      </TouchableOpacity>
    </View>

    {tripsLoading ? (
      <Text style={styles.status}>Loading your trips...</Text>
    ) : (
      <ScrollView style={styles.panel}>
        {cloudTrips.length === 0 ? (
          <Text style={styles.status}>No cloud trips found.</Text>
        ) : (
          cloudTrips.map((trip) => (
            <View key={trip._id} style={styles.locationBox}>
              <Text style={styles.heading}>
                Trip ID: {trip.deviceTripId}
              </Text>
              <Text style={styles.info}>
                Date: {new Date(trip.startedAt).toLocaleString()}
              </Text>
              <Text style={styles.info}>
                Distance: {Number(trip.distanceKm || 0).toFixed(3)} km
              </Text>
              <Text style={styles.info}>
                Duration: {formatDuration(trip.durationSeconds || 0)}
              </Text>
              <Text style={styles.info}>
                Stops: {trip.stops?.length || 0}
              </Text>
            </View>
          ))
        )}
      </ScrollView>
    )}
  </View>
)}
      <View style={styles.mapContainer}>
        <Map style={styles.map} mapStyle={MAP_STYLE}>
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

          <GeoJSONSource
            id="stop-marker-source"
            data={stopGeoJSON}
            onPress={handleStopMarkerPress}
            hitbox={{
              top: 20,
              bottom: 20,
              left: 20,
              right: 20,
            }}
          >
            <Layer
              id="stop-marker-circles"
              type="circle"
              paint={{
                'circle-radius': 10,
                'circle-color': [
                  'case',
                  [
                    '>=',
                    ['get', 'durationSeconds'],
                    LONG_STOP_SECONDS,
                  ],
                  '#d32f2f',
                  '#f57c00',
                ],
                'circle-stroke-width': 3,
                'circle-stroke-color': '#ffffff',
              }}
            />
          </GeoJSONSource>

          <UserLocation animated accuracy />
        </Map>
      </View>

      <ScrollView
        style={styles.panel}
        contentContainerStyle={styles.panelContent}
        showsVerticalScrollIndicator
      >
        <Text style={styles.status}>{message}</Text>

        <View style={styles.legend}>
          <Text style={styles.legendText}>🟢 Moving</Text>
          <Text style={styles.legendText}>🟠 Stopped</Text>
          <Text style={styles.legendText}>🔴 Long stop</Text>
        </View>

        {/* TRIP STATISTICS */}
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

        {/* SPEED */}
        <View style={styles.speedBox}>
          <Text style={styles.speedLabel}>CURRENT SPEED</Text>
          <Text style={styles.speed}>
            {speed !== null ? speed.toFixed(1) : '--'}
          </Text>
          <Text style={styles.unit}>km/h</Text>
          <Text style={styles.speedSource}>{speedSource}</Text>
        </View>

        {/* TRACKING STATUS */}
        <View style={styles.locationBox}>
          <Text style={styles.heading}>TRACKING STATUS</Text>

          <Text style={styles.info}>
            Foreground GPS: {isTracking ? 'Active' : 'Stopped'}
          </Text>

          <Text style={styles.info}>
            Background GPS: {backgroundTracking ? 'Active' : 'Stopped'}
          </Text>

          <Text style={styles.info}>
            Background storage: SQLite on this device
          </Text>
        </View>

        {/* CURRENT STOP */}
        {currentStop && (
          <View style={styles.currentStopBox}>
            <Text style={styles.currentStopTitle}>
              {currentStop.durationSeconds >= LONG_STOP_SECONDS
                ? '🔴 LONG STOP'
                : '🟠 CURRENT STOP'}
            </Text>

            <Text style={styles.currentStopDuration}>
              {formatDuration(currentStop.durationSeconds)}
            </Text>

            <Text style={styles.info}>
              Started: {formatTime(currentStop.startedAt)}
            </Text>

            <Text style={styles.info}>
              Location: {currentStop.latitude.toFixed(6)},{' '}
              {currentStop.longitude.toFixed(6)}
            </Text>
          </View>
        )}

        {/* GPS INFORMATION */}
        <View style={styles.locationBox}>
          <Text style={styles.heading}>GPS INFORMATION</Text>

          <Text style={styles.info}>
            Latitude: {location ? location.latitude.toFixed(6) : '--'}
          </Text>

          <Text style={styles.info}>
            Longitude: {location ? location.longitude.toFixed(6) : '--'}
          </Text>

          <Text style={styles.info}>
            Accuracy: {gpsAccuracy != null
              ? `${gpsAccuracy.toFixed(1)} metres`
              : '--'}
          </Text>

          <Text style={styles.info}>
            GPS updates received: {gpsUpdateCount}
          </Text>

          <Text style={styles.info}>
            Coordinate changes: {coordinateChanges}
          </Text>

          <Text style={styles.info}>
            Last coordinate change: {formatTime(lastCoordinateChange)}
          </Text>

          <Text style={styles.info}>
            Last movement delta: {lastCoordinateDelta.toFixed(1)} metres
          </Text>

          <Text style={styles.info}>
            Speed source: {speedSource}
          </Text>

          <Text style={styles.info}>
            Last GPS update: {formatTime(lastGpsTime)}
          </Text>

          <Text style={styles.info}>
            GPS age: {gpsAge} seconds
          </Text>

          <Text style={styles.info}>
            Stop candidate: {formatDuration(candidateSeconds)}
          </Text>
        </View>

        {/* TRIP STOP HISTORY */}
        {/* SELECTED CLOUD TRIP DETAILS */}
{selectedCloudTrip && (
  <View style={styles.selectedStopBox}>
    <Text style={styles.heading}>
      CLOUD TRIP DETAILS
    </Text>

    <Text style={styles.info}>
      Trip ID: {selectedCloudTrip.deviceTripId}
    </Text>

    <Text style={styles.info}>
      Started: {new Date(
        selectedCloudTrip.startedAt
      ).toLocaleString('en-IN')}
    </Text>

    <Text style={styles.info}>
      Ended: {new Date(
        selectedCloudTrip.endedAt
      ).toLocaleString('en-IN')}
    </Text>

    <Text style={styles.info}>
      Distance: {Number(
        selectedCloudTrip.distanceKm || 0
      ).toFixed(3)} km
    </Text>

    <Text style={styles.info}>
      Duration: {formatDuration(
        selectedCloudTrip.durationSeconds
      )}
    </Text>

    <Text style={styles.info}>
      GPS points: {selectedCloudTrip.routePoints?.length || 0}
    </Text>

    <Text style={styles.info}>
      Stops: {selectedCloudTrip.stops?.length || 0}
    </Text>

    <TouchableOpacity
      style={styles.closeButton}
      onPress={() => {
        setSelectedCloudTrip(null);
        setSelectedStop(null);
        setRoutePoints([]);
        setShowMyTrips(true);
      }}
    >
      <Text style={styles.buttonText}>
        BACK TO MY TRIPS
      </Text>
    </TouchableOpacity>
  </View>
)}

{/* SELECTED SAVED TRIP */}
{selectedSavedTrip && (
  <View style={styles.selectedStopBox}>
    <Text style={styles.heading}>
      SAVED TRIP DETAILS
    </Text>

    <Text style={styles.info}>
      Trip ID: {selectedSavedTrip.id}
    </Text>

    <Text style={styles.info}>
      Started: {new Date(
        selectedSavedTrip.started_at
      ).toLocaleString('en-IN')}
    </Text>

    <Text style={styles.info}>
      Ended: {new Date(
        selectedSavedTrip.ended_at
      ).toLocaleString('en-IN')}
    </Text>

    <Text style={styles.info}>
      Duration: {formatDuration(
        selectedSavedTrip.duration_seconds
      )}
    </Text>

    <Text style={styles.info}>
      Distance: {Number(
        selectedSavedTrip.distance_km
      ).toFixed(3)} km
    </Text>

    <Text style={styles.info}>
      Recorded GPS points: {selectedSavedTrip.route_point_count}
    </Text>

    <Text style={styles.info}>
      Recorded stops: {savedTripStops.length}
    </Text>

    <TouchableOpacity
      style={styles.closeButton}
      onPress={closeSavedTrip}
    >
      <Text style={styles.buttonText}>
        CLOSE SAVED TRIP
      </Text>
    </TouchableOpacity>
  </View>
)}

        <View style={styles.historyBox}>
          <Text style={styles.heading}>
            TRIP STOP HISTORY ({allStops.length})
          </Text>

          {allStops.length === 0 ? (
            <Text style={styles.emptyText}>
              No stops detected yet. Stops lasting 2 minutes
              or more will appear here.
            </Text>
          ) : (
            allStops.map((stop, index) => {
              const isLongStop =
                stop.durationSeconds >= LONG_STOP_SECONDS;

              return (
                <TouchableOpacity
                  key={stop.id}
                  style={styles.historyItem}
                  onPress={() => selectStop(stop)}
                >
                  <View style={styles.historyTopRow}>
                    <Text style={styles.historyTitle}>
                      {isLongStop ? '🔴' : '🟠'} Stop {index + 1}
                    </Text>

                    <Text style={styles.historyDuration}>
                      {formatDuration(stop.durationSeconds)}
                    </Text>
                  </View>

                  <Text style={styles.info}>
                    Started: {formatTime(stop.startedAt)}
                  </Text>

                  <Text style={styles.info}>
                    {stop.endedAt
                      ? `Ended: ${formatTime(stop.endedAt)}`
                      : 'Currently stopped'}
                  </Text>
                </TouchableOpacity>
              );
            })
          )}
        </View>

        {/* SELECTED STOP DETAILS */}
        {selectedStop && (
          <View style={styles.selectedStopBox}>
            <Text style={styles.heading}>SELECTED STOP DETAILS</Text>

            <Text style={styles.info}>
              Duration: {formatDuration(selectedStop.durationSeconds)}
            </Text>

            <Text style={styles.info}>
              Start: {formatTime(selectedStop.startedAt)}
            </Text>

            <Text style={styles.info}>
              End: {selectedStop.endedAt
                ? formatTime(selectedStop.endedAt)
                : 'Still stopped'}
            </Text>

            <Text style={styles.info}>
              Latitude: {selectedStop.latitude.toFixed(6)}
            </Text>

            <Text style={styles.info}>
              Longitude: {selectedStop.longitude.toFixed(6)}
            </Text>

            <TouchableOpacity
              style={styles.closeButton}
              onPress={() => setSelectedStop(null)}
            >
              <Text style={styles.buttonText}>CLOSE DETAILS</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* START OR END TRIP */}
        {!isTracking ? (
          <TouchableOpacity
            style={styles.startButton}
            onPress={startTracking}
          >
            <Text style={styles.buttonText}>START NEW TRIP</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.stopButton}
            onPress={stopTracking}
          >
            <Text style={styles.buttonText}>END TRIP</Text>
          </TouchableOpacity>
        )}

        {/* VIEW SAVED TRIPS */}
        <TouchableOpacity
          style={styles.startButton}
          onPress={async () => {
            await loadTripHistory();
            setHistoryVisible(true);
          }}
          disabled={historyLoading}
        >
          <Text style={styles.buttonText}>
            {historyLoading ? 'LOADING...' : 'VIEW TRIP HISTORY'}
          </Text>
        </TouchableOpacity>

        {/* SAVED TRIP HISTORY */}
        {historyVisible && (
          <View style={styles.historyBox}>
            <Text style={styles.historyTitle}>
              SAVED TRIPS ({savedTrips.length})
            </Text>

            {savedTrips.length > 0 && (
              <TouchableOpacity
                style={styles.stopButton}
                onPress={deleteAllTrips}
              >
                <Text style={styles.buttonText}>
                  DELETE ALL TRIPS
                </Text>
              </TouchableOpacity>
            )}

            {savedTrips.length === 0 ? (
              <Text style={styles.emptyText}>
                No saved trips found.
              </Text>
            ) : (

savedTrips.map(trip => (
  <TouchableOpacity
    key={String(trip.id)}
    style={styles.historyItem}
    onPress={() => openSavedTrip(trip)}
    disabled={savedTripLoading}
    activeOpacity={0.7}
  >
    <Text style={styles.info}>
      {new Date(trip.started_at).toLocaleString('en-IN')}
    </Text>

    <Text style={styles.info}>
      Duration: {formatDuration(trip.duration_seconds)}
    </Text>

    <Text style={styles.info}>
      Distance: {Number(trip.distance_km).toFixed(3)} km
    </Text>

    <Text style={styles.info}>
      GPS points: {trip.route_point_count}
    </Text>

    <Text style={styles.info}>
      TAP TO VIEW TRIP
    </Text>
  </TouchableOpacity>
))

            )}
          </View>
        )}

        <Text style={styles.footer}>
          Foreground + Background GPS • Automatic stop detection
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#e8f5e9',
  },

  header: {
    paddingTop: 42,
    paddingBottom: 14,
    alignItems: 'center',
  },

  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#1b5e20',
  },

  subtitle: {
    fontSize: 17,
    marginTop: 5,
    color: '#333',
  },

  mapContainer: {
    flex: 1,
    marginHorizontal: 12,
    borderRadius: 16,
    overflow: 'hidden',
    minHeight: 160,
  },

  map: {
    flex: 1,
  },

  panel: {
    maxHeight: 520,
    paddingHorizontal: 12,
  },

  panelContent: {
    paddingTop: 12,
    paddingBottom: 30,
  },

  status: {
    textAlign: 'center',
    color: '#14521b',
    fontSize: 17,
    marginBottom: 12,
    fontWeight: 'bold',
    lineHeight: 24,
  },

  legend: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    flexWrap: 'wrap',
    backgroundColor: '#fff',
    padding: 14,
    borderRadius: 12,
    marginBottom: 12,
  },

  legendText: {
    fontSize: 16,
    color: '#222',
    fontWeight: 'bold',
  },

  statsRow: {
    flexDirection: 'row',
    gap: 10,
  },

  statBox: {
    flex: 1,
    backgroundColor: '#fff',
    padding: 15,
    borderRadius: 12,
    alignItems: 'center',
  },

  statLabel: {
    color: '#333',
    fontSize: 16,
    fontWeight: 'bold',
  },

  statValue: {
    fontSize: 30,
    color: '#14521b',
    fontWeight: 'bold',
    marginTop: 6,
  },

  timerValue: {
    fontSize: 24,
    color: '#14521b',
    fontWeight: 'bold',
    marginTop: 8,
  },

  statUnit: {
    fontSize: 16,
    color: '#444',
    marginTop: 3,
  },

  speedBox: {
    backgroundColor: '#1b5e20',
    padding: 18,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 12,
  },

  speedLabel: {
    color: '#fff',
    fontSize: 17,
    fontWeight: 'bold',
  },

  speed: {
    color: '#fff',
    fontSize: 46,
    fontWeight: 'bold',
  },

  unit: {
    color: '#fff',
    fontSize: 18,
  },

  speedSource: {
    color: '#fff',
    fontSize: 15,
    marginTop: 7,
  },

  locationBox: {
    backgroundColor: '#fff',
    padding: 18,
    borderWidth: 1,
    borderColor: '#c8e6c9',
    borderRadius: 14,
    marginTop: 12,
  },

  heading: {
    fontSize: 21,
    fontWeight: 'bold',
    marginBottom: 12,
    color: '#14521b',
  },

  info: {
    fontSize: 18,
    marginVertical: 6,
    color: '#111',
    lineHeight: 27,
    fontWeight: '500',
  },

  currentStopBox: {
    backgroundColor: '#fff3e0',
    borderWidth: 1,
    borderColor: '#f57c00',
    padding: 17,
    borderRadius: 12,
    marginTop: 12,
  },

  currentStopTitle: {
    fontWeight: 'bold',
    color: '#e65100',
    fontSize: 20,
  },

  currentStopDuration: {
    fontSize: 32,
    fontWeight: 'bold',
    color: '#e65100',
    marginVertical: 8,
  },

  historyBox: {
    backgroundColor: '#fff',
    padding: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#c8e6c9',
    marginTop: 12,
  },

  emptyText: {
    color: '#333',
    fontSize: 17,
    lineHeight: 25,
  },

  historyItem: {
    padding: 14,
    backgroundColor: '#f1f8e9',
    borderRadius: 10,
    marginTop: 10,
  },

  historyTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 7,
  },

  historyTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#14521b',
    marginBottom: 10,
  },

  historyDuration: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#e65100',
  },

  selectedStopBox: {
    backgroundColor: '#fff',
    padding: 17,
    borderRadius: 14,
    marginTop: 12,
  },

  closeButton: {
    backgroundColor: '#555',
    padding: 15,
    minHeight: 54,
    justifyContent: 'center',
    borderRadius: 10,
    marginTop: 12,
  },

  startButton: {
    backgroundColor: '#2e7d32',
    padding: 17,
    minHeight: 58,
    justifyContent: 'center',
    borderRadius: 12,
    marginTop: 12,
  },

  stopButton: {
    backgroundColor: '#c62828',
    padding: 17,
    minHeight: 58,
    justifyContent: 'center',
    borderRadius: 12,
    marginTop: 12,
  },

  buttonText: {
    color: '#fff',
    fontWeight: 'bold',
    fontSize: 18,
    textAlign: 'center',
  },

  footer: {
    textAlign: 'center',
    color: '#444',
    fontSize: 14,
    marginTop: 14,
    marginBottom: 10,
  },
});
