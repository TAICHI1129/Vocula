const DB_NAME = "vocula";
const DB_VERSION = 1;
let database;
function openDatabase() {
  if (database) return database;
  database = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      if (!db.objectStoreNames.contains("peers")) db.createObjectStore("peers", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return database;
}
export async function getOrCreateNodeId() {
  const db = await openDatabase();
  const existing = await new Promise((resolve, reject) => {
    const request = db.transaction("meta", "readonly").objectStore("meta").get("nodeId");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (existing) return existing;
  const id = crypto.randomUUID();
  await new Promise((resolve, reject) => {
    const tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").put(id, "nodeId");
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  return id;
}
export async function savePeer(peer) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("peers", "readwrite");
    tx.objectStore("peers").put({ ...peer, lastSeen: Date.now() });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}
export async function listPeers() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction("peers", "readonly").objectStore("peers").getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
