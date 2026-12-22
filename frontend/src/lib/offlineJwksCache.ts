import type { DBSchema, IDBPDatabase } from 'idb';
import { openDB } from 'idb';

interface JWKSEntry {
  keys: JsonWebKey[];
  fetchedAt: number;
  revokedKids: string[];
  revokedAt: Record<string, number>;
}

interface FormularyEntry {
  drugs: DrugFormulary[];
  fetchedAt: number;
}

interface DrugFormulary {
  id: string;
  name: string;
  generic_name: string;
  strength: string;
  form: string;
  category: string;
  bnf_code: string;
}

interface MutationEntry {
  id: string;
  type: 'create' | 'update' | 'delete';
  endpoint: string;
  payload: unknown;
  timestamp: number;
  retries: number;
}

interface OfflineDBSchema extends DBSchema {
  jwks: {
    key: string;
    value: JWKSEntry;
  };
  formulary: {
    key: string;
    value: FormularyEntry;
  };
  mutations: {
    key: string;
    value: MutationEntry;
    indexes: { 'by-timestamp': number };
  };
}

const DB_NAME = 'rural-vitals-offline';
const DB_VERSION = 1;
const JWKS_KEY = 'jwks-data';
const FORMULARY_KEY = 'formulary-data';

const JWKS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FORMULARY_TTL_MS = 30 * 24 * 60 * 60 * 1000;

let dbPromise: Promise<IDBPDatabase<OfflineDBSchema>> | null = null;

function getDB(): Promise<IDBPDatabase<OfflineDBSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<OfflineDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('jwks')) {
          db.createObjectStore('jwks');
        }
        if (!db.objectStoreNames.contains('formulary')) {
          db.createObjectStore('formulary');
        }
        if (!db.objectStoreNames.contains('mutations')) {
          const store = db.createObjectStore('mutations', { keyPath: 'id' });
          store.createIndex('by-timestamp', 'timestamp');
        }
      },
    });
  }
  return dbPromise;
}

export function mergeJwksRevocations(
  keys: JsonWebKey[],
  serverRevokedKids: string[] = [],
  existing?: Pick<JWKSEntry, 'revokedKids' | 'revokedAt'> | null,
): { revokedKids: string[]; revokedAt: Record<string, number> } {
  const revokedSet = new Set<string>([...(existing?.revokedKids ?? []), ...serverRevokedKids]);
  const revokedAt: Record<string, number> = { ...(existing?.revokedAt ?? {}) };

  for (const key of keys) {
    const meta = key as JsonWebKey & { kid?: string; status?: string; revoked_at?: string | null };
    if (meta.kid && meta.status === 'REVOKED') {
      revokedSet.add(meta.kid);
      if (meta.revoked_at) {
        const parsed = Date.parse(meta.revoked_at);
        if (Number.isFinite(parsed)) {
          revokedAt[meta.kid] = parsed;
        }
      }
    }
  }

  for (const kid of revokedSet) {
    if (revokedAt[kid] === undefined) {
      revokedAt[kid] = 0;
    }
  }

  return {
    revokedKids: [...revokedSet],
    revokedAt,
  };
}

export async function cacheJWKS(
  keys: JsonWebKey[],
  serverRevokedKids: string[] = [],
): Promise<void> {
  const db = await getDB();
  const existing = await db.get('jwks', JWKS_KEY);
  const { revokedKids, revokedAt } = mergeJwksRevocations(keys, serverRevokedKids, existing);

  await db.put('jwks', {
    keys,
    fetchedAt: Date.now(),
    revokedKids,
    revokedAt,
  }, JWKS_KEY);
}

export async function getCachedJWKS(): Promise<JWKSEntry | null> {
  const db = await getDB();
  const entry = await db.get('jwks', JWKS_KEY);
  if (!entry) return null;

  if (Date.now() - entry.fetchedAt > JWKS_TTL_MS) {
    await db.delete('jwks', JWKS_KEY);
    return null;
  }
  return entry;
}

export async function addRevokedKid(kid: string, revokedAt: number = Date.now()): Promise<void> {
  const db = await getDB();
  const entry = await db.get('jwks', JWKS_KEY);
  if (!entry) return;

  if (!entry.revokedKids.includes(kid)) {
    entry.revokedKids.push(kid);
    entry.revokedAt[kid] = revokedAt;
    await db.put('jwks', entry, JWKS_KEY);
  }
}

export async function isKeyRevoked(kid: string): Promise<boolean> {
  const entry = await getCachedJWKS();
  return entry?.revokedKids.includes(kid) ?? false;
}

export async function cacheFormulary(drugs: DrugFormulary[]): Promise<void> {
  const db = await getDB();
  await db.put('formulary', {
    drugs,
    fetchedAt: Date.now(),
  }, FORMULARY_KEY);
}

export async function getCachedFormulary(): Promise<DrugFormulary[] | null> {
  const db = await getDB();
  const entry = await db.get('formulary', FORMULARY_KEY);
  if (!entry) return null;

  if (Date.now() - entry.fetchedAt > FORMULARY_TTL_MS) {
    await db.delete('formulary', FORMULARY_KEY);
    return null;
  }
  return entry.drugs;
}

export async function queueMutation(
  type: MutationEntry['type'],
  endpoint: string,
  payload: unknown
): Promise<string> {
  const db = await getDB();
  const id = crypto.randomUUID();
  await db.add('mutations', {
    id,
    type,
    endpoint,
    payload,
    timestamp: Date.now(),
    retries: 0,
  });
  return id;
}

export async function getPendingMutations(): Promise<MutationEntry[]> {
  const db = await getDB();
  return db.getAllFromIndex('mutations', 'by-timestamp');
}

export async function incrementMutationRetries(id: string): Promise<void> {
  const db = await getDB();
  const mutation = await db.get('mutations', id);
  if (mutation) {
    mutation.retries += 1;
    await db.put('mutations', mutation);
  }
}

export async function removeMutation(id: string): Promise<void> {
  const db = await getDB();
  await db.delete('mutations', id);
}

export async function clearAllCache(): Promise<void> {
  const db = await getDB();
  await db.clear('jwks');
  await db.clear('formulary');
  await db.clear('mutations');
}

export type { JWKSEntry, FormularyEntry, DrugFormulary, MutationEntry };