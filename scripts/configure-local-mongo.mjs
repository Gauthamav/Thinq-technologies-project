import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const backendPath = "backend/.env";
const secretsPath = "backend/.env.mongo";
const random = () => randomBytes(32).toString("hex");
const original = existsSync(backendPath) ? readFileSync(backendPath, "utf8") : readFileSync("backend/.env.example", "utf8");
const uri = new URL(parseEnv(original).MONGODB_URI);
if (uri.protocol !== "mongodb:" || uri.hostname !== "127.0.0.1" || uri.port !== "27018" || !/^\/[a-zA-Z0-9_-]+$/.test(uri.pathname)) {
  throw new Error("Expected the project's local MongoDB URI on 127.0.0.1:27018.");
}
const database = uri.pathname.slice(1);
if (!existsSync(secretsPath)) {
  writeFileSync(secretsPath, `MONGO_APP_DATABASE=${database}\nMONGO_ROOT_PASSWORD=${random()}\nMONGO_APP_PASSWORD=${random()}\n`, { mode: 0o600, flag: "wx" });
}
const settings = parseEnv(readFileSync(secretsPath, "utf8"));
if (settings.MONGO_APP_DATABASE !== database || !settings.MONGO_APP_PASSWORD || !settings.MONGO_ROOT_PASSWORD) {
  throw new Error("The MongoDB credentials file does not match the local database.");
}

if (process.argv.includes("--upgrade-existing")) {
  const container = "thinq-rbac-mongo-1";
  const command = execFileSync("docker", ["inspect", "--format", '{{json .Config.Cmd}} {{index .Config.Labels "com.docker.compose.project"}}', container], { encoding: "utf8" });
  if (!command.endsWith(" thinq-rbac\n") || !command.includes('"--replSet"') || command.includes('"--auth"') || command.includes('"--keyFile"')) {
    throw new Error("Start the previous project MongoDB container before using --upgrade-existing.");
  }
  const script = "globalThis.thinqBootstrap = " + JSON.stringify(settings) + ";\n" + readFileSync("scripts/mongo-bootstrap.js", "utf8");
  try {
    execFileSync("docker", ["exec", "-i", container, "mongosh", "--quiet", "mongodb://127.0.0.1:27017/?directConnection=true", "--file", "/dev/stdin"], { input: script, stdio: ["pipe", "pipe", "pipe"] });
  } catch {
    throw new Error("Could not provision database users on the existing server. The configured container has not been replaced.");
  }
}

uri.username = "thinq_api";
uri.password = settings.MONGO_APP_PASSWORD;
uri.searchParams.set("authSource", database);
const updated = original.replace(/^MONGODB_URI=.*$/m, "MONGODB_URI=" + uri.toString());
writeFileSync(backendPath, updated, { mode: 0o600 });
console.log("Local MongoDB credentials configured.");
