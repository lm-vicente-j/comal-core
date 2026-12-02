import { Client } from "pg";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { describe, expect, it } from "vitest";
import { DATABASE_QUERY_TIMEOUT_MS, runtimePoolOptions } from "@/lib/database-pool";

describe("runtime database query deadlines", () => {
  it.each(["query_timeout=600000&statement_timeout=0", "query_timeout=0&query_timeout=600000&statement_timeout=600000"])("keeps the deadline after driver URL parsing: %s", query => {
    const options = runtimePoolOptions({ DATABASE_URL: `postgresql://fixture:password@localhost:5432/deadline_test?${query}&application_name=comal` });
    const client = new Client(options) as unknown as {
      connectionParameters: { query_timeout: string | number; statement_timeout: string | number };
    };
    expect(Number(client.connectionParameters.query_timeout)).toBe(DATABASE_QUERY_TIMEOUT_MS);
    expect(Number(client.connectionParameters.statement_timeout)).toBe(DATABASE_QUERY_TIMEOUT_MS);
    expect(new URL(options.connectionString).searchParams.get("application_name")).toBe("comal");
  });

  it.each([undefined, "", "not a connection URL", "https://localhost/development"])("uses a closed local endpoint without throwing for invalid configuration %s", DATABASE_URL => {
    const options = runtimePoolOptions({ DATABASE_URL });
    expect(new URL(options.connectionString).host).toBe("127.0.0.1:1");
  });

  it("does not use production credentials when Preview has no database", () => {
    const options = runtimePoolOptions({ VERCEL_ENV: "preview", DATABASE_URL: "postgresql://production.example/production" });
    expect(new URL(options.connectionString).host).toBe("127.0.0.1:1");
  });

  it("bounds a query after connecting to a peer that never sends its result", async () => {
    const sockets = new Set<Socket>();
    let receivedQuery = false;
    const server = createServer(socket => {
      sockets.add(socket);
      socket.on("error", () => {});
      let startup = Buffer.alloc(0);
      let connected = false;
      socket.on("data", data => {
        if (connected) {
          receivedQuery = true;
          return;
        }
        startup = Buffer.concat([startup, typeof data === "string" ? Buffer.from(data) : data]);
        if (startup.length < 4 || startup.length < startup.readInt32BE(0)) return;
        connected = true;
        // PostgreSQL AuthenticationOk and ReadyForQuery; intentionally no SQL reply.
        socket.write(Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73]));
      });
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    const client = new Client(runtimePoolOptions({
      DATABASE_URL: `postgresql://fixture:password@127.0.0.1:${port}/deadline_test?sslmode=disable&query_timeout=600000&statement_timeout=0`,
    }));
    client.on("error", () => {});
    try {
      await client.connect();
      const started = Date.now();
      await expect(client.query("SELECT 1")).rejects.toThrow("Query read timeout");
      expect(receivedQuery).toBe(true);
      expect(Date.now() - started).toBeLessThan(15_000);
    } finally {
      for (const socket of sockets) socket.destroy();
      await client.end();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  }, 20_000);
});
