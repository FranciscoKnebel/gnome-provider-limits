import Gio from "gi://Gio";
import GLib from "gi://GLib";
import System from "system";

const TEST_DIR = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);

const PASSED = 0;
const FAILED = 1;

let passed = 0;
let failed = 0;
let skipped = 0;

function discoverTests() {
  const files = [];
  const testDirs = ["helpers", "ui", "readers", "server", "qr"];

  for (const dir of testDirs) {
    const dirPath = `${TEST_DIR}/${dir}`;
    const dirFile = Gio.File.new_for_path(dirPath);
    const enumerator = dirFile.enumerate_children(
      "standard::name",
      Gio.FileQueryInfoFlags.NONE,
      null,
    );
    try {
      let info;
      while ((info = enumerator.next_file(null)) !== null) {
        const name = info.get_name();
        if (name.endsWith(".test.js")) {
          files.push(`${dir}/${name}`);
        }
      }
    } finally {
      enumerator.close(null);
    }
  }
  return files;
}

async function runTestFile(filePath) {
  const fullPath = `file://${TEST_DIR}/${filePath}`;
  try {
    const mod = await import(fullPath);
    if (typeof mod.run !== "function") {
      throw new Error("Missing run() export");
    }
    const results = await mod.run();
    for (const r of results) {
      if (r.skipped) {
        print(`SKIP: ${filePath} › ${r.name}${r.reason ? ` (${r.reason})` : ""}`);
        skipped++;
      } else if (r.passed) {
        print(`PASS: ${filePath} › ${r.name}`);
        passed++;
      } else {
        print(`FAIL: ${filePath} › ${r.name}\n  ${r.error}`);
        failed++;
      }
    }
  } catch (_e) {
    print(`FAIL: ${filePath}\n  ${String(_e)}`);
    print(`${_e.stack}`);
    failed++;
  }
}

async function main() {
  let files;
  try {
    files = discoverTests();
  } catch (error) {
    print(`FAIL: GJS test discovery\n  ${String(error)}`);
    System.exit(FAILED);
  }

  if (files.length === 0) {
    print("No test files found");
    System.exit(FAILED);
  }

  print(`Found ${files.length} test file(s)`);
  print("");

  for (const file of files) {
    await runTestFile(file);
  }

  const total = passed + failed + skipped;
  print("");
  print(`Results: ${passed} passed, ${failed} failed, ${skipped} skipped (${total} total)`);

  System.exit(failed > 0 ? FAILED : PASSED);
}

await main();
