import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import { z } from "zod";
import { permissionCatalogue } from "../authorization/catalogue.js";
import { connectDatabase, Permission, Role, RolePermission, SystemGuard, User } from "../config/database.js";

const credentials = z.object({
  ADMIN_EMAIL: z.string().trim().toLowerCase().email().max(254),
  ADMIN_PASSWORD: z.string().min(8).refine(value => Buffer.byteLength(value, "utf8") <= 72),
}).safeParse(process.env);

if (!credentials.success) throw new Error("Set a valid ADMIN_EMAIL and ADMIN_PASSWORD (8 characters minimum, 72 bytes maximum).");
const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = credentials.data;
const passwordHash = await bcrypt.hash(password, 12);

try {
  await connectDatabase();
  await Promise.all([Permission.init(), Role.init(), RolePermission.init(), SystemGuard.init(), User.init()]);
  await mongoose.connection.transaction(async session => {
    const role = await Role.findOneAndUpdate(
      { systemKey: "SYSTEM_ADMIN" },
      { $setOnInsert: { name: "System Administrator", nameKey: "system administrator", branchScope: "ALL_BRANCHES" } },
      { new: true, upsert: true, session },
    );

    for (const [module, actions] of Object.entries(permissionCatalogue)) {
      for (const action of actions) {
        const permission = await Permission.findOneAndUpdate(
          { module, action }, { $setOnInsert: { module, action } }, { new: true, upsert: true, session },
        );
        await RolePermission.updateOne(
          { roleId: role.id, permissionId: permission.id },
          { $setOnInsert: { roleId: role.id, permissionId: permission.id } },
          { upsert: true, session },
        );
      }
    }

    await SystemGuard.updateOne({ _id: "ADMIN_INVARIANT" }, { $setOnInsert: { revision: 0 } }, { upsert: true, session });
    const existing = await User.findOne({ email }).session(session);
    if (existing && !existing.roleId.equals(role._id)) throw new Error("The seed email belongs to a non-administrator.");
    const admin = await User.exists({ roleId: role._id, status: "ACTIVE" }).session(session);
    if (!admin) {
      if (existing) throw new Error("The seed administrator exists but is inactive.");
      await User.create([{ name: role.name, email, passwordHash, roleId: role._id }], { session });
    }
  }, { readPreference: "primary", writeConcern: { w: "majority" } });
  console.log("Administrator and permission catalogue initialized.");
} finally {
  await mongoose.disconnect();
}
