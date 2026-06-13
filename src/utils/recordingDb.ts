/**
 * IndexedDB-backed store for finished recordings. Used as the shared,
 * cross-context home for recorded video blobs (offscreen document writes,
 * dashboard tab reads). In later phases the dashboard will read recording
 * metadata from the backend instead, but the raw blob lives here locally.
 */

const DB_NAME = "screenflow"
const DB_VERSION = 1
const STORE = "recordings"

export interface RecordingRecord {
  id: string
  title: string
  blob: Blob
  /** Duration in seconds. */
  duration: number
  /** Epoch milliseconds when the recording finished. */
  createdAt: number
  mimeType: string
  /** Cloudflare R2 public URL, set after successful upload. */
  cloudUrl?: string
  /** R2 object key — needed to delete the file from the bucket. */
  cloudKey?: string
  /** Whether the recording is publicly shared. false = deleted from R2. */
  isPublic?: boolean
  /** Neon DB recording ID — needed to call backend delete/patch endpoints. */
  serverId?: string
}

/** Metadata only — the blob is omitted so lists stay lightweight. */
export type RecordingMeta = Omit<RecordingRecord, "blob">

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: "id" })
        store.createIndex("createdAt", "createdAt")
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode)
        const request = run(transaction.objectStore(STORE))
        transaction.oncomplete = () => {
          db.close()
          resolve(request.result)
        }
        transaction.onerror = () => {
          db.close()
          reject(transaction.error)
        }
      })
  )
}

export function saveRecording(record: RecordingRecord): Promise<void> {
  return tx("readwrite", (store) => store.put(record)).then(() => undefined)
}

export async function listRecordings(): Promise<RecordingMeta[]> {
  const all = await tx<RecordingRecord[]>("readonly", (store) => store.getAll())
  return all
    .map(({ blob, ...meta }) => meta)
    .sort((a, b) => b.createdAt - a.createdAt)
}

export function getRecording(id: string): Promise<RecordingRecord | undefined> {
  return tx<RecordingRecord | undefined>("readonly", (store) => store.get(id))
}

export function deleteRecording(id: string): Promise<void> {
  return tx("readwrite", (store) => store.delete(id)).then(() => undefined)
}

export async function setCloudMeta(
  id: string,
  cloudUrl: string,
  cloudKey: string,
  serverId: string
): Promise<void> {
  const record = await getRecording(id)
  if (!record) return
  return tx("readwrite", (store) =>
    store.put({ ...record, cloudUrl, cloudKey, serverId, isPublic: true })
  ).then(() => undefined)
}

export async function setVisibility(id: string, isPublic: boolean): Promise<void> {
  const record = await getRecording(id)
  if (!record) return
  const update: RecordingRecord = { ...record, isPublic }
  if (!isPublic) {
    delete update.cloudUrl
    delete update.cloudKey
  }
  return tx("readwrite", (store) => store.put(update)).then(() => undefined)
}
