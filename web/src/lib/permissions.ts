// What each person may open and change. Shared by the server (pages, actions, the proxy) and the browser (menus).
//
// An admin may do everything, including Settings and Users. Anyone else gets their role's permissions:
// a custom role made on Users → Roles, or, with none, the standard Staff set (STAFF_PERMISSIONS), which is
// what staff could always do.
//
// Permissions are plain strings: "view:<area>" opens an area's pages, "edit:<area>" also changes things there
// (and implies view), and a few special ones (SPECIALS) for steps that were admin-only before.

export type AreaDef = {
  key: string;
  label: string;
  section: string;
  /** Paths whose pages belong to this area. The longest match across all areas wins. */
  paths: string[];
  /** False when the area only shows things and has nothing to change. */
  edit?: boolean;
  /** False when standard staff may look but not change (accounting). */
  staffEdit?: boolean;
  /** True when the area is about money through and through (invoices, payments, the books), so a role that hides money can't open it. */
  money?: boolean;
};

export const AREAS: AreaDef[] = [
  { key: "requests", label: "Customer requests", section: "Sales", paths: ["/requests"] },
  { key: "quotes", label: "Quotations", section: "Sales", paths: ["/quotes", "/print/quotes", "/print/bulk/quotes"], money: true },
  { key: "delivery-notes", label: "Delivery notes", section: "Sales", paths: ["/delivery-notes", "/print/delivery-notes", "/print/bulk/delivery-notes"] },
  { key: "invoices", label: "Invoices", section: "Sales", paths: ["/invoices", "/print/invoices", "/print/bulk/invoices", "/eta-pdf/invoice"], money: true },
  { key: "credit-notes", label: "Credit notes", section: "Sales", paths: ["/credit-notes", "/print/credit-notes", "/print/bulk/credit-notes", "/eta-pdf/credit"], money: true },
  { key: "customers", label: "Customers", section: "Sales", paths: ["/customers", "/print/statements"] },

  { key: "supply-gap", label: "Supply gap", section: "Purchases", paths: ["/supply-gap"], edit: false },
  { key: "rfqs", label: "Requests for quotation", section: "Purchases", paths: ["/rfqs"], money: true },
  { key: "purchase-orders", label: "Purchase orders", section: "Purchases", paths: ["/purchase-orders", "/print/purchase-orders", "/print/bulk/purchase-orders"], money: true },
  { key: "shipments", label: "Shipments", section: "Purchases", paths: ["/shipments", "/local-purchases"] },
  { key: "suppliers", label: "Suppliers", section: "Purchases", paths: ["/suppliers"] },

  { key: "receivables", label: "Owed to you", section: "Money", paths: ["/receivables"], money: true },
  { key: "payables", label: "You owe", section: "Money", paths: ["/payables"], money: true },
  { key: "accounts", label: "Bank & cash", section: "Money", paths: ["/accounts"], money: true },
  { key: "cheques", label: "Cheques", section: "Money", paths: ["/cheques"], money: true },
  { key: "expenses", label: "Expenses", section: "Money", paths: ["/expenses"], money: true },

  { key: "stock", label: "Stock on hand", section: "Stock", paths: ["/stock"] },
  { key: "batches", label: "Batches", section: "Stock", paths: ["/stock/batches", "/stock/lots"] },
  { key: "products", label: "Products", section: "Stock", paths: ["/products"] },
  { key: "import", label: "Import from Excel", section: "Stock", paths: ["/import"], money: true },

  { key: "profit", label: "Profit and loss", section: "Accounting", paths: ["/reports/profit"], edit: false, money: true },
  { key: "balance-sheet", label: "Balance sheet", section: "Accounting", paths: ["/ledger/balance-sheet"], edit: false, money: true },
  { key: "trial-balance", label: "Trial balance", section: "Accounting", paths: ["/ledger/trial-balance"], edit: false, money: true },
  { key: "journal", label: "Journal", section: "Accounting", paths: ["/ledger/journal"], staffEdit: false, money: true },
  { key: "assets", label: "Fixed assets", section: "Accounting", paths: ["/ledger/assets"], staffEdit: false, money: true },
  { key: "partners", label: "Partners & investors", section: "Accounting", paths: ["/ledger/partners"], staffEdit: false, money: true },
  { key: "ledger", label: "Chart of accounts", section: "Accounting", paths: ["/ledger"], staffEdit: false, money: true },

  { key: "margin", label: "Margins", section: "Reports", paths: ["/reports/margin"], edit: false, money: true },
  { key: "stock-movement", label: "Stock movement", section: "Reports", paths: ["/reports/stock-movement"], edit: false },
  { key: "expiry", label: "Expiring batches", section: "Reports", paths: ["/reports/expiry"], edit: false },
  { key: "low-stock", label: "Low stock", section: "Reports", paths: ["/reports/low-stock"], edit: false },
  { key: "vat", label: "Monthly VAT", section: "Reports", paths: ["/reports/vat"], edit: false, money: true },
  { key: "wht", label: "Withholding tax", section: "Reports", paths: ["/reports/wht"], edit: false, money: true },
];

/** Steps that only an admin could take before; a role can now be given them. */
export const SPECIALS: { key: string; label: string; hint: string }[] = [
  { key: "post-anyway", label: "Post past the limits", hint: "Post an invoice, quotation or delivery note although stock is short or the customer is over their credit limit." },
  { key: "manage-money", label: "Undo money entries", hint: "Delete payments and expenses, reopen cheques, and add or change bank and cash accounts." },
  {
    key: "hide-money",
    label: "Hide all money",
    hint: "Show no prices, costs, totals, balances or margins anywhere: on pages, prints, PDFs and Excel downloads. Pages that are only about money (invoices, quotations, purchase orders, payments, the books and money reports) can't be opened.",
  },
];

/** The special permission that keeps every amount of money away from a role. */
export const HIDE_MONEY = "hide-money";

/** Excel downloads and printed reports, by report name: the area whose page they come from. */
const REPORT_AREA: Record<string, string> = {
  // The dashboard download is mostly profit, cash and balances.
  dashboard: "profit",
  products: "products",
  "product-moves": "products",
  "low-stock": "low-stock",
  customers: "customers",
  suppliers: "suppliers",
  receivables: "receivables",
  payables: "payables",
  accounts: "accounts",
  margin: "margin",
  profit: "profit",
  expiry: "expiry",
  vat: "vat",
};

/** Pages that show or need money although their area is not a money area: customer statements, opening stock (which asks for its cost) and a new shipment (its exchange rate). */
const MONEY_PATHS = ["/print/statements", "/print/bulk/statements", "/stock/opening", "/shipments/new", "/local-purchases/new"];

/** Pages only an admin opens, whatever their role. */
const ADMIN_PATHS = ["/users", "/settings", "/admin"];

export const SECTIONS = [...new Set(AREAS.map((a) => a.section))];
export const areaByKey = (key: string) => AREAS.find((a) => a.key === key);
export const editable = (a: AreaDef) => a.edit !== false;

export const view = (area: string) => `view:${area}`;
export const edit = (area: string) => `edit:${area}`;

/** Every permission a role can hold, in order. */
export const ALL_PERMISSIONS = [...AREAS.flatMap((a) => (editable(a) ? [view(a.key), edit(a.key)] : [view(a.key)])), ...SPECIALS.map((s) => s.key)];

/** Standard staff: open everything, change everything but the accounting books, nothing special. */
export const STAFF_PERMISSIONS = AREAS.flatMap((a) => (editable(a) && a.staffEdit !== false ? [view(a.key), edit(a.key)] : [view(a.key)]));

/** What one person may do: everything (admin), or a list of permissions. Plain data, so it can go to the browser. */
export type Access = { admin: boolean; perms: string[] };

export const ADMIN_ACCESS: Access = { admin: true, perms: [] };

/** A role's stored permissions, cleaned: unknown ones dropped, and view added wherever edit is. */
export function parsePermissions(stored: string | null | undefined): string[] {
  const set = new Set((stored ?? "").split(/[\s,]+/).filter(Boolean));
  for (const p of [...set]) if (p.startsWith("edit:")) set.add(`view:${p.slice(5)}`);
  // A role that hides money never holds a money area, whatever was ticked, so every page and action that checks the area refuses too.
  if (set.has(HIDE_MONEY)) {
    for (const a of AREAS.filter((a) => a.money)) {
      set.delete(view(a.key));
      set.delete(edit(a.key));
    }
  }
  return ALL_PERMISSIONS.filter((p) => set.has(p));
}

/** True when this person may see amounts of money: prices, costs, totals, balances and margins. */
export const seesMoney = (access: Access) => access.admin || !access.perms.includes(HIDE_MONEY);

export function accessFor(user: { role: string; accessRole?: { permissions: string } | null }): Access {
  if (user.role === "ADMIN") return ADMIN_ACCESS;
  return { admin: false, perms: user.accessRole ? parsePermissions(user.accessRole.permissions) : STAFF_PERMISSIONS };
}

/** True when this signed-in user (or nobody) holds the permission. */
export const userCan = (user: Parameters<typeof accessFor>[0] | null | undefined, perm: string) => !!user && can(accessFor(user), perm);

/** True when this person holds the permission. Edit implies view. */
export function can(access: Access, perm: string): boolean {
  if (access.admin) return true;
  if (access.perms.includes(perm)) return true;
  return perm.startsWith("view:") && access.perms.includes(`edit:${perm.slice(5)}`);
}

export type PathRule = { admin: true } | { area: string; level: "view" | "edit" } | null;

/** True for a page that a role hiding money can't open, whatever area it belongs to: the money areas' pages and MONEY_PATHS. */
export function needsMoney(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (MONEY_PATHS.some((p) => path === p || path.startsWith(`${p}/`))) return true;
  const rule = ruleForPath(path);
  return !!rule && "area" in rule && !!areaByKey(rule.area)?.money;
}

/** What opening this path takes: admin, view or edit of an area, or nothing beyond being signed in (null). */
export function ruleForPath(pathname: string): PathRule {
  const path = pathname.replace(/\/+$/, "") || "/";
  const under = (p: string) => path === p || path.startsWith(`${p}/`);
  if (ADMIN_PATHS.some(under)) return { admin: true };
  const report = /^\/(?:export|print\/reports)\/([^/]+)/.exec(path)?.[1];
  if (report) {
    const area = REPORT_AREA[report];
    return area ? { area, level: "view" } : null;
  }
  let best: { area: string; len: number } | null = null;
  for (const a of AREAS) for (const p of a.paths) if (under(p) && (!best || p.length > best.len)) best = { area: a.key, len: p.length };
  if (!best) return null;
  // Pages that start a new document are no use without the right to save it.
  const area = areaByKey(best.area)!;
  const starts = /\/(new|opening|review)(\/|$)/.test(path.slice(best.len));
  return { area: best.area, level: starts && editable(area) ? "edit" : "view" };
}

/** True when this person may open the path. */
export function canOpen(access: Access, path: string): boolean {
  if (access.admin) return true;
  const bare = path.split(/[?#]/)[0];
  if (!seesMoney(access) && needsMoney(bare)) return false;
  const rule = ruleForPath(bare);
  if (!rule) return true;
  if ("admin" in rule) return false;
  return can(access, `${rule.level}:${rule.area}`);
}

/** True when this person may change things in the area that the path belongs to. */
export function canEditPath(access: Access, path: string): boolean {
  if (access.admin) return true;
  const bare = path.split(/[?#]/)[0];
  if (!seesMoney(access) && needsMoney(bare)) return false;
  const rule = ruleForPath(bare);
  if (!rule) return true;
  if ("admin" in rule) return false;
  return can(access, edit(rule.area));
}
