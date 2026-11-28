const fullActions = ["VIEW", "CREATE", "EDIT", "DELETE", "APPROVE", "EXPORT"] as const;

export const permissionCatalogue = {
  DASHBOARD: ["VIEW"],
  CUSTOMER: ["VIEW", "CREATE", "EDIT", "DELETE", "EXPORT"],
  MEMBERSHIP: fullActions,
  SAVINGS: fullActions,
  RD: fullActions,
  LOAN: fullActions,
  CHITTY: fullActions,
  REPORTS: ["VIEW", "EXPORT"],
} as const;

export type Module = keyof typeof permissionCatalogue;
export type Action = (typeof fullActions)[number];
export type Grant = {
  [M in Module]: Readonly<{ module: M; action: (typeof permissionCatalogue)[M][number] }>;
}[Module];
