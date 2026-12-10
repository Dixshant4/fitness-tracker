const DB_NAME = "fitness-tracker-db";
const DB_VERSION = 1;

const STORES = {
  ingredients: { keyPath: "id" },
  mealTemplates: { keyPath: "id" },
  foodLogEntries: { keyPath: "id", indexes: [["date", "date"]] },
  exercises: { keyPath: "id" },
  workoutSplits: { keyPath: "id" },
  gymSessions: { keyPath: "id", indexes: [["date", "date"], ["splitId", "splitId"]] },
  settings: { keyPath: "key" },
};

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, config] of Object.entries(STORES)) {
        if (db.objectStoreNames.contains(name)) continue;
        const store = db.createObjectStore(name, { keyPath: config.keyPath });
        for (const [indexName, keyPath] of config.indexes || []) {
          store.createIndex(indexName, keyPath);
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(storeName, mode) {
  return openDB().then(
    (db) => new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      resolve(store);
      transaction.onerror = () => reject(transaction.error);
    })
  );
}

export async function getAll(storeName) {
  const store = await tx(storeName, "readonly");
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getByIndex(storeName, indexName, value) {
  const store = await tx(storeName, "readonly");
  return new Promise((resolve, reject) => {
    const req = store.index(indexName).getAll(value);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function get(storeName, key) {
  const store = await tx(storeName, "readonly");
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function put(storeName, value) {
  const store = await tx(storeName, "readwrite");
  return new Promise((resolve, reject) => {
    const req = store.put(value);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function remove(storeName, key) {
  const store = await tx(storeName, "readwrite");
  return new Promise((resolve, reject) => {
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function bulkPut(storeName, items) {
  if (!items || !items.length) return;
  const store = await tx(storeName, "readwrite");
  return new Promise((resolve, reject) => {
    let remaining = items.length;
    let settled = false;
    for (const item of items) {
      const req = store.put(item);
      req.onsuccess = () => {
        remaining -= 1;
        if (remaining === 0 && !settled) {
          settled = true;
          resolve();
        }
      };
      req.onerror = () => {
        if (!settled) {
          settled = true;
          reject(req.error);
        }
      };
    }
  });
}

export function newId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function todayISO() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export async function getSetting(key, fallback) {
  const row = await get("settings", key);
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  return put("settings", { key, value });
}

export async function seedIfEmpty() {
  const existing = await getAll("ingredients");
  if (existing.length > 0) return false;

  const res = await fetch("data/seed-data.json");
  const seed = await res.json();

  await bulkPut("ingredients", seed.ingredients);
  await bulkPut("mealTemplates", seed.mealTemplates);
  await bulkPut("foodLogEntries", seed.foodLogEntries);
  await bulkPut("workoutSplits", seed.workoutSplits);
  await bulkPut("exercises", seed.exercises);
  await bulkPut("gymSessions", seed.gymSessions);
  await setSetting("calorieGoal", seed.settings?.calorieGoal ?? 1900);
  return true;
}

// Earlier versions of this app stored some ingredients as "perUnit" (fixed
// calories per piece/slice/serving). The app moved to per-gram-only
// ingredients, so this patches up any such leftover records on an existing
// install - seedIfEmpty() only runs once (when the store is empty), so a
// phone that already seeded the old data would otherwise keep broken
// records forever.
const LEGACY_NUTRITION_PER_100G = {
  onion: 40, tomato: 18, "bell pepper": 20, broccoli: 34,
  cheese: 400, bread: 265, "protein powder": 380, milk: 60,
  mandarin: 47, "flavoured oats": 390, "rolled oats (quaker)": 389,
  "chia seeds": 486, "mixed fruit": 50, mushroom: 22, "cooking oil": 884,
  tofu: 76, "basil paste / pesto": 450, roti: 300, avocado: 160,
};

export async function migrateLegacyIngredients() {
  const ingredients = await getAll("ingredients");
  const legacy = ingredients.filter((i) => i.calorieType === "perUnit");
  if (!legacy.length) return 0;

  for (const ing of legacy) {
    const per100g = LEGACY_NUTRITION_PER_100G[ing.name.toLowerCase()] ?? 150;
    const migrated = { id: ing.id, name: ing.name, calorieType: "perGram", calPerGram: per100g / 100 };
    await put("ingredients", migrated);
  }
  return legacy.length;
}
