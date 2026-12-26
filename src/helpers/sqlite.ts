import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { SQLITE_CACHE_TTL_SECONDS } from "../constants.js";
import { logWarn } from "./log.js";
import { runSubprocess } from "./subprocess.js";

interface CacheEntry {
  promise: Promise<unknown>;
  expiresAt: number | null;
  expirySource?: number;
  cancellable: Gio.Cancellable;
  waiters: number;
}

const cache = new Map<string, CacheEntry>();

// The helper installs a fail-closed, read-only syscall boundary before SQLite
// opens provider files. Unlike sidecar prechecks, it also covers cleanup races.
const PYTHON_SCRIPT = String.raw`
import ctypes, errno, json, os, platform, sqlite3, sys, urllib.parse

class Filter(ctypes.Structure):
    _fields_ = [("code", ctypes.c_ushort), ("jt", ctypes.c_ubyte),
                ("jf", ctypes.c_ubyte), ("k", ctypes.c_uint)]
class Program(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ushort), ("filters", ctypes.POINTER(Filter))]

machine = platform.machine()
if machine == "x86_64":
    arch, open_nr, openat_nr = 0xc000003e, 2, 257
    mutations = [85, 76, 77, 82, 83, 84, 86, 87, 88, 90, 91, 92, 93, 94,
                 132, 133, 188, 189, 190, 197, 198, 199, 258, 259, 260, 263,
                 264, 265, 266, 268, 280, 285, 316, 437, 452]
elif machine in ("aarch64", "arm64"):
    arch, open_nr, openat_nr = 0xc00000b7, None, 56
    mutations = [5, 6, 7, 14, 15, 16, 33, 34, 35, 36, 37, 38, 45, 46,
                 47, 49, 53, 54, 55, 88, 276, 437, 452]
else:
    raise RuntimeError("Read-only SQLite sandbox unavailable on this architecture")

ALLOW, DENY = 0x7fff0000, 0x50000 | errno.EACCES
rules = [(0x20, 0, 0, 4), (0x15, 1, 0, arch), (0x06, 0, 0, DENY),
         (0x20, 0, 0, 0)]
# Reject x32 syscall numbers as well as unknown-architecture syscalls.
if machine == "x86_64":
    rules += [(0x45, 0, 1, 0x40000000), (0x06, 0, 0, DENY)]
for nr in mutations:
    rules += [(0x15, 0, 1, nr), (0x06, 0, 0, DENY)]
write_flags = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND
write_flags |= getattr(os, "O_TMPFILE", 0) & ~getattr(os, "O_DIRECTORY", 0)
for nr, offset in [(open_nr, 24), (openat_nr, 32)]:
    if nr is None:
        continue
    rules += [(0x15, 0, 4, nr), (0x20, 0, 0, offset),
              (0x45, 0, 1, write_flags), (0x06, 0, 0, DENY),
              (0x06, 0, 0, ALLOW)]
rules.append((0x06, 0, 0, ALLOW))
filters = (Filter * len(rules))(*(Filter(*r) for r in rules))
program = Program(len(rules), filters)
libc = ctypes.CDLL(None, use_errno=True)
if libc.prctl(38, 1, 0, 0, 0) or libc.prctl(22, 2, ctypes.byref(program), 0, 0):
    raise RuntimeError("Read-only SQLite sandbox unavailable")

db_path = sys.argv[1]
sidecar_suffixes = ("-wal", "-shm", "-journal")
for suffix in sidecar_suffixes:
    sidecar = db_path + suffix
    if os.path.lexists(sidecar) and not os.path.isfile(sidecar):
        raise RuntimeError(f"unreadable sidecar {suffix}")

def sidecars_absent():
    return all(not os.path.lexists(db_path + suffix) for suffix in sidecar_suffixes)

def immutable_wal_snapshot():
    if not sidecars_absent():
        return None
    try:
        with open(db_path, "rb") as database:
            header = database.read(100)
            snapshot = os.fstat(database.fileno())
    except OSError:
        return None
    if header[:16] != b"SQLite format 3\x00" or header[18:20] != b"\x02\x02":
        return None
    return snapshot

immutable_snapshot = immutable_wal_snapshot()
uri_mode = "immutable=1" if immutable_snapshot is not None else "mode=ro"
uri = "file:" + urllib.parse.quote(db_path) + "?" + uri_mode
conn = sqlite3.connect(uri, uri=True)
try:
    conn.execute("PRAGMA query_only = ON")
    conn.execute("PRAGMA temp_store = MEMORY")
    conn.execute("PRAGMA busy_timeout = 2000")
    conn.row_factory = sqlite3.Row
    cur = conn.execute(sys.argv[2])
    rows = [dict(row) for row in cur.fetchall()]
finally:
    conn.close()

if immutable_snapshot is not None:
    try:
        current = os.stat(db_path)
        unchanged = (
            current.st_dev == immutable_snapshot.st_dev and
            current.st_ino == immutable_snapshot.st_ino and
            current.st_size == immutable_snapshot.st_size and
            current.st_mtime_ns == immutable_snapshot.st_mtime_ns and
            current.st_ctime_ns == immutable_snapshot.st_ctime_ns
        )
    except OSError:
        unchanged = False
    if not unchanged or not sidecars_absent():
        raise RuntimeError("database changed during immutable WAL read")

print(json.dumps(rows, default=str))
`;

export interface SqliteQueryOptions {
  timeoutSeconds?: number | undefined;
  cache?: boolean | undefined;
  cancellable?: Gio.Cancellable | undefined;
}

// The cache key drops the caller's timeoutSeconds: a timeout is a transport
// concern of the first overlapping caller, not part of the query result.
export async function querySqlite(
  dbPath: string,
  query: string,
  options?: SqliteQueryOptions,
): Promise<unknown> {
  if (options?.cancellable?.is_cancelled()) return [];
  if (!GLib.file_test(dbPath, GLib.FileTest.EXISTS)) return [];

  const timeoutSeconds = options?.timeoutSeconds ?? 10;
  // Credential queries opt out: their rows hold secrets that must not outlive the read.
  const useCache = options?.cache !== false;
  if (!useCache) {
    return runQueryWithFallback(dbPath, query, timeoutSeconds, options?.cancellable);
  }

  const cacheKey = `${dbPath}:${query}`;
  const cached = cache.get(cacheKey);
  if (cached && cached.expiresAt !== null && cached.expiresAt > Date.now()) {
    return cached.promise;
  }

  let entry: CacheEntry;
  if (cached && cached.expiresAt === null && !cached.cancellable.is_cancelled()) {
    entry = cached;
  } else {
    if (cached?.expirySource) GLib.Source.remove(cached.expirySource);
    entry = {
      promise: Promise.resolve([]),
      expiresAt: null,
      cancellable: new Gio.Cancellable(),
      waiters: 0,
    };
    entry.promise = trackEntry(cacheKey, entry, dbPath, query, timeoutSeconds);
    cache.set(cacheKey, entry);
  }

  return awaitEntry(cacheKey, entry, options?.cancellable);
}

export function clearSqliteCache(): void {
  for (const entry of cache.values()) {
    if (entry.expirySource) GLib.Source.remove(entry.expirySource);
    if (entry.expiresAt === null) entry.cancellable.cancel();
  }
  cache.clear();
}

function awaitEntry(
  cacheKey: string,
  entry: CacheEntry,
  callerCancellable?: Gio.Cancellable,
): Promise<unknown> {
  if (!callerCancellable) {
    entry.waiters++;
    return entry.promise.finally(() => {
      entry.waiters = Math.max(0, entry.waiters - 1);
    });
  }
  entry.waiters++;
  return new Promise((resolve) => {
    let settled = false;
    let cancelId = 0;
    const finish = (value: unknown, cancelled: boolean) => {
      if (settled) return;
      settled = true;
      // Never call g_cancellable_disconnect inside its own cancelled callback (deadlocks GLib mutex).
      if (!cancelled && cancelId !== 0) {
        callerCancellable.disconnect(cancelId);
        cancelId = 0;
      }
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (cancelled && entry.expiresAt === null && entry.waiters === 0) {
        if (cache.get(cacheKey) === entry) cache.delete(cacheKey);
        entry.cancellable.cancel();
      }
      resolve(value);
    };
    cancelId = callerCancellable.connect(() => finish([], true));
    void entry.promise.then((value) => finish(value, false));
  });
}

function logSqliteUnavailable(error: unknown, cancellable?: Gio.Cancellable): void {
  if (!cancellable?.is_cancelled()) logWarn("sqlite query unavailable", error);
}

async function trackEntry(
  cacheKey: string,
  entry: CacheEntry,
  dbPath: string,
  query: string,
  timeoutSeconds: number,
): Promise<unknown> {
  try {
    const result = await runQuery(dbPath, query, timeoutSeconds, entry.cancellable);
    if (cache.get(cacheKey) === entry) {
      const lifetimeMs = SQLITE_CACHE_TTL_SECONDS * 1000;
      entry.expiresAt = Date.now() + lifetimeMs;
      entry.expirySource = GLib.timeout_add(GLib.PRIORITY_DEFAULT, lifetimeMs, () => {
        if (cache.get(cacheKey) === entry) cache.delete(cacheKey);
        return GLib.SOURCE_REMOVE;
      });
    }
    return result;
  } catch (error) {
    if (cache.get(cacheKey) === entry) cache.delete(cacheKey);
    logSqliteUnavailable(error, entry.cancellable);
    return [];
  }
}

async function runQueryWithFallback(
  dbPath: string,
  query: string,
  timeoutSeconds: number,
  cancellable?: Gio.Cancellable,
): Promise<unknown> {
  try {
    return await runQuery(dbPath, query, timeoutSeconds, cancellable);
  } catch (error) {
    logSqliteUnavailable(error, cancellable);
    return [];
  }
}

async function runQuery(
  dbPath: string,
  query: string,
  timeoutSeconds: number,
  cancellable?: Gio.Cancellable,
): Promise<unknown> {
  const result = await runSubprocess(["python3", "-B", "-c", PYTHON_SCRIPT, dbPath, query], {
    timeoutSeconds,
    cancellable,
  });

  try {
    return JSON.parse(result.stdout) as unknown;
  } catch (error) {
    throw new Error("SQLite query returned invalid JSON", { cause: error });
  }
}
