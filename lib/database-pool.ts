import { databaseUrl } from "./database-env";

const UNCONFIGURED_DATABASE = "postgresql://unconfigured:unconfigured@127.0.0.1:1/unconfigured";
export const DATABASE_QUERY_TIMEOUT_MS = 10_000;

/** Keep the same deadline after pg merges connection-string parameters. */
export function runtimePoolOptions(env: Readonly<Record<string, string | undefined>> = process.env) {
  let url: URL;
  try {
    url = new URL(databaseUrl(env) || UNCONFIGURED_DATABASE);
    if (!["postgres:", "postgresql:", "socket:"].includes(url.protocol)) throw new Error("Invalid database protocol");
  } catch {
    // Diagnostics must remain renderable even when the runtime URL is malformed.
    url = new URL(UNCONFIGURED_DATABASE);
  }
  url.searchParams.set("query_timeout", String(DATABASE_QUERY_TIMEOUT_MS));
  url.searchParams.set("statement_timeout", String(DATABASE_QUERY_TIMEOUT_MS));
  return {
    connectionString: url.href,
    max: 4,
    connectionTimeoutMillis: 3000,
    query_timeout: DATABASE_QUERY_TIMEOUT_MS,
    statement_timeout: DATABASE_QUERY_TIMEOUT_MS,
  };
}
