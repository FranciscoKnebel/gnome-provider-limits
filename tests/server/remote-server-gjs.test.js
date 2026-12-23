import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup?version=3.0";

import { RemoteApiServer } from "../../dist/server/server.js";
import { assert, assertDeepEqual, assertEqual } from "../helpers/assert.js";

const HEALTH = "/api/v1/health";
const PAIR = "/api/v1/pair";

async function request(server, { method = "GET", path = HEALTH, body, origin, chunked } = {}) {
  const session = new Soup.Session({
    timeout: 3,
    proxy_resolver: Gio.SimpleProxyResolver.new(null, []),
  });
  const message = Soup.Message.new(method, `http://127.0.0.1:${server.port}${path}`);
  if (body !== undefined) {
    const bytes = new GLib.Bytes(new TextEncoder().encode(body));
    if (chunked) {
      const stream = Gio.MemoryInputStream.new_from_bytes(bytes);
      message.set_request_body("application/json", stream, -1);
    } else {
      message.set_request_body_from_bytes("application/json", bytes);
    }
  }
  if (origin !== undefined) message.get_request_headers().append("Origin", origin);
  const response = await new Promise((resolve, reject) => {
    session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (source, result) => {
      try {
        resolve(source.send_and_read_finish(result));
      } catch (error) {
        reject(error);
      }
    });
  });
  return {
    status: message.get_status(),
    headers: message.get_response_headers(),
    body: JSON.parse(new TextDecoder().decode(response.get_data())),
  };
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
    const browser = await request(server, { path: "/unknown", origin: "http://example.invalid" });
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
      const input = connection.get_input_stream();
      const length = await new Promise((resolve, reject) => {
        input.read_bytes_async(1, GLib.PRIORITY_DEFAULT, null, (stream, result) => {
          try {
            resolve(stream.read_bytes_finish(result).get_size());
          } catch (error) {
            reject(error);
          }
        });
      });
      assertEqual(length, 0);
    } finally {
      connection.close(null);
      server.stop();
    }
  });

  return results;
}
