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
  createdBy: { type: Schema.Types.ObjectId, default: null },
}, { timestamps: true, collection: "roles" });
roleSchema.index({ systemKey: 1 }, { unique: true, partialFilterExpression: { systemKey: { $type: "string" } } });

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 100 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
  passwordHash: { type: String, required: true, select: false },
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

const grantSchema = new Schema({
  roleId: { type: Schema.Types.ObjectId, required: true },
  permissionId: { type: Schema.Types.ObjectId, required: true },
}, { timestamps: { createdAt: true, updatedAt: false }, collection: "role_permissions" });
grantSchema.index({ roleId: 1, permissionId: 1 }, { unique: true });

export const Role = mongoose.model("Role", roleSchema);
export const User = mongoose.model("User", userSchema);
export const Permission = mongoose.model("Permission", permissionSchema);
export const RolePermission = mongoose.model("RolePermission", grantSchema);
export const SystemGuard = mongoose.model("SystemGuard", new Schema({
  _id: String,
  revision: { type: Number, required: true },
}, { collection: "system_guards" }));

export function connectDatabase() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("Set MONGODB_URI in backend/.env.");
  return mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
}
