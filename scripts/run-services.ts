// npm run services   - relay, oracle, relayer, bidder agents
// npm run dev        - the same plus the web app (Vite, http://localhost:5173)
// npm run start      - services plus the production gateway (http://localhost:8080)
import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { ROOT } from "./lib/env.ts";

const colors = ["\x1b[35m", "\x1b[36m", "\x1b[33m", "\x1b[32m", "\x1b[34m", "\x1b[31m", "\x1b[37m"];
const procs: ChildProcess[] = [];
function run(name: string, args: string[], cwd = ROOT, i = procs.length) {
  const p = spawn(process.execPath, ["--import", "tsx", ...args], { cwd, env: process.env });
  const tag = `${colors[i % colors.length]}${name.padEnd(9)}\x1b[0m`;
  const pipe = (d: Buffer) => d.toString().split("\n").filter(Boolean).forEach((l) => console.log(`${tag} ${l}`));
  p.stdout?.on("data", pipe);
  p.stderr?.on("data", pipe);
  p.on("exit", (code) => console.log(`${tag} exited (${code})`));
  procs.push(p);
}
run("relay", ["services/relay/src/main.ts"]);
setTimeout(() => {
  run("relayer", ["services/relayer/src/main.ts"]);
  run("oracle", ["services/oracle/src/main.ts"]);
  run("bidder", ["services/bidder/src/main.ts"]);
  if (process.argv.includes("--with-web")) {
    const web = spawn("npx", ["vite"], { cwd: path.join(ROOT, "apps/web"), stdio: "inherit" });
    procs.push(web);
  }
  if (process.argv.includes("--gateway")) run("gateway", ["scripts/gateway.ts"]);
}, 1200);
const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
