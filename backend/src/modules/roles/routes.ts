import mongoose from "mongoose";
import type { PipelineStage, Types } from "mongoose";
import { Router } from "express";
import { z } from "zod";
import { AuditLog, Branch, Notification, Permission, Role, RolePermission, User } from "../../config/database.js";
import { originPolicy, requireAdmin, respondError } from "../auth/routes.js";
import { createRole, listRoles, pagination, validGrants } from "./validation.js";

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

export function rolesRoutes(sessionSecret: string, trustedOrigin: string) {
  const router = Router();
  const adminOnly = [originPolicy(trustedOrigin), requireAdmin(sessionSecret)];

  router.get("/roles", ...adminOnly, async (request, response) => {
    const parsed = listRoles.safeParse(request.query);
    if (!parsed.success) return respondError(response, 400, "VALIDATION_ERROR", "Invalid role filters or pagination.");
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
    if (!parsed.success) return respondError(response, 400, "VALIDATION_ERROR", "Invalid branch filters or pagination.");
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
      return respondError(response, 400, "VALIDATION_ERROR", issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message);
    }
    const data = parsed.data;
    if (!data.permissions.length) return respondError(response, 400, "MINIMUM_PERMISSION_REQUIRED", "Select at least one permission.");
    if (!validGrants(data.permissions)) return respondError(response, 400, "INVALID_PERMISSION_COMBINATION", "Select distinct supported module actions.");
    const ids = data.selectedBranchIds;
    if ((data.branchScope === "SELECTED_BRANCHES") !== Boolean(ids.length) || new Set(ids).size !== ids.length) {
      return respondError(response, 400, "INVALID_BRANCH_SCOPE", "Selected Branches requires distinct branch IDs. Other scopes take no branch IDs.");
    }

    const actor: { id: string; name: string; email: string } = response.locals.actor;
    const requestId = String(response.getHeader("X-Request-Id"));
    const { permissions, approvalLimit, ...fields } = data;
    try {
      const role = await mongoose.connection.transaction(async session => {
        if (ids.length && await Branch.countDocuments({ _id: { $in: ids }, status: "ACTIVE" }).session(session) !== ids.length) {
          return "INVALID_BRANCH";
        }
        const pairs = permissions.flatMap(({ module, actions }) => actions.map(action => ({ module, action })));
        const catalogue = await Permission.find({ $or: pairs }).session(session);
        if (catalogue.length !== pairs.length) return "PERMISSION_NOT_FOUND";
        const [saved] = await Role.create([{
          ...fields, nameKey: fields.name.toLowerCase(), createdBy: actor.id,
          approvalLimit: approvalLimit === null ? null : mongoose.Types.Decimal128.fromString(approvalLimit),
        }], { session });
        await RolePermission.insertMany(catalogue.map(permission => ({ roleId: saved._id, permissionId: permission._id })), { session });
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
      }, { readConcern: { level: "snapshot" }, readPreference: "primary", writeConcern: { w: "majority" } });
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

  router.patch("/roles/:id/status", ...adminOnly, async (request, response) => {
    const id = z.string().regex(/^[a-f0-9]{24}$/i).safeParse(request.params.id);
    const input = z.object({
      status: z.enum(["ACTIVE", "INACTIVE"]),
      expectedRevision: z.number().int().min(0),
    }).strict().safeParse(request.body);
    if (!id.success || !input.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid role ID, status and revision.");

    const actor: { id: string; name: string; email: string } = response.locals.actor;
    const requestId = String(response.getHeader("X-Request-Id"));
    const { status, expectedRevision } = input.data;
    const result = await mongoose.connection.transaction(async session => {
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

      const mappings = await RolePermission.find({ roleId: role._id }).session(session);
      const grants = await Permission.find({ _id: { $in: mappings.map(mapping => mapping.permissionId) } }).session(session);
      if (grants.length !== mappings.length) throw new Error("Invalid permission references.");
      const byModule = new Map<string, string[]>();
      for (const { module, action } of grants) {
        const actions = byModule.get(module) ?? [];
        actions.push(action);
        byModule.set(module, actions);
      }
      const userCount = await User.countDocuments({ roleId: role._id }).session(session);
      const detail = {
        ...serializeRole(role), userCount,
        permissions: Array.from(byModule, ([module, actions]) => ({ module, actions })),
      };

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
    }, { readConcern: { level: "snapshot" }, readPreference: "primary", writeConcern: { w: "majority" } });

    if (result === "ROLE_NOT_FOUND") return respondError(response, 404, result, "This role no longer exists.");
    if (result === "PROTECTED_ROLE") return respondError(response, 409, result, "The System Administrator role is protected.");
    if (result === "REVISION_CONFLICT") return respondError(response, 409, result, "This role changed. Review its current status and try again.");
    return response.json({ success: true, role: result });
  });

  return router;
}
