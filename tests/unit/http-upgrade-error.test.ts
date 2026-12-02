import { fork } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("keeps the server alive when a rejected upgrade later reports a transport error", async () => {
  const child = fork(fileURLToPath(new URL("../helpers/http-upgrade-error-child.mjs", import.meta.url)), [], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  const exited = once(child, "exit");
  const [ready] = await once(child, "message") as [{ port: number }];
  const client = connect({ port: ready.port, host: "127.0.0.1", allowHalfOpen: true });
  client.on("error", () => {});
  client.resume();
  const outcome = new Promise<string>(resolve => {
    child.once("message", () => resolve("survived"));
    child.once("exit", code => resolve(`exited:${code}`));
  });
  try {
    client.write("GET /_next/hmr HTTP/1.1\r\nHost: foreign.invalid\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n");
    expect(await outcome).toBe("survived");
  } finally {
    client.destroy();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exited;
  }
});
