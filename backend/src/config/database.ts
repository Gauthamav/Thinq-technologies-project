import mongoose, { Schema } from "mongoose";
import { permissionCatalogue } from "../authorization/catalogue.js";

const statuses = ["ACTIVE", "INACTIVE"] as const;
const scopes = ["ASSIGNED_BRANCH", "SELECTED_BRANCHES", "ALL_BRANCHES"] as const;

const roleSchema = new Schema({
  name: { type: String, required: true },
  nameKey: { type: String, required: true, unique: true },
  description: { type: String, default: "" },
  systemKey: { type: String, enum: ["SYSTEM_ADMIN", null], default: null },
  status: { type: String, enum: statuses, required: true, default: "ACTIVE" },
  branchScope: { type: String, enum: scopes, required: true, default: "ASSIGNED_BRANCH" },
  selectedBranchIds: [Schema.Types.ObjectId],
  approvalLevel: { type: Number, required: true, default: 0, min: 0, validate: Number.isSafeInteger },
  approvalLimit: { type: Schema.Types.Decimal128, default: null },
  revision: { type: Number, default: 0 },
  assignmentFence: { type: Number, default: 0 },
  authorizationFence: { type: Number, default: 0 },
  createdBy: { type: Schema.Types.ObjectId, default: null },
}, { timestamps: true, collection: "roles" });
roleSchema.index({ status: 1, branchScope: 1, createdAt: -1, _id: -1 });
roleSchema.index({ createdAt: -1, _id: -1 });
roleSchema.index({ systemKey: 1 }, { unique: true, partialFilterExpression: { systemKey: { $type: "string" } } });

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
  authorizationFence: { type: Number, default: 0 },
  roleId: { type: Schema.Types.ObjectId, required: true },
  branchId: { type: Schema.Types.ObjectId, default: null },
  status: { type: String, enum: statuses, required: true, default: "ACTIVE" },
}, { timestamps: true, collection: "users" });
userSchema.index({ roleId: 1, status: 1 });
userSchema.index({ branchId: 1, status: 1 });

const permissionSchema = new Schema({
  module: { type: String, required: true, enum: Object.keys(permissionCatalogue) },
  action: { type: String, required: true, enum: permissionCatalogue.LOAN },
}, { timestamps: true, collection: "permissions" });
permissionSchema.index({ module: 1, action: 1 }, { unique: true });

export const Role = mongoose.model("Role", roleSchema);
export const User = mongoose.model("User", userSchema);
export const Permission = mongoose.model("Permission", permissionSchema);

const sessionSchema = new Schema({
  _id: { type: String, required: true },
  userId: { type: Schema.Types.ObjectId, required: true },
  expiresAt: { type: Date, required: true },
  authorizationFence: { type: Number, default: 0 },
}, { collection: "auth_sessions" });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ userId: 1 });
export const AuthSession = mongoose.model("AuthSession", sessionSchema);

const grantSchema = new Schema({
  roleId: { type: Schema.Types.ObjectId, required: true, unique: true },
  permissionIds: { type: [Schema.Types.ObjectId], required: true },
}, { collection: "role_permissions", timestamps: true, autoIndex: false });
export const RolePermission = mongoose.model("RolePermission", grantSchema);

export async function migrateRolePermissions() {
  const db = mongoose.connection.db!;
  const grants = db.collection<{
    roleId: mongoose.Types.ObjectId;
    permissionId?: mongoose.Types.ObjectId;
    permissionIds?: mongoose.Types.ObjectId[];
  }>("role_permissions");
  const roles = db.collection<{ _id: mongoose.Types.ObjectId; permissionIds?: mongoose.Types.ObjectId[] }>("roles");

  await mongoose.connection.transaction(async session => {
    const legacy = await grants.find({ permissionId: { $exists: true } }, { session }).toArray();
    const embedded = await roles.find({ permissionIds: { $exists: true } }, { session, projection: { permissionIds: 1 } }).toArray();
    if (!legacy.length && !embedded.length) return;

    const grouped = new Map<string, { roleId: mongoose.Types.ObjectId; permissionIds: Map<string, mongoose.Types.ObjectId> }>();
    for (const row of legacy) {
      if (!row.permissionId) throw new Error("Invalid legacy permission reference.");
      const key = String(row.roleId);
      const entry = grouped.get(key) ?? { roleId: row.roleId, permissionIds: new Map() };
      entry.permissionIds.set(String(row.permissionId), row.permissionId);
      grouped.set(key, entry);
    }
    // The previously deployed version writes the embedded array, so it takes precedence over legacy rows.
    for (const role of embedded) {
      grouped.set(String(role._id), {
        roleId: role._id, permissionIds: new Map(role.permissionIds!.map(id => [String(id), id])),
      });
    }

    const existingRoleIds = await roles.distinct("_id", { _id: { $in: [...grouped.values()].map(row => row.roleId) } }, { session });
    const rows = existingRoleIds.map(roleId => ({
      roleId, permissionIds: [...grouped.get(String(roleId))!.permissionIds.values()],
    }));
    const permissionIds = [...new Map(rows.flatMap(row => row.permissionIds.map(id => [String(id), id] as const))).values()];
    const validPermissions = await Permission.countDocuments({ _id: { $in: permissionIds } }).session(session);
    if (validPermissions !== permissionIds.length) {
      throw new Error("Cannot group role permissions with missing permission references.");
    }

    await grants.deleteMany({ permissionId: { $exists: true } }, { session });
    for (const row of rows) {
      await RolePermission.updateOne({ roleId: row.roleId }, { $set: { permissionIds: row.permissionIds } }, { session, upsert: true });
    }
    await roles.updateMany({ permissionIds: { $exists: true } }, { $unset: { permissionIds: "" } }, { session });
  }, { readConcern: { level: "snapshot" }, readPreference: "primary", writeConcern: { w: "majority" } });
  await grants.createIndex({ roleId: 1 }, { unique: true });
}

export const SystemGuard = mongoose.model("SystemGuard", new Schema({
  _id: String,
  revision: { type: Number, required: true },
}, { collection: "system_guards" }));

export function connectDatabase() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("Set MONGODB_URI in backend/.env.");
  if (process.env.NODE_ENV === "production" && !/^mongodb(?:\+srv)?:\/\/[^:@/?#]+:[^@/?#]+@/i.test(uri)) {
    throw new Error("Production requires an authenticated MongoDB connection.");
  }
  const production = process.env.NODE_ENV === "production";
  if (production) {
    const query = uri.indexOf("?");
    const options = new URLSearchParams(query === -1 ? "" : uri.slice(query + 1));
    const insecure = new Set(["tlsinsecure", "tlsallowinvalidcertificates", "tlsallowinvalidhostnames"]);
    for (const [name, value] of options) {
      if (insecure.has(name.toLowerCase()) && value.toLowerCase() !== "false") {
        throw new Error("Production MongoDB requires TLS certificate and hostname verification.");
      }
    }
  }
  return mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, ...(production && { tls: true }) });
}

export const Branch = mongoose.model("Branch", new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20, unique: true },
  status: { type: String, required: true, enum: statuses, default: "ACTIVE" },
}, { collection: "branches", timestamps: true }));

const auditSchema = new Schema({
  actorId: { type: Schema.Types.ObjectId, required: true },
  actorSnapshot: { type: Schema.Types.Mixed, required: true },
  eventType: { type: String, required: true },
  targetType: { type: String, required: true },
  targetId: { type: Schema.Types.ObjectId, required: true },
  before: { type: Schema.Types.Mixed, default: null },
  after: { type: Schema.Types.Mixed, required: true },
  requestId: { type: String, required: true },
}, { collection: "audit_logs", timestamps: { createdAt: true, updatedAt: false } });
auditSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
auditSchema.index({ actorId: 1, createdAt: -1 });
auditSchema.index({ eventType: 1, createdAt: -1 });
auditSchema.index({ createdAt: -1, _id: -1 });

const notificationSchema = new Schema({
  actorId: { type: Schema.Types.ObjectId, required: true },
  targetRoleId: { type: Schema.Types.ObjectId, required: true },
  eventType: { type: String, required: true },
  message: { type: String, required: true },
  requestId: { type: String, required: true },
}, { collection: "notifications", timestamps: { createdAt: true, updatedAt: false } });
notificationSchema.index({ createdAt: -1, _id: -1 });

export const AuditLog = mongoose.model("AuditLog", auditSchema);
export const Notification = mongoose.model("Notification", notificationSchema);

const customerSchema = new Schema({
  branchId: { type: Schema.Types.ObjectId, required: true },
  name: { type: String, required: true },
  email: { type: String, default: null },
  deletedAt: { type: Date, default: null },
  approvalFence: { type: Number, default: 0 },
}, { timestamps: true, collection: "customers" });
customerSchema.index({ branchId: 1, createdAt: -1 });
export const Customer = mongoose.model("Customer", customerSchema);

const loanSchema = new Schema({
  customerId: { type: Schema.Types.ObjectId, required: true },
  branchId: { type: Schema.Types.ObjectId, required: true },
  amount: { type: Schema.Types.Decimal128, required: true },
  requiredApprovalLevel: { type: Number, required: true, min: 1 },
  status: { type: String, enum: ["PENDING", "APPROVED"], default: "PENDING" },
  approvedBy: { type: Schema.Types.ObjectId, default: null },
  approvedAt: { type: Date, default: null },
}, { timestamps: true, collection: "loans" });
loanSchema.index({ branchId: 1, status: 1, createdAt: -1 });
loanSchema.index({ customerId: 1 });
export const Loan = mongoose.model("Loan", loanSchema);
