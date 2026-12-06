import { initializeApp, getApps, deleteApp } from "firebase/app";
import { getDatabase } from "firebase/database";

const STORAGE_KEY = "decksync.firebaseConfig";

const PLACEHOLDER_MARKERS = [
  "your_api_key",
  "your_project_id",
  "your_app_id",
  "example",
];

function isPlaceholder(value) {
  if (typeof value !== "string" || !value.trim()) return true;
  const lower = value.toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lower.includes(marker));
}

export function getEnvFirebaseConfig() {
  return {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "",
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "",
    databaseURL: import.meta.env.VITE_FIREBASE_DATABASE_URL || "",
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "",
    appId: import.meta.env.VITE_FIREBASE_APP_ID || "",
  };
}

export function getStoredFirebaseConfig() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function saveStoredFirebaseConfig(config) {
  try {
    if (!config) {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    }
    return true;
  } catch {
    return false;
  }
}

export function validateFirebaseConfig(config) {
  if (!config || typeof config !== "object") return false;
  if (isPlaceholder(config.apiKey) || isPlaceholder(config.databaseURL)) {
    return false;
  }
  try {
    const parsedUrl = new URL(config.databaseURL);
    return parsedUrl.protocol === "https:" || parsedUrl.protocol === "http:";
  } catch {
    return false;
  }
}

export function resolveFirebaseConfig() {
  const envCfg = getEnvFirebaseConfig();
  if (validateFirebaseConfig(envCfg)) {
    return { config: envCfg, source: "env" };
  }
  const storedCfg = getStoredFirebaseConfig();
  if (validateFirebaseConfig(storedCfg)) {
    return { config: storedCfg, source: "localStorage" };
  }
  return { config: null, source: "none" };
}

let cachedDb = null;
let cachedKey = null;
let lastInitError = null;

export function getFirebaseClient() {
  const { config, source } = resolveFirebaseConfig();
  if (!config) {
    return { db: null, source: "none", error: null };
  }

  const signature = `${config.projectId}|${config.databaseURL}|${config.apiKey}`;
  if (cachedDb && cachedKey === signature) {
    return { db: cachedDb, source, error: lastInitError };
  }

  try {
    const existing = getApps().find((app) => app.name === "decksync");
    if (existing) {
      deleteApp(existing).catch(() => {});
    }
    const app = initializeApp(config, "decksync");
    const db = getDatabase(app);
    cachedDb = db;
    cachedKey = signature;
    lastInitError = null;
    return { db, source, error: null };
  } catch (err) {
    lastInitError = err instanceof Error ? err.message : String(err);
    cachedDb = null;
    cachedKey = null;
    return { db: null, source, error: lastInitError };
  }
}

export function resetFirebaseClient() {
  cachedDb = null;
  cachedKey = null;
  lastInitError = null;
}
