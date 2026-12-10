/** Split SQL only at top-level semicolons; quoted bodies and comments stay intact.
 * @param {string} sql
 */
export function postgresStatements(sql) {
  const statements = [];
  let start = 0;
  let command = "";
  for (let i = 0; i < sql.length;) {
    if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i + 2);
      i = end < 0 ? sql.length : end;
      command += " ";
    } else if (sql.startsWith("/*", i)) {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth) {
        if (sql.startsWith("/*", i)) { depth++; i += 2; }
        else if (sql.startsWith("*/", i)) { depth--; i += 2; }
        else i++;
      }
      if (depth) throw new Error("Unclosed SQL comment");
      command += " ";
    } else if (sql[i] === "'" || sql[i] === '"') {
      const quote = sql[i++];
      // E'...' uses backslash escapes; regular strings use doubled quotes.
      const escaped = quote === "'" && /(?:^|[^a-z0-9_$])e$/i.test(command);
      let closed = false;
      while (i < sql.length) {
        if (escaped && sql[i] === "\\") { i += 2; continue; }
        if (sql[i++] === quote) {
          if (sql[i] === quote) { i++; continue; }
          closed = true;
          break;
        }
      }
      if (!closed) throw new Error("Unclosed SQL quote");
      command += " <quoted> ";
    } else if (sql[i] === "$" && /^(?:\$\$|\$[a-z_][a-z0-9_]*\$)/i.test(sql.slice(i))) {
      const tag = sql.slice(i).match(/^(?:\$\$|\$[a-z_][a-z0-9_]*\$)/i)[0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end < 0) throw new Error("Unclosed SQL body");
      i = end + tag.length;
      command += " <quoted> ";
    } else if (sql[i] === ";") {
      statements.push({ start, end: ++i, command: command.trim().replace(/\s+/g, " ") });
      start = i;
      command = "";
    } else {
      command += sql[i++];
    }
  }
  if (start < sql.length) statements.push({ start, end: sql.length, command: command.trim().replace(/\s+/g, " ") });
  return statements;
}

/** Amplify supplies the transaction. Preserve PL/pgSQL BEGIN/END and all literals.
 * @param {string} sql
 */
export function amplifyTransactionBody(sql) {
  return postgresStatements(sql).map(statement => {
    if (/^(?:BEGIN|COMMIT|END)(?: (?:WORK|TRANSACTION))?$/i.test(statement.command)
      || /^START TRANSACTION$/i.test(statement.command)) {
      // Keep line breaks for readable generated SQL; do not rewrite other bytes.
      return sql.slice(statement.start, statement.end).replace(/[^\r\n]/g, "");
    }
    if (/^(?:BEGIN|COMMIT|END|START TRANSACTION|ROLLBACK|ABORT|PREPARE TRANSACTION)\b/i.test(statement.command)) {
      throw new Error(`Unsupported migration transaction control: ${statement.command}`);
    }
    return sql.slice(statement.start, statement.end);
  }).join("");
}
