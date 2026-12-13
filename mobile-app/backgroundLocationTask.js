
import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import * as SQLite from 'expo-sqlite';

export const BACKGROUND_LOCATION_TASK = 'VIPUL_TRACKER_BACKGROUND_LOCATION';

async function saveLocations(locations) {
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

  for (const location of locations) {
    const { latitude, longitude, accuracy, speed } = location.coords;

    await db.runAsync(
      `INSERT INTO background_locations
       (latitude, longitude, accuracy, speed, recorded_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        latitude,
        longitude,
        accuracy ?? null,
        speed ?? null,
        location.timestamp,
      ]
    );
  }
}

TaskManager.defineTask(
  BACKGROUND_LOCATION_TASK,
  async ({ data, error }) => {
    if (error) {
      console.error('Background GPS error:', error);
      return;
    }

    const locations = data?.locations;

    if (!locations || locations.length === 0) {
      return;
    }

    try {
      await saveLocations(locations);
      console.log(
        `Background GPS: saved ${locations.length} location(s)`
      );
    } catch (err) {
      console.error('Could not save background GPS:', err);
    }
  }
);
