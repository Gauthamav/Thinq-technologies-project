import { Router } from "express";
import type { ClientSession } from "mongoose";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { AuditLog, AuthSession, Branch, Notification, Permission, Role, RolePermission, SystemGuard, User } from "../../config/database.js";
import { authorizedWrite, originPolicy, requireAdmin, respondError } from "../auth/routes.js";
import { listRoles, pagination } from "../roles/validation.js";
import { permissionCatalogue } from "../../authorization/catalogue.js";

const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase());
const status = z.enum(["ACTIVE", "INACTIVE"]);
const list = z.object({ ...pagination, search: z.string().trim().max(100).default(""), status: status.optional(), roleId: id.optional(), branchId: id.optional() }).strict();
const assignment = z.object({ roleId: id, branchId: id.nullable() }).strict();
const employee = assignment.extend({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(8).refine(value => Buffer.byteLength(value) <= 72),
});
const regex = (value: string) => new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
const pageInfo = (page: number, limit: number, total: number) => ({ page, limit, total, totalPages: Math.ceil(total / limit) });
function duplicate(error: unknown) { return error instanceof mongoose.mongo.MongoServerError && error.code === 11000; }

async function presentUser(user: InstanceType<typeof User>, session?: ClientSession) {
  const role = await Role.findById(user.roleId).session(session ?? null);
  const branch = user.branchId && await Branch.findById(user.branchId).session(session ?? null);
  return {
    id: String(user._id), name: user.name, email: user.email, status: user.status,
    roleId: String(user.roleId), roleName: role?.name ?? null,
    branchId: user.branchId?.toString() ?? null, branchName: branch?.name ?? null,
    createdAt: user.createdAt, updatedAt: user.updatedAt,
  };
}

async function lockAssignment(roleId: string, branchId: string | null, session: ClientSession, oldRoleId = roleId) {
  const role = await Role.findOne({ _id: roleId, status: "ACTIVE" }).session(session);
  if (!role) return "ROLE_INACTIVE_ASSIGNMENT";
  if (branchId ? !await Branch.exists({ _id: branchId, status: "ACTIVE" }).session(session) : role.systemKey !== "SYSTEM_ADMIN") return "INVALID_BRANCH";
  for (const key of [...new Set([oldRoleId, roleId])].sort()) {
    await Role.updateOne({ _id: key }, { $inc: { assignmentFence: 1 } }, { session, timestamps: false });
  }
  return null;
}

function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

const reportTypes = z.enum(["role-summary", "permission-matrix", "role-assignments", "inactive-roles"]);

export function adminRoutes(secret: string, origin: string) {
  const router = Router();
  const admin = [originPolicy(origin), ...requireAdmin(secret)];

  router.post("/branches", ...admin, async (req, res) => {
    const input = z.object({ name: z.string().trim().min(1).max(100), code: z.string().trim().min(1).max(20).toUpperCase() }).strict().safeParse(req.body);
    if (!input.success) return respondError(res, 400, "VALIDATION_ERROR", "Enter a branch name and code.", input.error.issues);
    const actor = res.locals.actor;
    try {
      const branch = await authorizedWrite(res, "admin", async session => {
        const [saved] = await Branch.create([input.data], { session });
        const detail = { id: saved.id, name: saved.name, code: saved.code, status: saved.status, createdAt: saved.createdAt, updatedAt: saved.updatedAt };
        await AuditLog.create([{ actorId: actor.id, actorSnapshot: actor, eventType: "BRANCH_CREATED", targetType: "BRANCH", targetId: saved._id, after: detail, requestId: res.get("X-Request-Id") }], { session });
        return detail;
      });
      return res.status(201).json({ success: true, branch });
    } catch (error) {
      if (duplicate(error)) return respondError(res, 409, "DUPLICATE_BRANCH_CODE", "A branch with this code already exists.");
      throw error;
    }
  });

  router.get("/users", ...admin, async (req, res) => {
    const input = list.safeParse(req.query);
    if (!input.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid employee filters.", input.error.issues);
    const { page, limit, search, ...fields } = input.data;
    const filter = { ...fields, ...(search && { $or: [{ name: regex(search) }, { email: regex(search) }] }) };
    const [users, total] = await Promise.all([User.find(filter).sort({ name: 1, _id: 1 }).skip((page - 1) * limit).limit(limit), User.countDocuments(filter)]);
    return res.json({ success: true, items: await Promise.all(users.map(user => presentUser(user))), pagination: pageInfo(page, limit, total) });
  });

  router.get("/users/:id", ...admin, async (req, res) => {
    const key = id.safeParse(req.params.id);
    if (!key.success) return respondError(res, 400, "VALIDATION_ERROR", "Enter a valid employee ID.", key.error.issues);
    const user = await User.findById(key.data);
    if (!user) return respondError(res, 404, "USER_NOT_FOUND", "Employee not found.");
    return res.json({ success: true, user: await presentUser(user) });
  });

  router.post("/users", ...admin, async (req, res) => {
    const input = employee.safeParse(req.body);
    if (!input.success) return respondError(res, 400, "VALIDATION_ERROR", "Enter a name, valid email, password of 8–72 bytes, and assignment.", input.error.issues);
    const { password, ...fields } = input.data;
    const passwordHash = await bcrypt.hash(password, 12);
    const actor = res.locals.actor;
    try {
      const user = await authorizedWrite(res, "admin", async session => {
        const denied = await lockAssignment(fields.roleId, fields.branchId, session);
        if (denied) return denied;
        const [created] = await User.create([{ ...fields, passwordHash }], { session });
        const after = await presentUser(created, session);
        await AuditLog.create([{ actorId: actor.id, actorSnapshot: actor, eventType: "USER_CREATED", targetType: "USER", targetId: created._id, after, requestId: res.get("X-Request-Id") }], { session });
        return after;
      });
      if (typeof user === "string") return respondError(res, user === "INVALID_BRANCH" ? 400 : 409, user, "Select an active role and a valid branch.");
      return res.status(201).json({ success: true, user });
    } catch (error) {
      if (duplicate(error)) return respondError(res, 409, "DUPLICATE_EMAIL", "An employee with this email already exists.");
      throw error;
    }
  });

  router.patch("/users/:id/:operation", ...admin, async (req, res) => {
    const key = id.safeParse(req.params.id);
    const operation = req.params.operation;
    const input = operation === "assignment" ? assignment.safeParse(req.body) : z.object({ status }).strict().safeParse(req.body);
    if (!key.success || !input.success || (operation !== "assignment" && operation !== "status")) return respondError(res, 400, "VALIDATION_ERROR", "Invalid employee change.");
    const actor = res.locals.actor;
    const data = input.data;
    const result = await authorizedWrite(res, "admin", async session => {
      await SystemGuard.updateOne({ _id: "ADMIN_INVARIANT" }, { $inc: { revision: 1 } }, { session, upsert: true });
      const user = await User.findById(key.data).session(session);
      if (!user) return "USER_NOT_FOUND";
      const before = await presentUser(user, session);
      if ("roleId" in data && before.roleId === data.roleId && before.branchId === data.branchId) return before;
      if ("status" in data && before.status === data.status) return before;
      const adminRole = await Role.findOne({ systemKey: "SYSTEM_ADMIN", status: "ACTIVE" }).session(session).orFail();
      if (before.status === "ACTIVE" && before.roleId === adminRole.id &&
        (("roleId" in data && data.roleId !== adminRole.id) || ("status" in data && data.status === "INACTIVE")) &&
        await User.countDocuments({ roleId: adminRole._id, status: "ACTIVE" }).session(session) <= 1) return "LAST_ACTIVE_ADMIN";
      if ("roleId" in data || data.status === "ACTIVE") {
        const denied = await lockAssignment("roleId" in data ? data.roleId : before.roleId, "branchId" in data ? data.branchId : before.branchId, session, before.roleId);
        if (denied) return denied;
      }
      await User.updateOne({ _id: user._id }, { $set: data }, { session });
      if ("status" in data) {
        // Also clear any sessions retained by older versions when reactivating an account.
        await AuthSession.deleteMany({ userId: user._id }, { session });
      }
      const after = await presentUser(await User.findById(user._id).session(session).orFail(), session);
      const events = [
        ...(before.roleId !== after.roleId ? ["USER_ROLE_CHANGED"] : []),
        ...(before.branchId !== after.branchId ? ["USER_BRANCH_CHANGED"] : []),
        ...(before.status !== after.status ? ["USER_STATUS_CHANGED"] : []),
      ];
      await AuditLog.insertMany(events.map(eventType => ({ actorId: actor.id, actorSnapshot: actor, eventType, targetType: "USER", targetId: user._id, before, after, requestId: res.get("X-Request-Id") })), { session });
      return after;
    });
    if (typeof result === "string") {
      const messages = { USER_NOT_FOUND: "Employee not found.", LAST_ACTIVE_ADMIN: "At least one administrator must remain active.", INVALID_BRANCH: "Select an active branch.", ROLE_INACTIVE_ASSIGNMENT: "Select an active role." };
      return respondError(res, result === "USER_NOT_FOUND" ? 404 : result === "INVALID_BRANCH" ? 400 : 409, result, messages[result]);
    }
    return res.json({ success: true, user: result });
  });

  router.get("/audit-logs", ...admin, async (req, res) => {
    const input = z.object({ ...pagination, targetType: z.string().max(40).optional(), targetId: id.optional(), actorId: id.optional(), eventType: z.string().max(60).optional(), from: z.iso.datetime().optional(), to: z.iso.datetime().optional() }).strict().safeParse(req.query);
    if (!input.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid audit filters.", input.error.issues);
    const { page, limit, from, to, ...fields } = input.data;
    const filter = { ...fields, ...((from || to) && { createdAt: { ...(from && { $gte: new Date(from) }), ...(to && { $lte: new Date(to) }) } }) };
    const [rows, total] = await Promise.all([AuditLog.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), AuditLog.countDocuments(filter)]);
    return res.json({ success: true, items: rows.map(({ _id, __v, ...row }) => ({ id: String(_id), ...row })), pagination: pageInfo(page, limit, total) });
  });

  router.get("/notifications", ...admin, async (req, res) => {
    const input = z.object({ ...pagination, eventType: z.string().max(60).optional(), targetRoleId: id.optional() }).strict().safeParse(req.query);
    if (!input.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid notification filters.", input.error.issues);
    const { page, limit, ...filter } = input.data;
    const [rows, total] = await Promise.all([Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Notification.countDocuments(filter)]);
    return res.json({ success: true, items: rows.map(({ _id, __v, ...row }) => ({ id: String(_id), ...row })), pagination: pageInfo(page, limit, total) });
  });

  router.get(["/reports/:report", "/reports/:report/export"], ...admin, async (req, res) => {
    const report = reportTypes.safeParse(req.params.report);
    if (!report.success) return respondError(res, 404, "NOT_FOUND", "Report not found.");
    const exporting = req.path.endsWith("/export");
    const reportQuery = {
      "role-summary": listRoles,
      "inactive-roles": listRoles.omit({ status: true }),
      "role-assignments": list,
      "permission-matrix": z.object({
        ...pagination, roleId: id.optional(),
        module: z.enum(Object.keys(permissionCatalogue) as [string, ...string[]]).optional(),
      }).strict(),
    }[report.data];
    if (exporting && ("page" in req.query || "limit" in req.query)) {
      return respondError(res, 400, "VALIDATION_ERROR", "Exports do not accept pagination.");
    }
    const query = reportQuery.safeParse(req.query);
    if (!query.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid report filters.", query.error.issues);
    const fields = query.data;
    const { page, limit } = fields;
    const search = "search" in fields ? fields.search : "";
    const state = "status" in fields ? fields.status : undefined;
    const roleId = "roleId" in fields ? fields.roleId : undefined;
    const branchId = "branchId" in fields ? fields.branchId : undefined;
    const branchScope = "branchScope" in fields ? fields.branchScope : undefined;
    const module = "module" in fields ? fields.module : undefined;
    const sortBy = "sortBy" in fields ? fields.sortBy : "name";
    const sortOrder = "sortOrder" in fields ? fields.sortOrder : "asc";
    const skip = exporting ? 0 : (page - 1) * limit;
    const take = exporting ? 10001 : limit;
    let items: Record<string, unknown>[];
    let total: number;
    let columns: string[];
    if (report.data === "role-assignments") {
      const filter = { ...(roleId && { roleId }), ...(branchId && { branchId }), ...(state && { status: state }), ...(search && { $or: [{ name: regex(search) }, { email: regex(search) }] }) };
      const [users, count] = await Promise.all([User.find(filter).sort({ name: 1, _id: 1 }).skip(skip).limit(take), User.countDocuments(filter)]);
      items = await Promise.all(users.map(user => presentUser(user)));
      total = count;
      columns = ["name", "email", "roleName", "branchName", "status"];
    } else {
      const filter = {
        ...(roleId && { _id: new mongoose.Types.ObjectId(roleId) }), ...(branchScope && { branchScope }),
        ...(report.data === "inactive-roles" ? { status: "INACTIVE" } : state && { status: state }),
        ...(search && { nameKey: regex(search) }),
      };
      const direction = sortOrder === "asc" ? 1 : -1;
      const field = sortBy === "name" ? "nameKey" : sortBy;
      const counts: mongoose.PipelineStage.FacetPipelineStage[] = [
        { $lookup: { from: "users", localField: "_id", foreignField: "roleId", pipeline: [{ $count: "total" }], as: "assigned" } },
        { $set: { userCount: { $ifNull: [{ $first: "$assigned.total" }, 0] } } },
      ];
      const [data] = await Role.aggregate([{ $match: filter }, { $facet: {
        rows: [...(sortBy === "userCount" ? counts : []), { $sort: { [field]: direction, _id: direction } }, { $skip: skip }, { $limit: take },
          ...(sortBy === "userCount" ? [] : counts),
          { $project: { name: 1, description: 1, status: 1, branchScope: 1, approvalLevel: 1, approvalLimit: { $toString: "$approvalLimit" }, userCount: 1, selectedBranchIds: 1, revision: 1, createdAt: 1, updatedAt: 1, isProtected: { $eq: ["$systemKey", "SYSTEM_ADMIN"] } } }],
        totals: [{ $count: "count" }],
      } }]);
      total = data.totals[0]?.count ?? 0;
      items = data.rows.map(({ _id, ...row }: { _id: unknown; [key: string]: unknown }) => ({ id: String(_id), ...row }));
      columns = ["name", "description", "status", "branchScope", "approvalLevel", "approvalLimit", "userCount", "createdAt"];
      if (report.data === "permission-matrix") {
        const documents = await RolePermission.find({ roleId: { $in: items.map(item => item.id) } }).lean();
        const catalog = await Permission.find(module ? { module } : {}).sort({ module: 1, action: 1 }).lean();
        const byRole = new Map(documents.map(row => [String(row.roleId), new Set(row.permissionIds.map(String))]));
        const matrix = items.map(item => {
          const grants = byRole.get(String(item.id));
          const permissions = catalog.map(p => ({ module: p.module, action: p.action, granted: grants?.has(String(p._id)) ?? false }));
          const granted = new Map<string, string[]>();
          for (const permission of permissions) {
            if (permission.granted) granted.set(permission.module, [...(granted.get(permission.module) ?? []), permission.action]);
          }
          return {
            roleId: item.id, roleName: item.name, revision: item.revision, isProtected: item.isProtected, permissions,
            grants: Array.from(granted, ([module, actions]) => ({ module, actions })),
          };
        });
        if (!exporting) return res.json({ success: true, items: matrix, catalogue: permissionCatalogue, pagination: pageInfo(page, limit, total) });
        if (total > 10000 || matrix.length * catalog.length > 10000) return respondError(res, 400, "EXPORT_LIMIT_EXCEEDED", "Narrow the filters before exporting.");
        items = matrix.flatMap(row => row.permissions.map(permission => ({ roleName: row.roleName, ...permission })));
        columns = ["roleName", "module", "action", "granted"];
      }
    }
    if (!exporting) return res.json({ success: true, items, pagination: pageInfo(page, limit, total) });
    if (total > 10000) return respondError(res, 400, "EXPORT_LIMIT_EXCEEDED", "Narrow the filters before exporting.");
    return res.type("text/csv; charset=utf-8").attachment(report.data + ".csv").send(
      [columns.map(csvCell).join(","), ...items.map(row => columns.map(column => csvCell(row[column])).join(","))].join("\r\n") + "\r\n",
    );
  });
  return router;
}
