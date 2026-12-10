import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const marker = "// Comal: restore the validated public host before Amplify middleware runs.\n";
const prelude = `${marker}import { installAmplifyMiddlewareHost } from "./comal-host-restore.mjs";\ninstallAmplifyMiddlewareHost();\n`;

/** Complete the official adapter's middleware bundle; leave application checks intact.
 * @param {string} [directory]
 */
export async function patchAmplifyMiddlewareHost(directory = ".amplify/compute/middleware") {
  const packagePath = require.resolve("@aws-amplifygen3/adapter-nextjs/package.json");
  const adapter = JSON.parse(await readFile(packagePath, "utf8"));
  if (adapter.version !== "1.1.0") throw new Error("Review the Amplify middleware host workaround before changing adapter versions");
  const entryPath = path.join(directory, "index.js");
  const entry = await readFile(entryPath, "utf8");
  if (!entry.includes('serverEntry: "./server.mjs"') || !entry.includes("__middlewareHandler")) {
    throw new Error("Unexpected Amplify middleware entrypoint; refusing to patch an unknown bundle");
  }
  const { build } = createRequire(packagePath)("esbuild");
  await build({
    entryPoints: [fileURLToPath(new URL("../lib/amplify-middleware-host.mjs", import.meta.url))],
    outfile: path.join(directory, "comal-host-restore.mjs"),
    bundle: true, platform: "node", format: "esm", target: "node24", logLevel: "silent",
  });
  if (!entry.startsWith(prelude)) await writeFile(entryPath, prelude + entry);
}
