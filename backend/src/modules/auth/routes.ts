import { randomUUID } from "node:crypto";
import type { ClientSession } from "mongoose";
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
import { AuthSession, Permission, Role, RolePermission, User } from "../../config/database.js";

const login = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).refine(value => Buffer.byteLength(value, "utf8") <= 72),
}).strict();
const tokenName = "access_token";
const issuer = "thinq-rbac";
const audience = "thinq-erp";
const cookie: CookieOptions = { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/" };
const dummyHash = bcrypt.hashSync("unused-password-for-timing", 12);

type ValidationIssue = { path: readonly PropertyKey[]; message: string };
export function respondError(response: Response, status: number, code: string, message: string, issues?: readonly ValidationIssue[]) {
  const details = issues?.map(issue => ({ field: issue.path.map(String).join(".") || "request", message: issue.message }));
  return response.status(status).json({
    success: false, error: { code, message, requestId: response.getHeader("X-Request-Id"), ...(details?.length && { details }) },
  });
}

type Token = { userId: string; sessionId: string };
const snapshot = { readConcern: { level: "snapshot" }, readPreference: "primary", writeConcern: { w: "majority" } } as const;

async function readAccess(userId: string, session: ClientSession, expectedPasswordHash?: string, lock = false) {
  const query = User.findById(userId).session(session);
  if (expectedPasswordHash) query.select("+passwordHash");
  const user = await query;
  if (!user || (expectedPasswordHash && user.passwordHash !== expectedPasswordHash)) return { denied: "AUTH_REQUIRED" } as const;
  if (user.status !== "ACTIVE") return { denied: "ACCOUNT_INACTIVE" } as const;
  const role = await Role.findById(user.roleId).session(session);
  if (!role || role.status !== "ACTIVE") return { denied: "ROLE_INACTIVE" } as const;
  if (lock) {
    await User.updateOne({ _id: user._id }, { $inc: { authorizationFence: 1 } }, { session, timestamps: false });
    await Role.updateOne({ _id: role._id }, { $inc: { authorizationFence: 1 } }, { session, timestamps: false });
  }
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
}

async function resolveSession(token: Token, session: ClientSession, lock = false) {
  const filter = { _id: token.sessionId, userId: token.userId, expiresAt: { $gt: new Date() } };
  const active = lock
    ? await AuthSession.updateOne(filter, { $inc: { authorizationFence: 1 } }, { session }).then(result => result.matchedCount === 1)
    : await AuthSession.exists(filter).session(session);
  if (!active) return { denied: "AUTH_REQUIRED" } as const;
  return readAccess(token.userId, session, undefined, lock);
}

export class AccessDenied extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export async function authorizedWrite<T>(
  response: Response, requirement: "admin" | Grant,
  run: (session: ClientSession, access: NonNullable<Awaited<ReturnType<typeof readAccess>>["access"]>) => Promise<T>,
) {
  return mongoose.connection.transaction(async session => {
    const token: Token = response.locals.token;
    const result = await resolveSession(token, session, true);
    if (result.denied === "AUTH_REQUIRED") throw new AccessDenied(401, result.denied, "Sign in to continue.");
    if (result.denied) throw new AccessDenied(403, result.denied, "Your account or role is inactive.");
    if (requirement === "admin" && !result.access.isSystemAdmin) {
      throw new AccessDenied(403, "ADMIN_REQUIRED", "This action requires a system administrator.");
    }
    if (requirement !== "admin" && !result.access.permissions.some(
      permission => permission.module === requirement.module && permission.actions.includes(requirement.action),
    )) throw new AccessDenied(403, "PERMISSION_DENIED", "You do not have permission to perform this action.");
    return run(session, result.access);
  }, snapshot);
}

function readToken(request: Request, secret: string): Token | null {
  const entries = (request.headers.cookie ?? "").split(";").map(part => part.trim())
    .filter(part => part.startsWith(tokenName + "="));
  if (entries.length !== 1) return null;
  try {
    const decoded = jwt.verify(entries[0].slice(tokenName.length + 1), secret, { algorithms: ["HS256"], issuer, audience });
    if (typeof decoded !== "string" && typeof decoded.exp === "number" && decoded.sub && /^[a-f0-9]{24}$/.test(decoded.sub) &&
      typeof decoded.jti === "string" && /^[0-9a-f-]{36}$/.test(decoded.jti)) {
      return { userId: decoded.sub, sessionId: decoded.jti };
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

export function requireSession(secret: string): import("express").RequestHandler {
  return async (request, response, next) => {
    const token = readToken(request, secret);
    if (!token) return respondError(response, 401, "AUTH_REQUIRED", "Sign in to continue.");
    const result = await mongoose.connection.transaction(session => resolveSession(token, session), snapshot);
    if (result.denied === "AUTH_REQUIRED") return respondError(response, 401, result.denied, "Sign in to continue.");
    if (result.denied) return respondError(response, 403, result.denied, "Your account or role is inactive.");
    response.locals.token = token;
    response.locals.actor = result.user;
    response.locals.access = result.access;
    next();
  };
}

export function requireAdmin(secret: string): import("express").RequestHandler[] {
  return [requireSession(secret), (_request, response, next) => {
    if (!response.locals.access.isSystemAdmin) return respondError(response, 403, "ADMIN_REQUIRED", "This action requires a system administrator.");
    next();
  }];
}

export function authRoutes(secret: string, trustedOrigin: string) {
  const router = Router();
  router.use(originPolicy(trustedOrigin));
  router.post("/login", rateLimit({
    windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false,
    handler: (_request, response) => respondError(response, 429, "RATE_LIMITED", "Too many sign-in attempts. Try again later."),
  }), async (request, response) => {
    const input = login.safeParse(request.body);
    if (!input.success) return respondError(response, 400, "VALIDATION_ERROR", "Enter a valid email and password.", input.error.issues);
    const { email, password } = input.data;
    const user = await User.findOne({ email }).select("+passwordHash").read("primary");
    const valid = await bcrypt.compare(password, user?.passwordHash ?? dummyHash);
    const unauthorized = () => respondError(response, 401, "INVALID_CREDENTIALS", "Invalid email or password.");
    if (!user || !valid) return unauthorized();
    const sessionId = randomUUID();
    const result = await mongoose.connection.transaction(async session => {
      const access = await readAccess(user.id, session, user.passwordHash, true);
      if (!access.denied) await AuthSession.create([{ _id: sessionId, userId: user.id, expiresAt: new Date(Date.now() + 3_600_000) }], { session });
      return access;
    }, snapshot);
    if (result.denied) return unauthorized();
    const token = jwt.sign({}, secret, { algorithm: "HS256", subject: result.user.id, jwtid: sessionId, issuer, audience, expiresIn: "1h" });
    return response.cookie(tokenName, token, { ...cookie, maxAge: 3_600_000 }).json(result);
  });
  router.get("/me", async (request, response) => {
    const token = readToken(request, secret);
    if (!token) return respondError(response, 401, "AUTH_REQUIRED", "Sign in to continue.");
    const result = await mongoose.connection.transaction(session => resolveSession(token, session), snapshot);
    if (result.denied === "AUTH_REQUIRED") return respondError(response, 401, result.denied, "Sign in to continue.");
    if (result.denied) return respondError(response, 403, result.denied, "Your account or role is inactive.");
    return response.json(result);
  });
  router.post("/logout", async (request, response) => {
    const token = readToken(request, secret);
    if (token) await AuthSession.deleteOne({ _id: token.sessionId, userId: token.userId }).setOptions({ writeConcern: { w: "majority" } });
    return response.clearCookie(tokenName, cookie).json({ success: true });
  });
  return router;
}
