// Production gateway: serves the built web app and proxies /api/<service>/*
// to the services. One port (GATEWAY_PORT, default 8080) for a deployment.
import http from "node:http";
import path from "node:path";
import { ROOT, envInt, servicePorts, staticSite } from "@veilads/server";

const ports = servicePorts();
const site = staticSite(path.join(ROOT, "apps/web/dist"));
const port = envInt("GATEWAY_PORT", envInt("PORT", 8080)); // PORT: set by Render and most PaaS
http
  .createServer((req, res) => {
    const m = req.url?.match(/^\/api\/(relay|oracle|relayer|bidder)(\/.*)?$/);
    if (!m) return site(req, res);
    const target = ports[m[1] as keyof typeof ports];
    const up = http.request({ host: "127.0.0.1", port: target, path: m[2] || "/", method: req.method, headers: { ...req.headers, host: `127.0.0.1:${target}`, "x-forwarded-for": req.socket.remoteAddress ?? "" } }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: `${m[1]} unavailable` }));
    });
    req.pipe(up);
  })
  .listen(port, () => console.log(`[gateway] http://localhost:${port}`));
