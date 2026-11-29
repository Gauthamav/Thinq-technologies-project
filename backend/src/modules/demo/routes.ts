import { Router } from "express";
import type { RequestHandler, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AuditLog, Branch, Customer, Loan } from "../../config/database.js";
import { AccessDenied, authorizedWrite, originPolicy, requireSession, respondError } from "../auth/routes.js";
import { pagination } from "../roles/validation.js";
import { canApproveLoan } from "../../authorization/policy.js";

const id = z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase());
const customer = z.object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254).nullable().optional() }).strict();
type Access = { allowedBranchIds: readonly string[] | null; approvalLevel: number; approvalLimit: string | null; permissions: { module: string; actions: string[] }[] };
function access(res: Response): Access { return res.locals.access; }
function permits(res: Response, branch: string) {
  const branches = access(res).allowedBranchIds;
  return branches === null || branches.includes(branch);
}
function scope(current: Access, branch?: string) {
  const branches = current.allowedBranchIds;
  return branch ? { branchId: branch } : branches === null ? {} : { branchId: { $in: branches } };
}
function grant(module: string, action: string): RequestHandler {
  return (_req, res, next) => {
    if (!access(res).permissions.some(item => item.module === module && item.actions.includes(action))) {
      return respondError(res, 403, "PERMISSION_DENIED", "You do not have permission to perform this action.");
    }
    next();
  };
}
const customerView = (row: InstanceType<typeof Customer>) => ({ id: row.id, name: row.name, email: row.email, branchId: String(row.branchId), createdAt: row.createdAt, updatedAt: row.updatedAt });
const loanView = (row: InstanceType<typeof Loan>) => ({ id: row.id, customerId: String(row.customerId), branchId: String(row.branchId), amount: row.amount.toString(), requiredApprovalLevel: row.requiredApprovalLevel, status: row.status, approvedBy: row.approvedBy?.toString() ?? null, approvedAt: row.approvedAt });
const pageInfo = (page: number, limit: number, total: number) => ({ page, limit, total, totalPages: Math.ceil(total / limit) });

async function audit(res: Response, eventType: string, targetType: string, targetId: string, session: mongoose.ClientSession, after: object) {
  const actor = res.locals.actor;
  await AuditLog.create([{ actorId: actor.id, actorSnapshot: actor, eventType, targetType, targetId, after, requestId: res.get("X-Request-Id") }], { session });
}

export function demoRoutes(secret: string, origin: string) {
  const router = Router();
  const session = [originPolicy(origin), requireSession(secret)];
  router.get("/workspace/branches", ...session, async (_req, res) => {
    const rows = await Branch.find({ status: "ACTIVE", ...(access(res).allowedBranchIds !== null && { _id: { $in: access(res).allowedBranchIds } }) }).sort({ name: 1, _id: 1 });
    return res.json({ success: true, items: rows.map(row => ({ id: row.id, name: row.name, code: row.code })) });
  });

  router.get("/customers", ...session, grant("CUSTOMER", "VIEW"), async (req, res) => {
    const input = z.object({ ...pagination, branchId: id.optional(), search: z.string().trim().max(100).optional() }).strict().safeParse(req.query);
    if (!input.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid customer filters.", input.error.issues);
    const { branchId, search, page, limit } = input.data;
    if (branchId && !permits(res, branchId)) return respondError(res, 403, "BRANCH_ACCESS_DENIED", "Branch access denied.");
    const filter = { ...scope(access(res), branchId), deletedAt: null, ...(search && { name: new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }) };
    const [rows, total] = await Promise.all([Customer.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit), Customer.countDocuments(filter)]);
    return res.json({ success: true, items: rows.map(customerView), pagination: pageInfo(page, limit, total) });
  });

  router.get("/customers/:id", ...session, grant("CUSTOMER", "VIEW"), async (req, res) => {
    const key = id.safeParse(req.params.id);
    if (!key.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid customer ID.", key.error.issues);
    const row = await Customer.findOne({ _id: key.data, ...scope(access(res)), deletedAt: null });
    if (!row) return respondError(res, 404, "RESOURCE_NOT_FOUND", "Customer not found.");
    return res.json({ success: true, customer: customerView(row) });
  });

  router.post("/customers", ...session, grant("CUSTOMER", "CREATE"), async (req, res) => {
    const input = customer.extend({ branchId: id }).safeParse(req.body);
    if (!input.success) return respondError(res, 400, "VALIDATION_ERROR", "Enter a customer name and branch.", input.error.issues);
    const saved = await authorizedWrite(res, { module: "CUSTOMER", action: "CREATE" }, async (dbSession, current) => {
      if (current.allowedBranchIds !== null && !current.allowedBranchIds.includes(input.data.branchId)) {
        throw new AccessDenied(403, "BRANCH_ACCESS_DENIED", "Branch access denied.");
      }
      if (!await Branch.exists({ _id: input.data.branchId, status: "ACTIVE" }).session(dbSession)) {
        throw new AccessDenied(400, "INVALID_BRANCH", "Select an active branch.");
      }
      const [row] = await Customer.create([input.data], { session: dbSession });
      await audit(res, "CUSTOMER_CREATED", "CUSTOMER", row.id, dbSession, { branchId: row.branchId });
      return customerView(row);
    });
    return res.status(201).json({ success: true, customer: saved });
  });

  for (const method of ["put", "delete"] as const) {
    router[method]("/customers/:id", ...session, grant("CUSTOMER", method === "put" ? "EDIT" : "DELETE"), async (req, res) => {
      const key = id.safeParse(req.params.id);
      const input = method === "put" ? customer.safeParse(req.body) : z.object({}).strict().safeParse(req.body ?? {});
      if (!key.success || !input.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid customer change.");
      const saved = await authorizedWrite(res, { module: "CUSTOMER", action: method === "put" ? "EDIT" : "DELETE" }, async (dbSession, current) => {
        const row = await Customer.findOneAndUpdate({ _id: key.data, ...scope(current), deletedAt: null }, { $set: method === "put" ? input.data : { deletedAt: new Date() } }, { new: true, session: dbSession });
        if (!row) return null;
        await audit(res, method === "put" ? "CUSTOMER_UPDATED" : "CUSTOMER_DELETED", "CUSTOMER", row.id, dbSession, { branchId: row.branchId });
        return customerView(row);
      });
      if (!saved) return respondError(res, 404, "RESOURCE_NOT_FOUND", "Customer not found.");
      return res.json(method === "put" ? { success: true, customer: saved } : { success: true });
    });
  }

  router.get("/loans", ...session, grant("LOAN", "VIEW"), async (req, res) => {
    const input = z.object({ ...pagination, branchId: id.optional(), status: z.enum(["PENDING", "APPROVED"]).optional() }).strict().safeParse(req.query);
    if (!input.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid loan filters.", input.error.issues);
    const { branchId, status, page, limit } = input.data;
    if (branchId && !permits(res, branchId)) return respondError(res, 403, "BRANCH_ACCESS_DENIED", "Branch access denied.");
    const filter = { ...scope(access(res), branchId), ...(status && { status }) };
    const [rows, total] = await Promise.all([Loan.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit), Loan.countDocuments(filter)]);
    return res.json({ success: true, items: rows.map(loanView), pagination: pageInfo(page, limit, total) });
  });

  router.get("/loans/:id", ...session, grant("LOAN", "VIEW"), async (req, res) => {
    const key = id.safeParse(req.params.id);
    if (!key.success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid loan ID.", key.error.issues);
    const row = await Loan.findOne({ _id: key.data, ...scope(access(res)) });
    if (!row) return respondError(res, 404, "RESOURCE_NOT_FOUND", "Loan not found.");
    return res.json({ success: true, loan: loanView(row) });
  });

  router.post("/loans/:id/approve", ...session, grant("LOAN", "APPROVE"), async (req, res) => {
    const key = id.safeParse(req.params.id);
    if (!key.success || !z.object({}).strict().safeParse(req.body ?? {}).success) return respondError(res, 400, "VALIDATION_ERROR", "Invalid approval request.");
    const result = await authorizedWrite(res, { module: "LOAN", action: "APPROVE" }, async (dbSession, current) => {
      const row = await Loan.findOne({ _id: key.data, ...scope(current) }).session(dbSession);
      if (!row || !await Customer.exists({ _id: row.customerId, branchId: row.branchId, deletedAt: null }).session(dbSession)) return "RESOURCE_NOT_FOUND";
      if (row.status !== "PENDING") return "LOAN_ALREADY_PROCESSED";
      if (current.approvalLevel < row.requiredApprovalLevel) return "APPROVAL_LEVEL_INSUFFICIENT";
      if (current.approvalLimit === null) return "APPROVAL_LIMIT_NOT_CONFIGURED";
      if (!canApproveLoan({
        userStatus: "ACTIVE", roleStatus: "ACTIVE", systemKey: null, grants: [{ module: "LOAN", action: "APPROVE" }],
        scope: current.allowedBranchIds === null ? { mode: "ALL_BRANCHES" } : { mode: "SELECTED_BRANCHES", branchIds: current.allowedBranchIds },
        approvalLevel: current.approvalLevel, approvalLimit: current.approvalLimit,
      }, { branchId: String(row.branchId), amount: row.amount.toString(), requiredApprovalLevel: row.requiredApprovalLevel, status: row.status })) return "APPROVAL_LIMIT_EXCEEDED";
      const customerLock = await Customer.updateOne(
        { _id: row.customerId, branchId: row.branchId, deletedAt: null },
        { $inc: { approvalFence: 1 } }, { session: dbSession, timestamps: false },
      );
      if (customerLock.matchedCount !== 1) return "RESOURCE_NOT_FOUND";
      const approved = await Loan.findOneAndUpdate({ _id: row._id, status: "PENDING" }, { $set: { status: "APPROVED", approvedBy: res.locals.actor.id, approvedAt: new Date() } }, { new: true, session: dbSession }).orFail();
      await audit(res, "LOAN_APPROVED", "LOAN", approved.id, dbSession, { branchId: approved.branchId });
      return loanView(approved);
    });
    if (typeof result === "string") return respondError(res, result === "RESOURCE_NOT_FOUND" ? 404 : result === "LOAN_ALREADY_PROCESSED" ? 409 : 403, result, result.replaceAll("_", " ").toLowerCase() + ".");
    return res.json({ success: true, loan: result });
  });
  return router;
}
