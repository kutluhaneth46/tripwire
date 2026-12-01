// Copies the deployment record into the web app. Run after agent/src/deploy.ts.
import { copyFileSync } from "node:fs";
const src = process.argv[2] ?? new URL("../../deployments/testnet.json", import.meta.url).pathname;
copyFileSync(src, new URL("../lib/deployment.json", import.meta.url).pathname);
console.log("deployment synced from", src);
