import { createApp } from "./app.js";
import { resolveTrustedOrigin } from "./config/origin.js";
import { AuthSession, connectDatabase, migrateRolePermissions } from "./config/database.js";

const port = Number(process.env.PORT ?? 5000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const sessionSecret = process.env.SESSION_SECRET;
const trustedOrigin = resolveTrustedOrigin(process.env.TRUSTED_ORIGIN, process.env.NODE_ENV === "production");

if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
  throw new Error("Set SESSION_SECRET to at least 32 bytes in backend/.env.");
}

await connectDatabase();
await migrateRolePermissions();
await AuthSession.init();

createApp({ sessionSecret, trustedOrigin, trustLocalProxy: process.env.TRUST_LOCAL_PROXY === "true" }).listen(port, "127.0.0.1", () => {
  console.log(`Access Control API listening on http://127.0.0.1:${port}`);
});
