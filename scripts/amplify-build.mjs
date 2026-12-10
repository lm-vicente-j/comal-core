import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { patchAmplifyMiddlewareHost } from "./amplify-middleware-host.mjs";

if (process.env.COMAL_DEMO !== "true") throw new Error("Amplify demo builds require COMAL_DEMO=true");
const require = createRequire(import.meta.url);
const packagePath = require.resolve("@aws-amplifygen3/adapter-nextjs/package.json");
const adapter = JSON.parse(await readFile(packagePath, "utf8"));
const cli = path.resolve(path.dirname(packagePath), adapter.bin["adapter-nextjs"]);
execFileSync(process.execPath, [cli], { stdio: "inherit" });
await patchAmplifyMiddlewareHost();
console.log("Amplify middleware public-host restoration installed.");
