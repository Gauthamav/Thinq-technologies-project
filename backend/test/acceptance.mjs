import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { createApp } from "../dist/app.js";
import { AuditLog, AuthSession, Loan, Notification, Role, RolePermission, User, connectDatabase } from "../dist/config/database.js";

const uri = new URL(process.env.MONGODB_URI);
assert.equal(uri.hostname, "127.0.0.1", "The acceptance suite requires local MongoDB.");
assert.equal(uri.port, "27018", "The acceptance suite requires the project Docker MongoDB port.");
uri.pathname = "/thinq_acceptance_" + randomBytes(8).toString("hex");
if (uri.username) {
  const secrets = new URL("../.env.mongo", import.meta.url);
  assert.ok(existsSync(secrets), "Local MongoDB bootstrap credentials are required for the isolated test database.");
  const { MONGO_ROOT_PASSWORD } = parseEnv(readFileSync(secrets, "utf8"));
  assert.ok(MONGO_ROOT_PASSWORD);
  uri.username = "thinq_bootstrap";
  uri.password = MONGO_ROOT_PASSWORD;
  uri.searchParams.set("authSource", "admin");
}
process.env.MONGODB_URI = uri.toString();
const secret = randomBytes(32).toString("hex");
const adminPassword = randomBytes(18).toString("hex");
const employeePassword = randomBytes(18).toString("hex");
const origin = "http://localhost:5173";
const adminEmail = "acceptance-admin@example.test";
Object.assign(process.env, { ADMIN_EMAIL: adminEmail, ADMIN_PASSWORD: adminPassword });

let server;
let checkCount = 0;
try {
  for (const script of ["admin", "admin", "demo", "demo"]) {
    execFileSync(process.execPath, ["backend/dist/seeds/" + script + ".js"], { stdio: "inherit" });
  }
  await connectDatabase();
  assert.equal(await User.countDocuments(), 1, "Admin seed is idempotent.");
  assert.equal(await Loan.countDocuments(), 4, "Demo seed is idempotent.");
  await Promise.all([AuditLog.init(), Notification.init(), Role.init()]);
  server = createApp({ sessionSecret: secret, trustedOrigin: origin }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const baseUrl = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const vars = { baseUrl, trustedOrigin: origin, adminEmail, adminPassword, employeePassword };
  const expand = value => value.replace(/\{\{([^}]+)\}\}/g, (_, key) => vars[key]);
  const request = (path, { method = "GET", data, token = vars.adminToken, requestOrigin = origin } = {}) => fetch(baseUrl + path, {
    method, headers: { Origin: requestOrigin, "Content-Type": "application/json", ...(token && { Cookie: "access_token=" + token }) },
    ...(data !== undefined && { body: JSON.stringify(data) }),
  });
  const responseStatus = async (response, expected, label) => {
    const result = await response;
    assert.equal(result.status, expected, label);
    checkCount++;
    return result;
  };

  const collection = JSON.parse(readFileSync(new URL("../../postman/collection.json", import.meta.url), "utf8"));
  for (const item of collection.item) {
    const spec = item.request;
    const scripts = item.event[0].script.exec;
    const status = Number(scripts[0].match(/HTTP (\d+)/)[1]);
    const result = await responseStatus(fetch(expand(spec.url), {
      method: spec.method, headers: Object.fromEntries(spec.header.map(header => [header.key, expand(header.value)])),
      ...(spec.body && { body: expand(spec.body.raw) }),
    }), status, item.name);
    const raw = await result.text();
    for (const script of scripts.slice(1)) {
      const captured = script.match(/set\("([^"]+)", pm.response.json\(\)\.([a-z.]+)\)/i);
      if (captured) vars[captured[1]] = captured[2].split(".").reduce((record, key) => record[key], JSON.parse(raw));
      const cookie = script.match(/set\("([^"]+Token)"/);
      if (cookie) vars[cookie[1]] = result.headers.get("set-cookie").match(/access_token=([^;]+)/)[1];
      if (script.includes('set("run"')) vars.run = String(Date.now());
      if (script.includes("38 pairs")) assert.equal(JSON.parse(raw).items.flatMap(row => row.actions).length, 38);
      if (script.includes("Only assigned branch")) {
        const items = JSON.parse(raw).items;
        assert.ok(items.length && items.every(row => row.branchId === vars.branchId));
      }
      if (script.includes("Protected admin")) assert.equal(JSON.parse(raw).access.isSystemAdmin, true);
      if (script.includes("Clone starts inactive")) assert.equal(JSON.parse(raw).role.status, "INACTIVE");
      if (script.includes("CSV attachment")) assert.match(result.headers.get("content-type"), /text\/csv/);
    }
  }

  const rolePath = "/roles/" + vars.roleId;
  const admin = (await (await request("/auth/me")).json()).user;
  const getRole = async () => (await (await request(rolePath)).json()).role;
  const employee = { token: vars.employeeToken };
  const patch = (path, data, token) => request(path, { method: "PATCH", data, token });
  const put = (path, data) => request(path, { method: "PUT", data });
  const post = (path, data, token) => request(path, { method: "POST", data, token });
  const approval = { module: "LOAN", actions: ["VIEW", "APPROVE"] };
  const customer = { module: "CUSTOMER", actions: ["VIEW"] };
  const payload = (role, changes) => ({
    name: role.name, description: role.description, status: role.status, branchScope: role.branchScope,
    selectedBranchIds: role.selectedBranchIds, approvalLevel: role.approvalLevel, approvalLimit: role.approvalLimit,
    permissions: role.permissions, expectedRevision: role.revision, ...changes,
  });

  await responseStatus(request("/roles", { token: null }), 401, "Anonymous admin access denied");
  await responseStatus(request("/roles", employee), 403, "Employee cannot manage roles");
  await responseStatus(request("/auth/me", { token: "invalid" }), 401, "Invalid token rejected");
  const expired = jwt.sign({}, secret, { algorithm: "HS256", subject: admin.id, issuer: "thinq-rbac", audience: "thinq-erp", expiresIn: -1 });
  await responseStatus(request("/auth/me", { token: expired }), 401, "Expired token rejected");
  const logoutLogin = await responseStatus(post("/auth/login", { email: adminEmail, password: adminPassword }, null), 200, "Create an independent session for logout");
  const logoutToken = logoutLogin.headers.get("set-cookie").match(/access_token=([^;]+)/)[1];
  const logout = await responseStatus(post("/auth/logout", {}, logoutToken), 200, "Logout clears the browser session");
  assert.match(logout.headers.get("set-cookie"), /^access_token=;/);
  await responseStatus(request("/auth/me", { token: logoutToken }), 401, "Signed-out token is revoked on the server");
  await responseStatus(request("/auth/me"), 200, "A separate session remains active");

  await responseStatus(request("/auth/logout", { method: "POST", requestOrigin: "https://example.test" }), 403, "Origin mismatch denied");
  const validation = await responseStatus(post("/roles", { name: "", permissions: [] }), 400, "Invalid role validation");
  const validated = await validation.json();
  assert.ok(validated.error.details.some(item => item.field === "name"));
  assert.equal(validated.error.requestId, validation.headers.get("x-request-id"));
  await responseStatus(post("/roles", { name: "Unknown action", permissions: [{ module: "DASHBOARD", actions: ["DELETE"] }] }), 400, "Unsupported grant rejected");
  await responseStatus(post("/roles", { name: "Duplicate action", permissions: [{ module: "CUSTOMER", actions: ["VIEW", "VIEW"] }] }), 400, "Duplicate grant rejected");
  await responseStatus(post("/roles", { name: "Bad branch", branchScope: "SELECTED_BRANCHES", selectedBranchIds: ["000000000000000000000001"], permissions: [customer] }), 400, "Invalid branch rejected");
  await responseStatus(post("/roles", { name: "Bad amount", approvalLimit: "12.345", permissions: [customer] }), 400, "Excessive amount precision rejected");
  await responseStatus(patch("/roles/" + admin.roleId + "/status", { status: "INACTIVE", expectedRevision: 0 }), 409, "System role protected");
  await responseStatus(patch("/users/" + admin.id + "/status", { status: "INACTIVE" }), 409, "Last administrator protected");

  let role = await getRole();
  const changes = { branchScope: "SELECTED_BRANCHES", selectedBranchIds: [vars.branchId], permissions: [customer, approval] };
  const race = await Promise.all([put(rolePath, payload(role, changes)), put(rolePath, payload(role, { ...changes, description: "Concurrent edit" }))]);
  assert.deepEqual(race.map(item => item.status).sort(), [200, 409], "Only one concurrent writer can use the same revision.");
  checkCount += race.length;
  await responseStatus(request("/customers/" + vars.customerId, employee), 200, "Selected branch grants access after employee transfers");
  await responseStatus(request("/customers/" + vars.otherCustomerId, employee), 404, "Unselected branch remains hidden");
  await responseStatus(request("/customers?branchId=" + vars.otherBranchId, employee), 403, "Explicit forbidden branch filter denied");

  role = await getRole();
  const inactiveRole = await responseStatus(post(rolePath + "/clone", { name: "Inactive test role", expectedRevision: role.revision }), 201, "Clone for inactive assignment test");
  const cloned = (await inactiveRole.json()).role;
  assert.equal(cloned.userCount, 0);
  await responseStatus(patch("/users/" + vars.userId + "/assignment", { roleId: cloned.id, branchId: vars.branchId }), 409, "Inactive role assignment denied");

  const assignable = await responseStatus(post("/roles", { name: "=Formula role", permissions: [customer] }), 201, "Create role for race and CSV checks");
  const assignableRole = (await assignable.json()).role;
  const csv = await responseStatus(request("/reports/role-summary/export?search=Formula"), 200, "Filtered CSV export");
  assert.match(await csv.text(), /"'=Formula role"/);
  const assignments = await Promise.all([
    patch("/users/" + vars.userId + "/assignment", { roleId: assignableRole.id, branchId: vars.branchId }),
    patch("/roles/" + assignableRole.id + "/status", { status: "INACTIVE", expectedRevision: 0 }),
  ]);
  assert.ok([200, 409].includes(assignments[0].status));
  assert.equal(assignments[1].status, 200);
  checkCount += assignments.length;
  const finalAssignment = await User.findById(vars.userId).orFail();
  assert.equal(String(finalAssignment.roleId) === assignableRole.id, assignments[0].status === 200);
  const recovery = await responseStatus(patch("/users/" + vars.userId + "/assignment", { roleId: vars.roleId, branchId: vars.otherBranchId }), 200, "Restore the current employee assignment");
  assert.equal((await recovery.json()).user.roleId, vars.roleId);

  const beforeRollback = { role, logs: await AuditLog.countDocuments(), notifications: await Notification.countDocuments(), grants: await RolePermission.countDocuments() };
  await mongoose.connection.db.command({ collMod: "notifications", validator: { eventType: "TEST_REJECT" } });
  await responseStatus(put(rolePath + "/permissions", { expectedRevision: role.revision, permissions: [approval] }), 500, "Failed event write aborts the whole transaction");
  assert.deepEqual(await getRole(), beforeRollback.role);
  assert.equal(await AuditLog.countDocuments(), beforeRollback.logs);
  assert.equal(await Notification.countDocuments(), beforeRollback.notifications);
  assert.equal(await RolePermission.countDocuments(), beforeRollback.grants);
  await mongoose.connection.db.command({ collMod: "notifications", validator: {} });

  await responseStatus(put(rolePath, payload(role, { branchScope: "ALL_BRANCHES", selectedBranchIds: [], approvalLevel: 1, approvalLimit: null })), 200, "Enable all branches and unset loan cap");
  await responseStatus(request("/customers/" + vars.otherCustomerId, employee), 200, "All branches includes other branch");
  const loans = await Loan.find();
  const cheap = loans.find(loan => loan.amount.toString() === "10000.00");
  const costly = loans.find(loan => loan.amount.toString() === "75000.00");
  const approve = (loan, data = {}) => post("/loans/" + loan.id + "/approve", data, vars.employeeToken);
  const missingCap = await responseStatus(approve(cheap), 403, "Missing limit denies approval");
  assert.equal((await missingCap.json()).error.code, "APPROVAL_LIMIT_NOT_CONFIGURED");
  role = await getRole();
  await responseStatus(put(rolePath, payload(role, { approvalLevel: 0, approvalLimit: "50000.00" })), 200, "Set insufficient approval level");
  assert.equal((await (await responseStatus(approve(cheap), 403, "Insufficient level denies approval")).json()).error.code, "APPROVAL_LEVEL_INSUFFICIENT");
  role = await getRole();
  await responseStatus(put(rolePath, payload(role, { approvalLevel: 1 })), 200, "Set sufficient approval level");
  await responseStatus(approve(costly), 403, "Over-limit loan denied");
  let signalWrite;
  let releaseWrite;
  const writeReached = new Promise(resolve => { signalWrite = resolve; });
  const waitForRevocation = new Promise(resolve => { releaseWrite = resolve; });
  const employeeSessionId = jwt.decode(vars.employeeToken).jti;
  const originalUpdate = AuthSession.updateOne;
  let delayed = false;
  AuthSession.updateOne = function (filter, ...args) {
    if (!delayed && filter._id === employeeSessionId) {
      delayed = true;
      signalWrite();
      return waitForRevocation.then(() => originalUpdate.call(this, filter, ...args));
    }
    return originalUpdate.call(this, filter, ...args);
  };
  const inFlight = approve(cheap);
  const timeout = setTimeout(releaseWrite, 5000);
  try {
    await Promise.race([writeReached, inFlight.then(() => assert.fail("Approval skipped the write authorization check."))]);
    role = await getRole();
    await responseStatus(put(rolePath + "/permissions", {
      expectedRevision: role.revision, permissions: [{ module: "LOAN", actions: ["VIEW"] }],
    }), 200, "Revoke approval after the request's first permission check");
    releaseWrite();
    await responseStatus(inFlight, 403, "In-flight approval cannot use the revoked grant");
    assert.equal((await Loan.findById(cheap.id)).status, "PENDING");
  } finally {
    clearTimeout(timeout);
    releaseWrite();
    AuthSession.updateOne = originalUpdate;
  }
  role = await getRole();
  await responseStatus(put(rolePath + "/permissions", { expectedRevision: role.revision, permissions: [customer, approval] }), 200, "Restore loan approval for later checks");

  await responseStatus(approve(cheap, { amount: "1.00" }), 400, "Approval amount override denied");
  await responseStatus(approve(cheap), 200, "In-limit loan approved");
  await responseStatus(approve(cheap), 409, "Already-approved loan rejected");

  const employeeCredentials = { email: "employee-" + vars.run + "@example.test", password: employeePassword };
  const extraLogin = await responseStatus(post("/auth/login", employeeCredentials, null), 200, "Employee creates a second session");
  const extraToken = extraLogin.headers.get("set-cookie").match(/access_token=([^;]+)/)[1];
  await mongoose.connection.db.command({ collMod: "audit_logs", validator: { eventType: "TEST_REJECT" } });
  try {
    await responseStatus(patch("/users/" + vars.userId + "/status", { status: "INACTIVE" }), 500, "Failed deactivation rolls back session revocation");
    await responseStatus(request("/auth/me", employee), 200, "Failed deactivation preserves the original session");
  } finally {
    await mongoose.connection.db.command({ collMod: "audit_logs", validator: {} });
  }
  await responseStatus(patch("/users/" + vars.userId + "/status", { status: "INACTIVE" }), 200, "Deactivate employee and revoke every session");
  assert.equal(await AuthSession.countDocuments({ userId: vars.userId }), 0);
  await responseStatus(request("/auth/me", employee), 401, "Deactivated employee's original token is revoked");
  await responseStatus(patch("/users/" + vars.userId + "/status", { status: "ACTIVE" }), 200, "Reactivate employee");
  for (const token of [employee.token, extraToken]) {
    await responseStatus(request("/auth/me", { token }), 401, "Reactivation cannot restore a revoked session");
  }
  await responseStatus(post("/auth/login", employeeCredentials, null), 200, "Reactivated employee can sign in again");

  const second = await responseStatus(post("/users", {
    name: "Second administrator", email: "second-admin@example.test", password: employeePassword, roleId: admin.roleId, branchId: null,
  }), 201, "Second administrator creation");
  const secondAdmin = (await second.json()).user;
  const secondLogin = await responseStatus(post("/auth/login", { email: secondAdmin.email, password: employeePassword }, null), 200, "Second administrator sign-in");
  const secondToken = secondLogin.headers.get("set-cookie").match(/access_token=([^;]+)/)[1];
  const deactivations = await Promise.all([
    patch("/users/" + admin.id + "/status", { status: "INACTIVE" }, vars.adminToken),
    patch("/users/" + secondAdmin.id + "/status", { status: "INACTIVE" }, secondToken),
  ]);
  assert.deepEqual(deactivations.map(item => item.status).sort(), [200, 409], "Concurrent administrator changes leave one active.");
  checkCount += deactivations.length;
  assert.equal(await User.countDocuments({ roleId: admin.roleId, status: "ACTIVE" }), 1);
  let throttled = false;
  for (let attempt = 0; attempt < 21; attempt++) {
    const login = await post("/auth/login", { email: "invalid@example.test", password: "incorrect password" }, null);
    assert.ok([401, 429].includes(login.status));
    checkCount++;
    if (login.status === 429) { throttled = true; break; }
  }
  assert.ok(throttled, "Repeated invalid sign-in attempts are rate-limited.");

  console.log(`${checkCount} HTTP acceptance checks passed, plus seed, rollback, authorization, and concurrency assertions.`);
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
