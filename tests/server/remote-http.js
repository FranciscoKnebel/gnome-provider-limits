import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup?version=3.0";

export async function request(
  server,
  {
    method = "GET",
    path = "/api/v1/health",
    body,
    headers = {},
    chunked,
    contentType = "application/json",
  } = {},
) {
  const session = new Soup.Session({
    timeout: 3,
    proxy_resolver: Gio.SimpleProxyResolver.new(null, []),
  });
  const message = Soup.Message.new(method, `http://127.0.0.1:${server.port}${path}`);
  if (body !== undefined) {
    const bytes = new GLib.Bytes(new TextEncoder().encode(body));
    if (chunked) {
      const stream = Gio.MemoryInputStream.new_from_bytes(bytes);
      message.set_request_body(contentType, stream, -1);
    } else {
      message.set_request_body_from_bytes(contentType, bytes);
    }
  }
  for (const [name, value] of Object.entries(headers))
    message.get_request_headers().append(name, value);
  const response = await new Promise((resolve, reject) => {
    session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, (source, result) => {
      try {
        resolve(source.send_and_read_finish(result));
      } catch {
        reject(new Error("Loopback HTTP request failed"));
      }
    });
  });
  const text = new TextDecoder().decode(response.get_data());
  return {
    // The get_status binding rejects codes outside the Soup.Status enum, including 429.
    status: message.status_code,
    headers: message.get_response_headers(),
    body: text ? JSON.parse(text) : null,
  };
}
