// A small hand-rolled IndexedDB for unit tests: one object store, out-of-line
// keys, the calls the upload store makes. Callbacks fire asynchronously, like
// the real thing. The real upgrade path is covered by the e2e specs.

export interface FakeIndexedDbOptions {
  /** Version the database already has; 0 or absent means no database yet. */
  version?: number
  /** Records the store already holds, by key. */
  records?: Record<string, unknown>
  /** Make every readwrite transaction fail with an error. */
  failWrites?: boolean
  /** Delay the result of `get` until this promise settles. */
  getGate?: Promise<void>
  /** Make `open` fire `onblocked` instead of succeeding. */
  blocked?: boolean
}

type Handler = (() => void) | null | undefined

export function makeFakeIndexedDb(opts: FakeIndexedDbOptions = {}) {
  let version = opts.version ?? 0
  const records = new Map<string, unknown>(Object.entries(opts.records ?? {}).map(([k, v]) => [k, structuredClone(v)]))
  const log: string[] = []
  let closes = 0
  const later = (fn: () => void, gate?: Promise<void>) => { void (gate ?? Promise.resolve()).then(fn) }

  let outstanding = 0

  function request<T>(compute: () => T, gate?: Promise<void>) {
    const req: { result: T | undefined; error: unknown; onsuccess?: Handler; onerror?: Handler } = { result: undefined, error: null }
    outstanding++
    later(() => { req.result = compute(); try { req.onsuccess?.() } finally { outstanding-- } }, gate)
    return req
  }

  function makeStore() {
    return {
      get: (key: string) => { log.push(`get:${key}`); return request(() => structuredClone(records.get(key)), opts.getGate) },
      getKey: (key: string) => { log.push(`getKey:${key}`); return request(() => (records.has(key) ? key : undefined)) },
      getAllKeys: () => { log.push('getAllKeys'); return request(() => [...records.keys()]) },
      put: (value: unknown, key: string) => { log.push(`put:${key}`); if (!opts.failWrites) records.set(key, structuredClone(value)); return request(() => key) },
      delete: (key: string) => { log.push(`delete:${key}`); if (!opts.failWrites) records.delete(key); return request(() => undefined) },
    }
  }

  function makeTx(mode: string) {
    const tx: { oncomplete?: Handler; onerror?: Handler; onabort?: Handler; error: unknown; objectStore: () => ReturnType<typeof makeStore> } = {
      error: null,
      objectStore: makeStore,
    }
    // Completes once every request has had its callback, including the ones those callbacks issued.
    const settle = () => {
      if (outstanding > 0) { setTimeout(settle, 0); return }
      if (mode === 'readwrite' && opts.failWrites) { tx.error = new Error('blocked'); tx.onerror?.() } else tx.oncomplete?.()
    }
    later(() => later(settle))
    return tx
  }

  function makeDb() {
    const db: Record<string, unknown> = {
      objectStoreNames: { contains: () => true },
      createObjectStore: () => makeStore(),
      transaction: (_name: string, mode: string = 'readonly') => makeTx(mode),
      close: () => { closes++ },
      onversionchange: null,
    }
    return db
  }

  const factory = {
    open: (_name: string, wanted?: number) => {
      const req: {
        result: unknown; error: unknown; transaction: unknown
        onsuccess?: Handler; onerror?: Handler; onblocked?: Handler
        onupgradeneeded?: ((event: { oldVersion: number }) => void) | null
      } = { result: null, error: null, transaction: null }
      later(() => {
        if (opts.blocked) { req.onblocked?.(); return }
        const db = makeDb()
        req.result = db
        const target = wanted ?? 1
        if (target > version) {
          const oldVersion = version
          let created = oldVersion > 0
          db.objectStoreNames = { contains: () => created }
          db.createObjectStore = () => { created = true; return makeStore() }
          req.transaction = { objectStore: makeStore }
          req.onupgradeneeded?.({ oldVersion })
          version = target
        }
        // Requests the upgrade handler queued run before the open reports success.
        later(() => later(() => req.onsuccess?.()))
      })
      return req
    },
  }

  return {
    factory,
    records,
    version: () => version,
    closes: () => closes,
    log,
  }
}
