import type { StoredCustomAsset, StoredTextureOverride } from '../types';

const DB_NAME = 'capybara-moto-webgpu-studio';
const DB_VERSION = 1;
const STORE_ASSETS = 'custom_assets';
const STORE_TEXTURES = 'texture_overrides';

/**
 * IndexedDB persistence layer for imported 3D models, transform overrides,
 * and 6-channel PBR texture replacements (bypasses localStorage size limits).
 */
export class StorageDB {
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB is not available in this environment'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_ASSETS)) {
          db.createObjectStore(STORE_ASSETS, { keyPath: 'slot' });
        }
        if (!db.objectStoreNames.contains(STORE_TEXTURES)) {
          db.createObjectStore(STORE_TEXTURES, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
    });

    return this.dbPromise;
  }

  public async saveCustomAsset(asset: StoredCustomAsset): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readwrite');
      tx.objectStore(STORE_ASSETS).put(asset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async getCustomAsset(slot: 'character' | 'vehicle'): Promise<StoredCustomAsset | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readonly');
      const req = tx.objectStore(STORE_ASSETS).get(slot);
      req.onsuccess = () => resolve((req.result as StoredCustomAsset | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  public async deleteCustomAsset(slot: 'character' | 'vehicle'): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readwrite');
      tx.objectStore(STORE_ASSETS).delete(slot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async listCustomAssets(): Promise<StoredCustomAsset[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_ASSETS, 'readonly');
      const req = tx.objectStore(STORE_ASSETS).getAll();
      req.onsuccess = () => resolve((req.result as StoredCustomAsset[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  public async saveTextureOverride(entry: StoredTextureOverride): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TEXTURES, 'readwrite');
      tx.objectStore(STORE_TEXTURES).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async getTextureOverride(key: string): Promise<StoredTextureOverride | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TEXTURES, 'readonly');
      const req = tx.objectStore(STORE_TEXTURES).get(key);
      req.onsuccess = () => resolve((req.result as StoredTextureOverride | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  public async listTextureOverrides(): Promise<StoredTextureOverride[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TEXTURES, 'readonly');
      const req = tx.objectStore(STORE_TEXTURES).getAll();
      req.onsuccess = () => resolve((req.result as StoredTextureOverride[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  public async deleteTextureOverride(key: string): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_TEXTURES, 'readwrite');
      tx.objectStore(STORE_TEXTURES).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async clearAll(): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_ASSETS, STORE_TEXTURES], 'readwrite');
      tx.objectStore(STORE_ASSETS).clear();
      tx.objectStore(STORE_TEXTURES).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
