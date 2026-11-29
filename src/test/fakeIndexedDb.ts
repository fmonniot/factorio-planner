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
  /** Delay the result of `put` until this promise settles. */
  putGate?: Promise<void>
  /**
   * Make `open` fire `onblocked`. `true` never lets it succeed; `'later'` lets
   * it succeed afterwards, like the real thing once the other tabs close.
   */
  blocked?: boolean | 'later'
  /** Fail the request of this operation (`get`, `put` or `delete`) on this key. */
  failRequest?: (op: string, key: string) => boolean
}

type Handler = (() => void) | null | undefined
type ErrorHandler = ((event: { preventDefault(): void }) => void) | null | undefined

export function makeFakeIndexedDb(opts: FakeIndexedDbOptions = {}) {
  let version = opts.version ?? 0
  const records = new Map<string, unknown>(Object.entries(opts.records ?? {}).map(([k, v]) => [k, structuredClone(v)]))
  const log: string[] = []
  let closes = 0
  const later = (fn: () => void, gate?: Promise<void>) => { void (gate ?? Promise.resolve()).then(fn) }

  let outstanding = 0
  // Set while the upgrade transaction runs: a request error nobody prevents, or
  // an exception thrown by a callback, aborts the whole upgrade, as in a browser.
  let upgrading = false
  let upgradeAborted = false

  function request<T>(compute: () => T, gate?: Promise<void>, fails = false) {
    const req: { result: T | undefined; error: unknown; onsuccess?: Handler; onerror?: ErrorHandler } = { result: undefined, error: null }
    outstanding++
    later(() => {
      try {
        if (fails) {
          req.error = new Error('request failed')
          let prevented = false
          req.onerror?.({ preventDefault: () => { prevented = true } })
          if (!prevented && upgrading) upgradeAborted = true
        } else {
          req.result = compute()
          req.onsuccess?.()
        }
      } catch (err) {
        if (!upgrading) throw err
        upgradeAborted = true
      } finally { outstanding-- }
    }, gate)
    return req
  }
  const fails = (op: string, key: string) => opts.failRequest?.(op, key) ?? false

  function makeStore() {
    return {
      get: (key: string) => { log.push(`get:${key}`); return request(() => structuredClone(records.get(key)), opts.getGate, fails('get', key)) },
      getKey: (key: string) => { log.push(`getKey:${key}`); return request(() => (records.has(key) ? key : undefined)) },
      getAllKeys: () => { log.push('getAllKeys'); return request(() => [...records.keys()]) },
      put: (value: unknown, key: string) => {
        log.push(`put:${key}`)
        const fail = fails('put', key)
        if (!opts.failWrites && !fail) records.set(key, structuredClone(value))
        return request(() => key, opts.putGate, fail)
      },
      delete: (key: string) => {
        log.push(`delete:${key}`)
        const fail = fails('delete', key)
        if (!opts.failWrites && !fail) records.delete(key)
        return request(() => undefined, undefined, fail)
      },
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
        if (opts.blocked) {
          req.onblocked?.()
          if (opts.blocked !== 'later') return
        }
        const db = makeDb()
        req.result = db
        const target = wanted ?? 1
        if (target > version) {
          const oldVersion = version
          let created = oldVersion > 0
          db.objectStoreNames = { contains: () => created }
          db.createObjectStore = () => { created = true; return makeStore() }
          req.transaction = { objectStore: makeStore }
          const before = new Map(records)
          upgrading = true
          upgradeAborted = false
          try { req.onupgradeneeded?.({ oldVersion }) } catch { upgradeAborted = true }
          // Requests the upgrade handler queued run before the open reports success.
          const finish = () => {
            if (outstanding > 0) { setTimeout(finish, 0); return }
            upgrading = false
            if (upgradeAborted) {
              records.clear()
              for (const [k, v] of before) records.set(k, v)
              req.error = new Error('upgrade aborted')
              req.onerror?.()
              return
            }
            version = target
            req.onsuccess?.()
          }
          later(() => later(finish))
          return
        }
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
