const settings = globalThis.thinqBootstrap ?? process.env;
const rootUser = "thinq_bootstrap";
const appUser = "thinq_api";
const databaseName = settings.MONGO_APP_DATABASE;
const rootPassword = settings.MONGO_ROOT_PASSWORD;
const appPassword = settings.MONGO_APP_PASSWORD;

if (!databaseName || !rootPassword || !appPassword) quit(1);
const admin = db.getSiblingDB("admin");
const hello = admin.runCommand({ hello: 1 });
if (!hello.isWritablePrimary) {
  if (hello.isreplicaset) {
    try { admin.runCommand({ replSetInitiate: { _id: "rs0", members: [{ _id: 0, host: "localhost:27017" }] } }); }
    catch (_) { /* The next health check retries after election or initialization. */ }
  }
  quit(1);
}

function authenticated(database, user, password) {
  try {
    const status = database.auth(user, password);
    return status === 1 || status === true || status?.ok === 1;
  } catch (_) { return false; }
}

const rootAccount = { user: rootUser, pwd: rootPassword, roles: ["root"] };
if (!authenticated(admin, rootUser, rootPassword)) {
  admin.createUser(rootAccount, { w: "majority" });
  if (!authenticated(admin, rootUser, rootPassword)) quit(1);
}

const app = db.getSiblingDB(databaseName);
if (!app.getUser(appUser)) app.createUser({ user: appUser, pwd: appPassword, roles: ["readWrite"] }, { w: "majority" });
if (!authenticated(app, appUser, appPassword)) quit(1);
