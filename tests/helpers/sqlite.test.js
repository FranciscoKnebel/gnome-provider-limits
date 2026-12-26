import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { assert, assertDeepEqual, assertEqual, assertNotNull, collectResults } from "./assert.js";

const CREATE_DB_SCRIPT = `
import sqlite3, sys
db, count = sys.argv[1], int(sys.argv[2])
conn = sqlite3.connect(db)
conn.execute("CREATE TABLE test (id INTEGER, value TEXT)")
for i in range(count):
    conn.execute("INSERT INTO test VALUES (?, ?)", (i + 1, "value-%d" % (i + 1)))
conn.commit()
conn.close()
`;

const WAL_SETUP_SCRIPT = `
import os, sqlite3, sys
db = sys.argv[1]
conn = sqlite3.connect(db)
conn.execute("PRAGMA journal_mode=WAL")
conn.execute("CREATE TABLE test (id INTEGER, value TEXT)")
conn.execute("INSERT INTO test VALUES (1, 'main')")
conn.commit()
conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
`;

const WAL_CLEAN_SCRIPT = `${WAL_SETUP_SCRIPT}conn.close()`;
const WAL_HOT_SCRIPT = `${WAL_SETUP_SCRIPT}
conn.execute("INSERT INTO test VALUES (2, 'in-wal')")
conn.commit()
os._exit(0)
`;

const HOT_JOURNAL_SCRIPT = `
import os, sqlite3, sys
db = sys.argv[1]
conn = sqlite3.connect(db)
conn.execute("PRAGMA journal_mode=DELETE")
conn.execute("CREATE TABLE test (id INTEGER, value TEXT)")
conn.execute("INSERT INTO test VALUES (1, 'main')")
conn.commit()
conn.execute("PRAGMA cache_size = 1")
conn.execute("BEGIN IMMEDIATE")
for i in range(2, 502):
    conn.execute("INSERT INTO test VALUES (?, ?)", (i, "pending-%d" % i))
os._exit(0)
`;

const WRITE_TEXT_SCRIPT = `
import sys
with open(sys.argv[1], "w") as handle:
    handle.write("not a sqlite database")
`;

function tempDbPath(tag) {
  const unique = `${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
  return `${GLib.get_tmp_dir()}/provider-limits-${tag}-${unique}.db`;
}

function fileExists(path) {
  return GLib.file_test(path, GLib.FileTest.EXISTS);
}

function sidecarPaths(dbPath) {
  return [`${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`];
}

function removeFiles(paths) {
  for (const path of paths) {
    try {
      Gio.File.new_for_path(path).delete(null);
    } catch (error) {
      if (!error.matches?.(Gio.io_error_quark(), Gio.IOErrorEnum.NOT_FOUND)) throw error;
    }
  }
}

async function runPython(script, args) {
  const { runSubprocess } = await import("../../dist/helpers/subprocess.js");
  return runSubprocess(["python3", "-c", script, ...args], { timeoutSeconds: 10 });
}

export async function run() {
  const { results, test } = collectResults();
  const { querySqlite, clearSqliteCache } = await import("../../dist/helpers/sqlite.js");

  const testDatabase = (tag, name, body) =>
    test(name, async () => {
      const tmpDb = tempDbPath(tag);
      clearSqliteCache();
      try {
        await body(tmpDb);
      } finally {
        removeFiles([tmpDb, ...sidecarPaths(tmpDb)]);
      }
    });

  await testDatabase(
    "query",
    "querySqlite caches read-only results until cleared",
    async (tmpDb) => {
      await runPython(CREATE_DB_SCRIPT, [tmpDb, "2"]);

      const query = "SELECT * FROM test ORDER BY id";
      const rows = await querySqlite(tmpDb, query);
      assertNotNull(rows, "should return rows");
      assertEqual(rows.length, 2, "should have 2 rows");
      assertEqual(rows[0].id, 1, "first row id should be 1");
      assertEqual(rows[0].value, "value-1", "first row value should be value-1");
      assertEqual(rows[1].id, 2, "second row id should be 2");
      assertEqual(rows[1].value, "value-2", "second row value should be value-2");
      assert((await querySqlite(tmpDb, query)) === rows, "repeated query should reuse cached rows");

      const inserted = await querySqlite(
        tmpDb,
        "INSERT INTO test VALUES (3, 'write') RETURNING id",
      );
      assertDeepEqual(inserted, [], "the read-only connection must reject the INSERT");

      clearSqliteCache();
      const fresh = await querySqlite(tmpDb, query);
      assert(fresh !== rows, "clearing the cache should force a fresh read");
      assertDeepEqual(fresh, rows, "only the original rows should remain");
    },
  );

  await testDatabase("missing", "missing database is not created", async (tmpDb) => {
    assert(!fileExists(tmpDb), "precondition: database file must not exist");

    const rows = await querySqlite(tmpDb, "SELECT * FROM test");
    assertDeepEqual(rows, [], "missing database should return no rows");
    assert(!fileExists(tmpDb), "querySqlite must not create the database file");
    for (const path of sidecarPaths(tmpDb)) {
      assert(!fileExists(path), `querySqlite must not create ${path}`);
    }
  });

  await testDatabase(
    "single-flight",
    "concurrent identical queries are single-flight",
    async (tmpDb) => {
      await runPython(CREATE_DB_SCRIPT, [tmpDb, "2"]);

      const query = "SELECT * FROM test ORDER BY id";
      const [first, second] = await Promise.all([
        querySqlite(tmpDb, query),
        querySqlite(tmpDb, query),
      ]);
      assert(first === second, "concurrent identical queries should share one result object");
      assertEqual(first.length, 2, "shared result should contain the rows");
    },
  );

  await testDatabase(
    "wal-clean",
    "clean WAL database stays readable without sidecars",
    async (tmpDb) => {
      await runPython(WAL_CLEAN_SCRIPT, [tmpDb]);
      assert(!fileExists(`${tmpDb}-wal`), "precondition: -wal must not exist");
      assert(!fileExists(`${tmpDb}-shm`), "precondition: -shm must not exist");

      const rows = await querySqlite(tmpDb, "SELECT * FROM test");
      assertEqual(rows.length, 1, "clean WAL database should return its committed row");
      assertEqual(rows[0].id, 1, "clean WAL row id should be preserved");
      assertEqual(rows[0].value, "main", "clean WAL row value should be preserved");
      assert(!fileExists(`${tmpDb}-wal`), "reading must not create -wal");
      assert(!fileExists(`${tmpDb}-shm`), "reading must not create -shm");
    },
  );

  await testDatabase("wal-fallback", "unreadable WAL fails safely", async (tmpDb) => {
    await runPython(WAL_HOT_SCRIPT, [tmpDb]);
    assert(fileExists(`${tmpDb}-wal`), "precondition: hot -wal must exist");

    const walPath = `${tmpDb}-wal`;
    removeFiles([walPath]);
    await runPython("import os, sys\nos.mkdir(sys.argv[1])\n", [walPath]);

    const rows = await querySqlite(tmpDb, "SELECT * FROM test ORDER BY id");
    assertDeepEqual(rows, [], "must not hide unreadable WAL behind immutable data");
    assert(fileExists(walPath), "fallback must not remove the -wal entry");
  });

  await testDatabase("hot-journal", "hot journal blocks the immutable fallback", async (tmpDb) => {
    await runPython(HOT_JOURNAL_SCRIPT, [tmpDb]);
    assert(fileExists(`${tmpDb}-journal`), "precondition: hot -journal must exist");

    const probe = await runPython(
      [
        "import sqlite3, sys",
        "uri = 'file:' + sys.argv[1] + '?immutable=1'",
        "conn = sqlite3.connect(uri, uri=True)",
        "print(conn.execute('SELECT COUNT(*) FROM test').fetchone()[0])",
      ].join("\n"),
      [tmpDb],
    );
    assertEqual(probe.stdout.trim(), "1", "precondition: immutable would read the committed row");

    const rows = await querySqlite(tmpDb, "SELECT * FROM test");
    assertDeepEqual(rows, [], "must not read the main file while the journal is pending");
    assert(fileExists(`${tmpDb}-journal`), "must not remove the journal");
  });

  await testDatabase("invalid", "invalid database returns no rows", async (tmpDb) => {
    await runPython(WRITE_TEXT_SCRIPT, [tmpDb]);

    const rows = await querySqlite(tmpDb, "SELECT * FROM sqlite_master LIMIT 1");
    assertDeepEqual(rows, [], "invalid database should return no rows");
    for (const path of sidecarPaths(tmpDb)) {
      assert(!fileExists(path), `invalid database must not create ${path}`);
    }
  });

  await testDatabase("no-cache-error", "failed sqlite query is not cached", async (tmpDb) => {
    const query = "SELECT * FROM test ORDER BY id";
    await runPython(WRITE_TEXT_SCRIPT, [tmpDb]);

    const failed = await querySqlite(tmpDb, query);
    assertDeepEqual(failed, [], "corrupt database returns empty array");

    removeFiles([tmpDb]);
    await runPython(CREATE_DB_SCRIPT, [tmpDb, "2"]);
    const recovered = await querySqlite(tmpDb, query);
    assertEqual(recovered.length, 2, "failed query must not be cached across retries");
  });

  await testDatabase(
    "cancel-one-waiter",
    "cancelling one concurrent sqlite waiter preserves other waiters",
    async (tmpDb) => {
      await runPython(CREATE_DB_SCRIPT, [tmpDb, "2"]);
      const query = "SELECT * FROM test ORDER BY id";

      const cancelFirst = new Gio.Cancellable();
      const cancelSecond = new Gio.Cancellable();
      const firstPromise = querySqlite(tmpDb, query, { cancellable: cancelFirst });
      const secondPromise = querySqlite(tmpDb, query, { cancellable: cancelSecond });
      cancelFirst.cancel();

      const [firstRows, secondRows] = await Promise.all([firstPromise, secondPromise]);
      assertDeepEqual(firstRows, [], "cancelled caller receives empty rows immediately");
      assertEqual(secondRows.length, 2, "remaining caller still receives query results");
    },
  );

  await testDatabase(
    "cancel-sole-waiter",
    "sole-waiter and clearSqliteCache cancellation work",
    async (tmpDb) => {
      await runPython(CREATE_DB_SCRIPT, [tmpDb, "2"]);
      const query = "SELECT * FROM test ORDER BY id";

      const cancelOnly = new Gio.Cancellable();
      const cancelledPromise = querySqlite(tmpDb, query, { cancellable: cancelOnly });
      cancelOnly.cancel();
      assertDeepEqual(await cancelledPromise, [], "sole cancelled caller resolves to empty rows");

      const freshRows = await querySqlite(tmpDb, query);
      assertEqual(freshRows.length, 2, "subsequent query after sole cancellation reads fresh rows");

      clearSqliteCache();
      const inFlight = querySqlite(tmpDb, query);
      clearSqliteCache();
      assertDeepEqual(await inFlight, [], "clearSqliteCache cancels in-flight query");
    },
  );

  return results;
}
