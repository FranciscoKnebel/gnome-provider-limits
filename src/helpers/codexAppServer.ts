import type Gio from "gi://Gio";

import { runSubprocess } from "./subprocess.js";

// Keep stdin open through the handshake. The subprocess group owns both
// the bridge and the CLI so a timeout or cancellation also stops the server.
const READ_LIMITS = `
import json, subprocess, sys

def send(message):
    server.stdin.write(json.dumps(message).encode() + b"\\n")
    server.stdin.flush()

def request(i, method, params):
    send({"id":i, "method":method, "params":params})
    while True:
        line = server.stdout.readline(1024 * 1024)
        if not line.endswith(b"\\n"):
            raise ValueError()
        reply = json.loads(line)
        if "method" not in reply and reply.get("id") == i:
            if "error" in reply or not isinstance(reply.get("result"), dict):
                raise ValueError()
            return reply["result"]

server = subprocess.Popen([sys.argv[1], "app-server", "--listen", "stdio://"],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
try:
    request(1, "initialize", {"clientInfo":{"name":"gnome_provider_limits",
        "title":"Provider Limits", "version":sys.argv[2]}})
    send({"method":"initialized", "params":{}})
    print(json.dumps(request(2, "account/rateLimits/read", {})))
except Exception:
    sys.exit(1)
finally:
    server.stdin.close()
    try:
        server.wait(timeout=1)
    except subprocess.TimeoutExpired:
        server.kill()
        server.wait()
`;

export async function readCodexLimits(
  executable: string,
  home: string,
  codexHome: string,
  version: string,
  cancellable: Gio.Cancellable,
): Promise<unknown> {
  const { stdout } = await runSubprocess(
    ["python3", "-I", "-c", READ_LIMITS, executable, version],
    {
      cwd: home,
      env: { CODEX_HOME: codexHome },
      timeoutSeconds: 20,
      cancellable,
    },
  );
  return JSON.parse(stdout) as unknown;
}
