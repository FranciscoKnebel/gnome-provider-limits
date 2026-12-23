import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { RemoteApiServer } from "../../dist/server/server.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";
import { request } from "./remote-http.js";

const HEALTH = "/api/v1/health";
const PAIR = "/api/v1/pair";

function readOneByte(connection) {
  const input = connection.get_input_stream();
  return new Promise((resolve, reject) => {
    input.read_bytes_async(1, GLib.PRIORITY_DEFAULT, null, (stream, result) => {
      try {
        resolve(stream.read_bytes_finish(result).get_size());
      } catch (error) {
        reject(error);
      }
    });
  });
}

export async function run() {
  const results = [];
  const test = async (name, body) => {
    const server = new RemoteApiServer();
    try {
      assertEqual(server.start("loopback", 0), "listening");
      assert(server.port > 0, "expected an assigned port");
      await body(server);
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
    } finally {
      server.stop();
    }
  };

  await test("health answers on an ephemeral loopback port with minimal JSON and safe headers", async (server) => {
    const reply = await request(server);
    assertEqual(reply.status, 200);
    assertDeepEqual(reply.body, { apiVersion: 1, status: "ok" });
    assertEqual(reply.headers.get_one("Cache-Control"), "no-store");
    assertEqual(reply.headers.get_one("X-Content-Type-Options"), "nosniff");
    assertEqual(reply.headers.get_one("Content-Type"), "application/json; charset=utf-8");
    assertEqual(reply.headers.get_one("Server"), null);
  });

  await test("bind errors do not disrupt the existing listener and stop frees the port", async (server) => {
    const port = server.port;
    const second = new RemoteApiServer();
    try {
      assertEqual(second.start("loopback", port), "port-in-use");
      assertEqual(second.start("loopback", -1), "bind-failed");
      assertEqual(second.start("unknown", port), "bind-failed");
      assertEqual((await request(server)).status, 200);
      server.stop();
      server.stop();
      assertEqual(server.port, null);
      assertEqual(second.start("loopback", port), "listening");
      assertEqual((await request(second)).status, 200);
    } finally {
      second.stop();
    }
  });

  await test("exact paths and method checks return consistent JSON errors", async (server) => {
    for (const path of [
      "/api/v1/unknown",
      "/api/v1/monitors/a/b",
      "/api/v1/monitors/legacy.codex",
      `/api/v1/monitors/${"a".repeat(1024)}`,
      "/api/v1/monitors/",
      `${HEALTH}/`,
    ]) {
      const reply = await request(server, { path });
      assertEqual(reply.status, 404);
      assertEqual(reply.body.error.code, "not_found");
    }
    for (const path of [
      "/api/v1/info",
      "/api/v1/usage",
      "/api/v1/monitors",
      "/api/v1/monitors/legacy-codex",
    ]) {
      const reply = await request(server, { path });
      assertEqual(reply.status, 401);
      assertEqual(reply.body.error.code, "unauthorized");
      assertEqual(reply.headers.get_one("WWW-Authenticate"), "Bearer");
    }
    const options = await request(server, { method: "OPTIONS" });
    assertEqual(options.status, 405);
    assertEqual(options.headers.get_one("Allow"), "GET");
    assertEqual(options.body.error.code, "method_not_allowed");
    const wrong = await request(server, { path: PAIR });
    assertEqual(wrong.status, 405);
    assertEqual(wrong.headers.get_one("Allow"), "POST");
    const browser = await request(server, {
      path: "/unknown",
      headers: { Origin: "http://example.invalid" },
    });
    assertEqual(browser.status, 403);
    assertEqual(browser.body.error.code, "forbidden_origin");
  });

  await test("only the pairing POST receives a body and its cap is 4 KiB", async () => {
    const server = new RemoteApiServer(({ route, body, remoteAddress }) => ({
      status: 200,
      body: { path: route.path, length: body?.length ?? 0, local: remoteAddress === "127.0.0.1" },
    }));
    try {
      assertEqual(server.start("loopback", 0), "listening");
      const atLimit = await request(server, { method: "POST", path: PAIR, body: " ".repeat(4096) });
      assertDeepEqual(atLimit.body, { path: PAIR, length: 4096, local: true });
      const tooLarge = await request(server, {
        method: "POST",
        path: PAIR,
        body: " ".repeat(4097),
      });
      assertEqual(tooLarge.status, 413);
      assertEqual(tooLarge.body.error.code, "invalid_pairing_code");
      const empty = await request(server, { method: "POST", path: PAIR, body: "" });
      assertEqual(empty.status, 400);
      const streamed = await request(server, {
        method: "POST",
        path: PAIR,
        body: "{}",
        chunked: true,
      });
      assertEqual(streamed.status, 400);
      const get = await request(server, { body: "test" });
      assertEqual(get.body.length, 0);
    } finally {
      server.stop();
    }
  });

  await test("an idle HTTP connection closes by the request deadline", async () => {
    const server = new RemoteApiServer(undefined, 100);
    const client = new Gio.SocketClient({ timeout: 2, enable_proxy: false });
    assertEqual(server.start("loopback", 0), "listening");
    const connection = client.connect_to_host("127.0.0.1", server.port, null);
    try {
      assertEqual(await readOneByte(connection), 0);
    } finally {
      connection.close(null);
      server.stop();
    }
  });

  await test("idle connections count against capacity and the request deadline frees their slot", async () => {
    const server = new RemoteApiServer(undefined, 300, undefined, 1);
    const client = new Gio.SocketClient({ timeout: 1, enable_proxy: false });
    assertEqual(server.start("loopback", 0), "listening");
    try {
      const first = client.connect_to_host("127.0.0.1", server.port, null);
      try {
        const second = client.connect_to_host("127.0.0.1", server.port, null);
        try {
          assertEqual(await readOneByte(second), 0);
        } finally {
          second.close(null);
        }
        assertEqual(
          first.get_socket().condition_check(GLib.IOCondition.IN | GLib.IOCondition.HUP),
          0,
        );
        assertEqual(await readOneByte(first), 0);
      } finally {
        first.close(null);
      }
      assertEqual((await request(server)).status, 200);
    } finally {
      server.stop();
    }
  });

  return results;
}
