// Local fault-injection fixture: no Next.js, database, or external network.
import { createCanonicalServer } from "../../lib/http-server.mjs";

const server = createCanonicalServer((_request, response) => response.end("ok"), {
  AUTH_URL: "http://localhost", AUTH_TRUST_HOST: "false", NODE_ENV: "production",
});
server.on("connection", socket => {
  socket.once("finish", () => setImmediate(() => {
    socket.emit("error", Object.assign(new Error("Simulated post-response transport failure"), { code: "ECONNRESET" }));
    process.send?.({ survived: true });
  }));
});
server.on("upgrade", () => {});
server.listen(0, "127.0.0.1", () => process.send?.({ port: server.address().port }));
