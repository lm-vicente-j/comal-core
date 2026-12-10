import { execFileSync } from "node:child_process";

execFileSync(process.execPath, ["scripts/migration-manifest.mjs", "--check"], { stdio: "inherit" });
const amplifyDemo = process.env.COMAL_DEMO === "true" && Boolean(process.env.AMPLIFY_BACKEND_BRANCH_ARN || process.env.AMPLIFY_BACKEND_URL);
if (!amplifyDemo) execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { stdio: "inherit" });
execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], { stdio: "inherit" });
