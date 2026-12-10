import { PrismaPg } from "@prisma/adapter-pg";
import { createDatabaseConnector } from "@aws-amplifygen3/db-js";
import { DATABASE_QUERY_TIMEOUT_MS } from "./database-pool";

/** Defer AWS credentials until the first query, including during Next's build. */
export class AmplifyPrismaPg extends PrismaPg {
  constructor() { super({}); }

  override async connect() {
    const connector = createDatabaseConnector();
    return new PrismaPg({
      ...await connector.pgConfig(),
      max: 4,
      // The relay closes old sessions; rotate idle pooled connections beforehand.
      maxLifetimeSeconds: 3000,
      connectionTimeoutMillis: 10_000,
      query_timeout: DATABASE_QUERY_TIMEOUT_MS,
      statement_timeout: DATABASE_QUERY_TIMEOUT_MS,
    }).connect();
  }
}
