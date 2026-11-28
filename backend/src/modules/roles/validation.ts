import { z } from "zod";
import { permissionCatalogue } from "../../authorization/catalogue.js";

const scope = z.enum(["ASSIGNED_BRANCH", "SELECTED_BRANCHES", "ALL_BRANCHES"]);
const status = z.enum(["ACTIVE", "INACTIVE"]);
const page = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().max(1_000_000));
const limit = z.string().regex(/^[1-9][0-9]*$/).transform(Number).pipe(z.number().int().max(100));
export const pagination = {
  page: page.default(1),
  limit: limit.default(20),
};

export const listRoles = z.object({
  ...pagination,
  search: z.string().trim().max(100).default(""),
  branchScope: scope.optional(),
  status: status.optional(),
  sortBy: z.enum(["name", "createdAt", "userCount"]).default("name"),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
}).strict();

const decimal = /^(?:0|[1-9]\d{0,31})(?:\.\d{1,2})?$/;
const approvalLimit = z.union([
  z.string(),
  z.number().min(0).refine(value => {
    const [whole, fraction = ""] = String(value).split(".");
    return decimal.test(String(value)) && Number.isSafeInteger(Number(whole + fraction.padEnd(2, "0")));
  }).transform(String),
]).pipe(z.string().regex(decimal, "Use a nonnegative amount with up to two decimal places."));

export const createRole = z.object({
  name: z.string().trim().min(1, "Enter a role name.").max(100),
  description: z.string().trim().max(500).default(""),
  status: status.default("ACTIVE"),
  branchScope: scope.default("ASSIGNED_BRANCH"),
  selectedBranchIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase())).default([]),
  approvalLevel: z.number().int().min(0).default(0),
  approvalLimit: approvalLimit.nullable().default(null),
  permissions: z.array(z.object({
    module: z.string(),
    actions: z.array(z.string()).min(1).max(6),
  }).strict()).max(8),
}).strict();

export const editRole = createRole.required().extend({
  description: z.string().trim().max(500),
  status,
  branchScope: scope,
  selectedBranchIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i).transform(value => value.toLowerCase())),
  approvalLevel: z.number().int().min(0),
  approvalLimit: approvalLimit.nullable(),
  expectedRevision: z.number().int().min(0),
});

export const cloneRole = createRole.pick({ name: true }).extend({
  description: z.string().trim().max(500).optional(),
  status: status.default("INACTIVE"),
  expectedRevision: z.number().int().min(0),
});

export const replaceGrants = editRole.pick({ permissions: true, expectedRevision: true });

export function validGrants(permissions: z.infer<typeof createRole>["permissions"]) {
  return new Set(permissions.map(grant => grant.module)).size === permissions.length &&
    permissions.every(({module, actions}) => {
      if (!Object.hasOwn(permissionCatalogue, module)) return false;
      const supported: readonly string[] = permissionCatalogue[module as keyof typeof permissionCatalogue];
      return new Set(actions).size === actions.length && actions.every(action => supported.includes(action));
    });
}
