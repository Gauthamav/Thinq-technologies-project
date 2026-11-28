import bcrypt from "bcryptjs";
import { Router } from "express";
import type { CookieOptions, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { z } from "zod";
import { allowedBranchIds, canAdminister } from "../../authorization/policy.js";
import { permissionCatalogue } from "../../authorization/catalogue.js";
import type { Grant } from "../../authorization/catalogue.js";
import { Permission, Role, RolePermission, User } from "../../config/database.js";

const login = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).refine(value => Buffer.byteLength(value, "utf8") <= 72),
}).strict();
const tokenName = "access_token";
const issuer = "thinq-rbac";
const audience = "thinq-erp";
const cookie: CookieOptions = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" };
const dummyHash = bcrypt.hashSync("unused-password-for-timing", 12);

export function respondError(response: Response, status: number, code: string, message: string) {
  return response.status(status).json({ success: false, error: { code, message, requestId: response.getHeader("X-Request-Id") } });
}

async function resolveSession(userId: string, expectedPasswordHash?: string) {
  return mongoose.connection.transaction(async session => {
    const query = User.findById(userId).session(session);
    if (expectedPasswordHash) query.select("+passwordHash");
    const user = await query;
    if (!user || (expectedPasswordHash && user.passwordHash !== expectedPasswordHash)) return { denied: "AUTH_REQUIRED" } as const;
    if (user.status !== "ACTIVE") return { denied: "ACCOUNT_INACTIVE" } as const;
    const role = await Role.findById(user.roleId).session(session);
    if (!role || role.status !== "ACTIVE") return { denied: "ROLE_INACTIVE" } as const;
    const grantsRecord = await RolePermission.findOne({ roleId: role._id }).session(session);
    if (!grantsRecord) throw new Error("Role permissions were not found.");
    const catalogue = await Permission.find({ _id: { $in: grantsRecord.permissionIds } }).session(session);
    if (catalogue.length !== grantsRecord.permissionIds.length) throw new Error("Invalid permission references.");
    const grants: Grant[] = catalogue.map(({ module, action }) => {
      const actions: readonly string[] = permissionCatalogue[module as keyof typeof permissionCatalogue];
      if (!Object.hasOwn(permissionCatalogue, module) || !actions?.includes(action)) throw new Error("Invalid permission pair.");
      return { module, action } as Grant;
    });
    const permissions = Object.entries(permissionCatalogue).flatMap(([module, actions]) => {
      const granted = actions.filter(action => grants.some(grant => grant.module === module && grant.action === action));
      return granted.length ? [{ module, actions: granted }] : [];
    });
    const branchId = user.branchId?.toString() ?? null;
    const context = {
      userStatus: user.status, roleStatus: role.status, systemKey: role.systemKey ?? null, grants,
      scope: role.branchScope === "SELECTED_BRANCHES"
        ? { mode: role.branchScope, branchIds: role.selectedBranchIds.map(String) } as const
        : role.branchScope === "ALL_BRANCHES" ? { mode: role.branchScope } as const
          : { mode: "ASSIGNED_BRANCH", branchId } as const,
      approvalLevel: role.approvalLevel, approvalLimit: role.approvalLimit?.toString() ?? null,
    };
    return {
      success: true,
      user: { id: user.id, name: user.name, email: user.email, status: user.status, roleId: String(user.roleId), branchId },
      access: {
        roleName: role.name, isSystemAdmin: canAdminister(context), branchScope: role.branchScope,
        allowedBranchIds: allowedBranchIds(context), approvalLevel: context.approvalLevel,
        approvalLimit: context.approvalLimit, permissions,
      },
    } as const;
  }, { readConcern: { level: "snapshot" }, readPreference: "primary" });
}

function readToken(request: Request, secret: string): string | null {
  const entries = (request.headers.cookie ?? "").split(";").map(part => part.trim())
    .filter(part => part.startsWith(tokenName + "="));
  if (entries.length !== 1) return null;
  try {
    const decoded = jwt.verify(entries[0].slice(tokenName.length + 1), secret, { algorithms: ["HS256"], issuer, audience });
    if (typeof decoded !== "string" && typeof decoded.exp === "number" && decoded.sub && /^[a-f0-9]{24}$/.test(decoded.sub)) {
      return decoded.sub;
    }
  } catch {
    return null;
  }
  return null;
}

export function originPolicy(trustedOrigin: string): import("express").RequestHandler {
  return (request, response, next) => {
    response.set("Cache-Control", "no-store");
    if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method) && request.get("Origin") !== trustedOrigin) {
      return respondError(response, 403, "CSRF_DENIED", "The request origin is not allowed.");
    }
    next();
  };
}

export function requireAdmin(secret: string): import("express").RequestHandler {
  return async (request, response, next) => {
    const userId = readToken(request, secret);
    if (!userId) return respondError(response, 401, "AUTH_REQUIRED", "Sign in to continue.");
    const result = await resolveSession(userId);
    if (result.denied === "AUTH_REQUIRED") return respondError(response, 401, result.denied, "Sign in to continue.");
    if (result.denied) return respondError(response, 403, result.denied, "Your account or role is inactive.");
    if (!result.access.isSystemAdmin) return respondError(response, 403, "ADMIN_REQUIRED", "This action requires a system administrator.");
    response.locals.actor = result.user;
    next();
  };
}

export function authRoutes(secret: string, trustedOrigin: string) {
  const router = Router();
  router.use(originPolicy(trustedOrigin));
  router.post("/login", rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false,
    handler: (_request, response) => respondError(response, 429, "RATE_LIMITED", "Too many sign-in attempts. Try again later."),
  }), async (request, response) => {
    const input = login.safeParse(request.body);
    if (!input.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid email and password.");
    const { email, password } = input.data;
    const user = await User.findOne({ email }).select("+passwordHash").read("primary");
    const valid = await bcrypt.compare(password, user?.passwordHash ?? dummyHash);
    const unauthorized = () => respondError(response, 401, "INVALID_CREDENTIALS", "Invalid email or password.");
    if (!user || !valid) return unauthorized();
    const result = await resolveSession(user.id, user.passwordHash);
    if ("denied" in result) return unauthorized();
    const token = jwt.sign({}, secret, { algorithm: "HS256", subject: result.user.id, issuer, audience, expiresIn: "1h" });
    return response.cookie(tokenName, token, { ...cookie, maxAge: 3_600_000 }).json(result);
  });
  router.get("/me", async (request, response) => {
    const userId = readToken(request, secret);
    if (!userId) return respondError(response, 401, "AUTH_REQUIRED", "Sign in to continue.");
    const result = await resolveSession(userId);
    if (result.denied === "AUTH_REQUIRED") return respondError(response, 401, result.denied, "Sign in to continue.");
    if (result.denied) return respondError(response, 403, result.denied, "Your account or role is inactive.");
    return response.json(result);
  });
  router.post("/logout", (_request, response) => response.clearCookie(tokenName, cookie).json({ success: true }));
  return router;
}
