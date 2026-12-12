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

// seedIfEmpty() only runs once (when the store is empty), so a phone that
// already seeded an older data shape needs these patched up on every load,
// not just at first install. Two generations of schema to account for:
//  1. "perUnit" (oldest) -> renamed straight across to "perServing", which
//     has the same shape (calPerUnit/unitLabel -> calPerServing/servingLabel).
//  2. "perGram" ingredients missing proteinPerGram (shipped before protein
//     tracking existed) -> backfilled from a name-based estimate table.
const LEGACY_PROTEIN_PER_100G = {
  chickpeas: 7, potato: 2, yogurt: 3.5, onion: 1.1, coriander: 2.1,
  cheese: 25, bread: 9, avocado: 2, "protein powder": 70, milk: 3.4,
  mandarin: 0.8, "flavoured oats": 10, "rolled oats (quaker)": 13,
  "chia seeds": 17, "mixed fruit": 0.7, pasta: 13, mushroom: 3.1,
  broccoli: 2.8, "cooking oil": 0, tofu: 8, "basil paste / pesto": 4,
  tomato: 0.9, "bell pepper": 1, paneer: 18, "greek yogurt oikos pro": 15,
  roti: 8,
};

export async function migrateLegacyIngredients() {
  const ingredients = await getAll("ingredients");
  let migrated = 0;

  for (const ing of ingredients) {
    if (ing.calorieType === "perUnit") {
      await put("ingredients", {
        id: ing.id, name: ing.name, calorieType: "perServing",
        calPerServing: ing.calPerUnit ?? 0, proteinPerServing: 0,
        servingLabel: ing.unitLabel || "serving",
      });
      migrated++;
    } else if (ing.calorieType === "perGram" && ing.proteinPerGram == null) {
      const per100g = LEGACY_PROTEIN_PER_100G[ing.name.toLowerCase()] ?? 3;
      await put("ingredients", { ...ing, proteinPerGram: per100g / 100 });
      migrated++;
    }
  }
  return migrated;
}
