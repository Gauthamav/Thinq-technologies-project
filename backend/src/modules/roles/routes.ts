import mongoose from "mongoose";
import type { ClientSession, PipelineStage, Types } from "mongoose";
import { Router } from "express";
import type { Response } from "express";
import { z } from "zod";
import { AuditLog, Branch, Notification, Permission, Role, RolePermission, User } from "../../config/database.js";
import { authorizedWrite, originPolicy, requireAdmin, respondError } from "../auth/routes.js";
import { cloneRole, createRole, editRole, listRoles, pagination, replaceGrants, validGrants } from "./validation.js";

type RoleRecord = {
  _id: Types.ObjectId;
  name: string;
  description: string;
  status: string;
  systemKey?: string | null;
  branchScope: string;
  selectedBranchIds: Types.ObjectId[];
  approvalLevel: number;
  approvalLimit?: Types.Decimal128 | null;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
  userCount?: number;
};

function serializeRole(role: RoleRecord) {
  return {
    id: String(role._id), name: role.name, description: role.description, status: role.status,
    isProtected: role.systemKey === "SYSTEM_ADMIN", branchScope: role.branchScope,
    selectedBranchIds: role.selectedBranchIds.map(String), approvalLevel: role.approvalLevel,
    approvalLimit: role.approvalLimit?.toString() ?? null, revision: role.revision,
    createdAt: role.createdAt, updatedAt: role.updatedAt, userCount: role.userCount ?? 0,
  };
}

function pageInfo(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

const roleId = z.string().regex(/^[a-f0-9]{24}$/i);
const transactionOptions = {
  readConcern: { level: "snapshot" }, readPreference: "primary", writeConcern: { w: "majority" },
} as const;

async function roleDetail(role: RoleRecord, session: ClientSession) {
  const permissionRecord = await RolePermission.findOne({ roleId: role._id }).session(session).orFail();
  const grants = await Permission.find({ _id: { $in: permissionRecord.permissionIds } })
    .sort({ module: 1, action: 1 }).session(session);
  if (grants.length !== permissionRecord.permissionIds.length) throw new Error("Invalid permission references.");
  const byModule = new Map<string, string[]>();
  for (const { module, action } of grants) {
    const actions = byModule.get(module) ?? [];
    actions.push(action);
    byModule.set(module, actions);
  }
  const userCount = await User.countDocuments({ roleId: role._id }).session(session);
  return { ...serializeRole(role), userCount, permissions: Array.from(byModule, ([module, actions]) => ({ module, actions })) };
}

const roleErrors = {
  ROLE_NOT_FOUND: [404, "This role no longer exists."],
  PROTECTED_ROLE: [409, "The System Administrator role is protected."],
  REVISION_CONFLICT: [409, "This role changed. Reload it and try again."],
  INVALID_BRANCH: [400, "Every selected branch must be active."],
  PERMISSION_NOT_FOUND: [404, "A catalogue permission is missing."],
} as const;

function sendRole(response: Response, result: Awaited<ReturnType<typeof roleDetail>> | keyof typeof roleErrors, status = 200) {
  if (typeof result !== "string") return response.status(status).json({ success: true, role: result });
  const [httpStatus, message] = roleErrors[result];
  return respondError(response, httpStatus, result, message);
}

type RoleInput = z.infer<typeof createRole>;
type RoleDetail = Awaited<ReturnType<typeof roleDetail>>;

function validateConfiguration(response: Response, data: Pick<RoleInput, "permissions"> & Partial<Pick<RoleInput, "branchScope" | "selectedBranchIds">>) {
  if (!data.permissions.length) {
    respondError(response, 400, "MINIMUM_PERMISSION_REQUIRED", "Select at least one permission.");
    return false;
  }
  if (!validGrants(data.permissions)) {
    respondError(response, 400, "INVALID_PERMISSION_COMBINATION", "Select distinct supported module actions.");
    return false;
  }
  const ids = data.selectedBranchIds ?? [];
  if ((data.branchScope === "SELECTED_BRANCHES") !== Boolean(ids.length) || new Set(ids).size !== ids.length) {
    respondError(response, 400, "INVALID_BRANCH_SCOPE", "Selected Branches requires distinct branch IDs. Other scopes take no branch IDs.");
    return false;
  }
  return true;
}

async function findPermissions(permissions: RoleInput["permissions"], session: ClientSession) {
  const pairs = permissions.flatMap(({ module, actions }) => actions.map(action => ({ module, action })));
  const catalogue = await Permission.find({ $or: pairs }).session(session);
  return catalogue.length === pairs.length ? catalogue : null;
}

function duplicateName(error: unknown) {
  return error instanceof mongoose.mongo.MongoServerError && error.code === 11000 && error.keyPattern?.nameKey;
}

function recordContext(response: Response) {
  const actor: { id: string; name: string; email: string } = response.locals.actor;
  return { actor, requestId: String(response.getHeader("X-Request-Id")) };
}

async function recordAudit(context: ReturnType<typeof recordContext>, eventType: string, after: RoleDetail, session: ClientSession, before: RoleDetail | null = null) {
  await AuditLog.create([{
    actorId: context.actor.id, actorSnapshot: context.actor, requestId: context.requestId,
    targetType: "ROLE", targetId: after.id, eventType, before, after,
  }], { session });
}

async function recordNotification(context: ReturnType<typeof recordContext>, eventType: string, role: RoleDetail, message: string, session: ClientSession) {
  await Notification.create([{
    actorId: context.actor.id, requestId: context.requestId, targetRoleId: role.id, eventType, message,
  }], { session });
}

function samePermissions(first: RoleDetail["permissions"], second: RoleInput["permissions"]) {
  const pairs = (grants: RoleInput["permissions"]) =>
    grants.flatMap(({ module, actions }) => actions.map(action => module + "/" + action)).sort().join(",");
  return pairs(first) === pairs(second);
}

export function rolesRoutes(sessionSecret: string, trustedOrigin: string) {
  const router = Router();
  const adminOnly = [originPolicy(trustedOrigin), ...requireAdmin(sessionSecret)];

  router.get("/roles", ...adminOnly, async (request, response) => {
    const parsed = listRoles.safeParse(request.query);
    if (!parsed.success) return respondError(response, 400, "VALIDATION_ERROR", "Invalid role filters or pagination.", parsed.error.issues);
    const { page, limit, search, status, branchScope, sortBy, sortOrder } = parsed.data;
    const match = {
      ...(status && { status }),
      ...(branchScope && { branchScope }),
      ...(search && { nameKey: new RegExp(search.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }),
    };
    const userCount: PipelineStage.FacetPipelineStage[] = [{
      $lookup: {
        from: "users", localField: "_id", foreignField: "roleId", pipeline: [{ $count: "total" }], as: "assignments",
      },
    }, { $set: { userCount: { $ifNull: [{ $first: "$assignments.total" }, 0] } } }];
    const direction = sortOrder === "asc" ? 1 : -1;
    const sortField = sortBy === "name" ? "nameKey" : sortBy;
    const [result] = await Role.aggregate<{ items: RoleRecord[]; totals: { total: number }[] }>([
      { $match: match },
      { $facet: {
        items: [
          ...(sortBy === "userCount" ? userCount : []),
          { $sort: { [sortField]: direction, _id: direction } },
          { $skip: (page - 1) * limit }, { $limit: limit },
          ...(sortBy === "userCount" ? [] : userCount),
        ],
        totals: [{ $count: "total" }],
      } },
    ]);
    return response.json({
      success: true, items: result.items.map(serializeRole), pagination: pageInfo(page, limit, result.totals[0]?.total ?? 0),
    });
  });

  router.get("/permissions", ...adminOnly, async (request, response) => {
    if (Object.keys(request.query).length) return respondError(response, 400, "VALIDATION_ERROR", "This endpoint does not take filters.");
    const items = await Permission.aggregate([
      { $sort: { module: 1, action: 1 } },
      { $group: { _id: "$module", actions: { $push: "$action" } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, module: "$_id", actions: 1 } },
    ]);
    return response.json({ success: true, items });
  });

  router.get("/branches", ...adminOnly, async (request, response) => {
    const parsed = z.object({ ...pagination, search: z.string().trim().max(100).default("") }).strict().safeParse(request.query);
    if (!parsed.success) return respondError(response, 400, "VALIDATION_ERROR", "Invalid branch filters or pagination.", parsed.error.issues);
    const { page, limit, search } = parsed.data;
    const term = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const filter = search ? { $or: [{ name: term }, { code: term }] } : {};
    const [branches, total] = await Promise.all([
      Branch.find(filter).sort({ name: 1, _id: 1 }).skip((page - 1) * limit).limit(limit),
      Branch.countDocuments(filter),
    ]);
    const items = branches.map(({ _id, name, code, status, createdAt, updatedAt }) =>
      ({ id: String(_id), name, code, status, createdAt, updatedAt }));
    return response.json({ success: true, items, pagination: pageInfo(page, limit, total) });
  });

  router.post("/roles", ...adminOnly, async (request, response) => {
    const parsed = createRole.safeParse(request.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return respondError(response, 400, "VALIDATION_ERROR", issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message, parsed.error.issues);
    }
    const data = parsed.data;
    if (!validateConfiguration(response, data)) return;
    const ids = data.selectedBranchIds;

    const actor: { id: string; name: string; email: string } = response.locals.actor;
    const requestId = String(response.getHeader("X-Request-Id"));
    const { permissions, approvalLimit, ...fields } = data;
    try {
      const role = await authorizedWrite(response, "admin", async session => {
        if (ids.length && await Branch.countDocuments({ _id: { $in: ids }, status: "ACTIVE" }).session(session) !== ids.length) {
          return "INVALID_BRANCH";
        }
        const catalogue = await findPermissions(permissions, session);
        if (!catalogue) return "PERMISSION_NOT_FOUND";
        const [saved] = await Role.create([{
          ...fields, nameKey: fields.name.toLowerCase(), createdBy: actor.id,
          approvalLimit: approvalLimit === null ? null : mongoose.Types.Decimal128.fromString(approvalLimit),
        }], { session });
        await RolePermission.create([{ roleId: saved._id, permissionIds: catalogue.map(permission => permission._id) }], { session });
        const detail = { ...serializeRole(saved), permissions };
        await AuditLog.create([{
          actorId: actor.id, actorSnapshot: actor, targetType: "ROLE", targetId: saved._id,
          eventType: "ROLE_CREATED", after: detail, requestId,
        }], { session });
        await Notification.create([{
          actorId: actor.id, targetRoleId: saved._id, eventType: "ROLE_CREATED",
          message: `Role "${saved.name}" was created.`, requestId,
        }], { session });
        return detail;
      });
      if (role === "INVALID_BRANCH") return respondError(response, 400, role, "Every selected branch must be active.");
      if (role === "PERMISSION_NOT_FOUND") return respondError(response, 404, role, "A catalogue permission is missing.");
      return response.status(201).json({ success: true, role });
    } catch (error) {
      if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000 && error.keyPattern?.nameKey) {
        return respondError(response, 409, "DUPLICATE_ROLE_NAME", "A role with this name already exists.");
      }
      throw error;
    }
  });

  router.get("/roles/:id", ...adminOnly, async (request, response) => {
    const id = roleId.safeParse(request.params.id);
    if (!id.success || Object.keys(request.query).length) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID.");
    const result = await mongoose.connection.transaction(async session => {
      const role = await Role.findById(id.data).session(session);
      return role ? roleDetail(role, session) : "ROLE_NOT_FOUND";
    }, transactionOptions);
    return sendRole(response, result);
  });

  async function updateRole(response: Response, id: string, data: z.infer<typeof editRole> | z.infer<typeof replaceGrants>) {
    const context = recordContext(response);
    const fields = "name" in data ? data : null;
    try {
      const result = await authorizedWrite(response, "admin", async session => {
        const current = await Role.findById(id).session(session);
        if (!current) return "ROLE_NOT_FOUND";
        if (current.systemKey === "SYSTEM_ADMIN") return "PROTECTED_ROLE";
        if (current.revision !== data.expectedRevision) return "REVISION_CONFLICT";
        const before = await roleDetail(current, session);
        const grantsChanged = !samePermissions(before.permissions, data.permissions);
        const scopeChanged = fields !== null && (before.branchScope !== fields.branchScope ||
          [...before.selectedBranchIds].sort().join(",") !== [...fields.selectedBranchIds].sort().join(","));
        const levelChanged = fields !== null && fields.approvalLevel !== before.approvalLevel;
        const normalizedLimit = (value: string | null) => value?.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "") ?? null;
        const limitChanged = fields !== null && normalizedLimit(fields.approvalLimit) !== normalizedLimit(before.approvalLimit);
        const statusChanged = fields !== null && fields.status !== before.status;
        if (!grantsChanged && !scopeChanged && !levelChanged && !limitChanged && !statusChanged &&
          (!fields || (fields.name === before.name && fields.description === before.description))) return before;

        if (fields?.selectedBranchIds.length &&
          await Branch.countDocuments({ _id: { $in: fields.selectedBranchIds }, status: "ACTIVE" }).session(session) !== fields.selectedBranchIds.length) {
          return "INVALID_BRANCH";
        }
        const catalogue = grantsChanged ? await findPermissions(data.permissions, session) : [];
        if (!catalogue) return "PERMISSION_NOT_FOUND";
        const saved = await Role.findOneAndUpdate(
          { _id: current._id, revision: data.expectedRevision, systemKey: null },
          {
            ...(fields && { $set: {
                name: fields.name, nameKey: fields.name.toLowerCase(), description: fields.description,
                branchScope: fields.branchScope, selectedBranchIds: fields.selectedBranchIds, approvalLevel: fields.approvalLevel,
                approvalLimit: fields.approvalLimit === null ? null : mongoose.Types.Decimal128.fromString(fields.approvalLimit),
                status: fields.status,
            } }),
            $inc: { revision: 1, ...(statusChanged && { assignmentFence: 1 }) },
          }, { new: true, runValidators: true, session },
        );
        if (!saved) return "REVISION_CONFLICT";
        if (grantsChanged) {
          const result = await RolePermission.updateOne({ roleId: saved._id }, {
            $set: { permissionIds: catalogue.map(permission => permission._id) },
          }, { session });
          if (result.matchedCount !== 1) throw new Error("Role permissions were not found.");
        }
        const detail = await roleDetail(saved, session);
        if (fields) {
          await recordAudit(context, "ROLE_UPDATED", detail, session, before);
          await recordNotification(context, "ROLE_UPDATED", detail, `Role "${detail.name}" was updated.`, session);
        }
        if (grantsChanged) {
          await recordAudit(context, "PERMISSION_MODIFIED", detail, session, before);
          await recordNotification(context, "PERMISSION_CHANGED", detail, `Permissions for "${detail.name}" changed.`, session);
        }
        if (scopeChanged) await recordAudit(context, "BRANCH_SCOPE_CHANGED", detail, session, before);
        if (levelChanged) await recordAudit(context, "APPROVAL_LEVEL_CHANGED", detail, session, before);
        if (limitChanged) await recordAudit(context, "APPROVAL_LIMIT_CHANGED", detail, session, before);
        if (statusChanged) {
          const event = detail.status === "ACTIVE" ? "ROLE_ACTIVATED" : "ROLE_DEACTIVATED";
          await recordAudit(context, event, detail, session, before);
          await recordNotification(context, event, detail, `Role "${detail.name}" was ${detail.status === "ACTIVE" ? "activated" : "deactivated"}.`, session);
        }
        return detail;
      });
      return sendRole(response, result);
    } catch (error) {
      if (duplicateName(error)) return respondError(response, 409, "DUPLICATE_ROLE_NAME", "A role with this name already exists.");
      throw error;
    }
  }

  router.put("/roles/:id", ...adminOnly, async (request, response) => {
    const id = roleId.safeParse(request.params.id);
    const input = editRole.safeParse(request.body);
    if (!id.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID.", id.error.issues);
    if (!input.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID and configuration.", input.error.issues);
    if (validateConfiguration(response, input.data)) return updateRole(response, id.data, input.data);
  });

  router.put("/roles/:id/permissions", ...adminOnly, async (request, response) => {
    const id = roleId.safeParse(request.params.id);
    const input = replaceGrants.safeParse(request.body);
    if (!id.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID.", id.error.issues);
    if (!input.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID, permissions and revision.", input.error.issues);
    if (validateConfiguration(response, input.data)) return updateRole(response, id.data, input.data);
  });

  router.post("/roles/:id/clone", ...adminOnly, async (request, response) => {
    const id = roleId.safeParse(request.params.id);
    const input = cloneRole.safeParse(request.body);
    if (!id.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID.", id.error.issues);
    if (!input.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid source role, new name and revision.", input.error.issues);
    const context = recordContext(response);
    const { name, description, status, expectedRevision } = input.data;
    try {
      const result = await authorizedWrite(response, "admin", async session => {
        const source = await Role.findById(id.data).session(session);
        if (!source) return "ROLE_NOT_FOUND";
        if (source.revision !== expectedRevision) return "REVISION_CONFLICT";
        if (source.selectedBranchIds.length &&
          await Branch.countDocuments({ _id: { $in: source.selectedBranchIds }, status: "ACTIVE" }).session(session) !== source.selectedBranchIds.length) {
          return "INVALID_BRANCH";
        }
        const sourceDetail = await roleDetail(source, session);
        if (!sourceDetail.permissions.length) return "PERMISSION_NOT_FOUND";
        const [saved] = await Role.create([{
          name, nameKey: name.toLowerCase(), description: description ?? source.description, status,
          branchScope: source.branchScope, selectedBranchIds: source.selectedBranchIds,
          approvalLevel: source.approvalLevel, approvalLimit: source.approvalLimit, createdBy: context.actor.id,
        }], { session });
        const sourceGrants = await RolePermission.findOne({ roleId: source._id }).session(session).orFail();
        await RolePermission.create([{ roleId: saved._id, permissionIds: sourceGrants.permissionIds }], { session });
        const detail = { ...serializeRole(saved), permissions: sourceDetail.permissions };
        await recordAudit(context, "ROLE_CLONED", detail, session, sourceDetail);
        await recordAudit(context, "ROLE_CREATED", detail, session);
        await recordNotification(context, "ROLE_CREATED", detail, `Role "${name}" was created.`, session);
        return detail;
      });
      return sendRole(response, result, 201);
    } catch (error) {
      if (duplicateName(error)) return respondError(response, 409, "DUPLICATE_ROLE_NAME", "A role with this name already exists.");
      throw error;
    }
  });

  router.patch("/roles/:id/status", ...adminOnly, async (request, response) => {
    const id = z.string().regex(/^[a-f0-9]{24}$/i).safeParse(request.params.id);
    const input = z.object({
      status: z.enum(["ACTIVE", "INACTIVE"]),
      expectedRevision: z.number().int().min(0),
    }).strict().safeParse(request.body);
    if (!id.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID.", id.error.issues);
    if (!input.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID, status and revision.", input.error.issues);

    const actor: { id: string; name: string; email: string } = response.locals.actor;
    const requestId = String(response.getHeader("X-Request-Id"));
    const { status, expectedRevision } = input.data;
    const result = await authorizedWrite(response, "admin", async session => {
      const current = await Role.findById(id.data).session(session);
      if (!current) return "ROLE_NOT_FOUND";
      if (current.systemKey === "SYSTEM_ADMIN") return "PROTECTED_ROLE";
      if (current.revision !== expectedRevision) return "REVISION_CONFLICT";

      const changed = current.status !== status;
      const role = changed ? await Role.findOneAndUpdate(
        { _id: current._id, revision: expectedRevision, systemKey: null },
        { $set: { status }, $inc: { revision: 1, assignmentFence: 1 } },
        { new: true, session, runValidators: true },
      ) : current;
      if (!role) return "REVISION_CONFLICT";

      const detail = await roleDetail(role, session);

      if (changed) {
        const eventType = status === "ACTIVE" ? "ROLE_ACTIVATED" : "ROLE_DEACTIVATED";
        await AuditLog.create([{
          actorId: actor.id, actorSnapshot: actor, targetType: "ROLE", targetId: role._id, eventType, requestId,
          before: { status: current.status, revision: current.revision },
          after: { status: role.status, revision: role.revision },
        }], { session });
        await Notification.create([{
          actorId: actor.id, targetRoleId: role._id, eventType, requestId,
          message: `Role "${role.name}" was ${status === "ACTIVE" ? "activated" : "deactivated"}.`,
        }], { session });
      }
      return detail;
    });

    if (result === "ROLE_NOT_FOUND") return respondError(response, 404, result, "This role no longer exists.");
    if (result === "PROTECTED_ROLE") return respondError(response, 409, result, "The System Administrator role is protected.");
    if (result === "REVISION_CONFLICT") return respondError(response, 409, result, "This role changed. Review its current status and try again.");
    return response.json({ success: true, role: result });
  });

  return router;
}
