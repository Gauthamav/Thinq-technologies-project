import { createApp } from "./app.js";
import { connectDatabase, migrateRolePermissions } from "./config/database.js";

const port = Number(process.env.PORT ?? 5000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}

const sessionSecret = process.env.SESSION_SECRET;
const trustedOrigin = process.env.TRUSTED_ORIGIN ?? "http://localhost:5173";

if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
  throw new Error("Set SESSION_SECRET to at least 32 bytes in backend/.env.");
}
if (new URL(trustedOrigin).origin !== trustedOrigin) {
  throw new Error("TRUSTED_ORIGIN must be an exact origin without a path or trailing slash.");
}

await connectDatabase();
await migrateRolePermissions();

createApp({ sessionSecret, trustedOrigin }).listen(port, "127.0.0.1", () => {
  console.log(`Access Control API listening on http://127.0.0.1:${port}`);
});
