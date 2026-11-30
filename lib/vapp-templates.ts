// Starting points for Venus Apps. The agent never has to use one: it can design any spec itself. A template is just a sensible first
// draft (collections + pages) that the agent then reshapes for this exact business with vapp.update.
import { cleanSpec, type AppKind, type VApp } from "./vapp-core.ts";

const t = (key: string, label: string, required = false) => ({ key, label, type: "text", required });
const n = (key: string, label: string) => ({ key, label, type: "number" });
const m = (key: string, label: string, required = false) => ({ key, label, type: "money", required });
const d = (key: string, label: string) => ({ key, label, type: "date" });
const ph = (key: string, label: string) => ({ key, label, type: "phone" });
const s = (key: string, label: string, options: string[]) => ({ key, label, type: "select", options });
const b = (key: string, label: string) => ({ key, label, type: "bool" });
const long = (key: string, label: string) => ({ key, label, type: "longtext" });
const stat = (label: string, collection: string, agg: string, extra: Record<string, unknown> = {}) => ({ label, collection, agg, ...extra });

const expenses = { label: "Expenses", fields: [t("item", "Item", true), m("amount", "Amount", true), d("date", "Date"), s("category", "Category", ["Stock", "Rent", "Salary", "Utilities", "Marketing", "Other"])] };
const spendBlocks = [
  { type: "stats", items: [stat("This month", "expenses", "sum", { field: "amount", period: "month", dateField: "date" }), stat("Today", "expenses", "sum", { field: "amount", period: "today", dateField: "date" })] },
  { type: "chart", title: "Expenses by category", collection: "expenses", kind: "bar", groupBy: "category", agg: "sum", field: "amount", period: "month", dateField: "date" },
  { type: "form", title: "Add expense", collection: "expenses", fields: ["item", "amount", "date", "category"] },
  { type: "table", title: "Recent expenses", collection: "expenses", columns: ["item", "amount", "category", "date"], sortBy: "date", limit: 15 },
];

const RAW: Record<Exclude<AppKind, "custom">, (title: string) => Record<string, unknown>> = {
  restaurant: (title) => ({
    title, icon: "🍽️", kind: "restaurant", accent: "#F08A5E",
    collections: {
      menu: { label: "Menu", fields: [t("name", "Item", true), t("category", "Category"), m("price", "Price", true), b("available", "Available"), b("veg", "Veg")] },
      orders: { label: "Orders", statuses: ["New", "Accepted", "Preparing", "Ready", "Served", "Paid", "Cancelled"],
        fields: [t("table", "Table"), t("customer", "Name"), ph("phone", "Phone"), { key: "lines", label: "Items", type: "lines" }, m("total", "Total"), s("pay", "Payment", ["Unpaid", "Claimed", "Paid"]), long("note", "Note"), s("source", "Source", ["QR", "Counter", "Phone", "Delivery"])] },
      customers: { label: "Customers", fields: [t("name", "Name", true), ph("phone", "Phone"), n("visits", "Visits"), long("notes", "Notes")] },
      expenses,
    },
    pages: [
      { title: "Today", icon: "📈", blocks: [
        { type: "stats", items: [stat("Orders today", "orders", "count", { period: "today" }), stat("Sales today", "orders", "sum", { field: "total", period: "today", where: [{ field: "status", op: "ne", value: "Cancelled" }] }), stat("Waiting", "orders", "count", { where: [{ field: "status", op: "in", value: ["New", "Accepted", "Preparing"] }] }), stat("Unpaid", "orders", "sum", { field: "total", where: [{ field: "pay", op: "ne", value: "Paid" }, { field: "status", op: "ne", value: "Cancelled" }] })] },
        { type: "chart", title: "Sales, last 7 days", collection: "orders", kind: "bar", groupBy: "day", agg: "sum", field: "total", period: "7d", where: [{ field: "status", op: "ne", value: "Cancelled" }] },
        { type: "chart", title: "Orders by table, 30 days", collection: "orders", kind: "bar", groupBy: "table", agg: "count", period: "30d" },
        { type: "board", title: "Live orders", collection: "orders", titleField: "table", subField: "lines", where: [{ field: "status", op: "in", value: ["New", "Accepted", "Preparing", "Ready"] }] },
      ] },
      { title: "Orders", icon: "🧾", blocks: [{ type: "board", title: "All orders", collection: "orders", titleField: "table", subField: "lines" }, { type: "table", title: "History", collection: "orders", columns: ["status", "table", "customer", "total", "pay"], limit: 40 }] },
      { title: "Menu", icon: "📖", blocks: [{ type: "form", title: "Add menu item", collection: "menu", fields: ["name", "category", "price"] }, { type: "table", title: "Menu", collection: "menu", columns: ["name", "category", "price", "available"], sortBy: "category", desc: false, limit: 100 }] },
      { title: "Customers", icon: "👥", blocks: [{ type: "form", title: "Add customer", collection: "customers" }, { type: "table", collection: "customers", columns: ["name", "phone", "visits"], limit: 50 }] },
      { title: "Money", icon: "💰", blocks: spendBlocks },
      { title: "Share", icon: "🔗", blocks: [{ type: "links", title: "Table QR and order link" }] },
    ],
  }),
  salon: (title) => ({
    title, icon: "💇", kind: "salon", accent: "#A98BF0",
    collections: {
      services: { label: "Services", fields: [t("name", "Service", true), m("price", "Price", true), n("minutes", "Minutes")] },
      bookings: { label: "Bookings", statuses: ["New", "Confirmed", "Done", "Cancelled", "No show"], fields: [t("name", "Name", true), ph("phone", "Phone"), t("service", "Service"), d("date", "Date"), { key: "time", label: "Time", type: "time" }, m("amount", "Amount"), long("note", "Note")] },
      customers: { label: "Clients", fields: [t("name", "Name", true), ph("phone", "Phone"), d("last_visit", "Last visit"), long("notes", "Notes")] },
      expenses,
    },
    pages: [
      { title: "Today", icon: "📈", blocks: [
        { type: "stats", items: [stat("Bookings today", "bookings", "count", { period: "today", dateField: "date" }), stat("New requests", "bookings", "count", { where: [{ field: "status", op: "eq", value: "New" }] }), stat("Earned this month", "bookings", "sum", { field: "amount", period: "month", dateField: "date", where: [{ field: "status", op: "eq", value: "Done" }] })] },
        { type: "board", title: "Bookings", collection: "bookings", titleField: "name", subField: "service" },
      ] },
      { title: "Services", icon: "✂️", blocks: [{ type: "form", collection: "services", title: "Add service" }, { type: "table", collection: "services", columns: ["name", "price", "minutes"], limit: 60 }] },
      { title: "Clients", icon: "👥", blocks: [{ type: "form", collection: "customers", title: "Add client" }, { type: "table", collection: "customers", columns: ["name", "phone", "last_visit"], limit: 60 }] },
      { title: "Money", icon: "💰", blocks: spendBlocks },
      { title: "Share", icon: "🔗", blocks: [{ type: "links", title: "Booking link" }] },
    ],
  }),
  shop: (title) => ({
    title, icon: "🛒", kind: "shop", accent: "#5FA6F0",
    collections: {
      products: { label: "Products", fields: [t("name", "Product", true), t("sku", "Code"), m("price", "Price", true), n("stock", "Stock"), t("unit", "Unit")] },
      sales: { label: "Sales", fields: [t("item", "Item", true), n("qty", "Qty"), m("amount", "Amount", true), d("date", "Date"), s("payment", "Payment", ["Cash", "UPI", "Card", "Udhaar"])] },
      udhaar: { label: "Udhaar", statuses: ["Open", "Paid"], fields: [t("customer", "Customer", true), ph("phone", "Phone"), m("amount", "Amount", true), d("due", "Due date"), long("note", "Note")] },
      expenses,
    },
    pages: [
      { title: "Today", icon: "📈", blocks: [
        { type: "stats", items: [stat("Sales today", "sales", "sum", { field: "amount", period: "today", dateField: "date" }), stat("Udhaar pending", "udhaar", "sum", { field: "amount", where: [{ field: "status", op: "eq", value: "Open" }] }), stat("Low stock items", "products", "count", { where: [{ field: "stock", op: "lte", value: 5 }] })] },
        { type: "chart", title: "Sales, last 7 days", collection: "sales", kind: "bar", groupBy: "day", agg: "sum", field: "amount", period: "7d", dateField: "date" },
        { type: "table", title: "Low stock", collection: "products", columns: ["name", "stock", "unit"], where: [{ field: "stock", op: "lte", value: 5 }], sortBy: "stock", desc: false, limit: 10 },
      ] },
      { title: "Stock", icon: "📦", blocks: [{ type: "form", collection: "products", title: "Add product" }, { type: "table", collection: "products", columns: ["name", "price", "stock", "unit"], sortBy: "name", desc: false, limit: 100 }] },
      { title: "Sales", icon: "🧾", blocks: [{ type: "form", collection: "sales", title: "Add sale" }, { type: "table", collection: "sales", columns: ["item", "qty", "amount", "payment", "date"], sortBy: "date", limit: 40 }] },
      { title: "Udhaar", icon: "📒", blocks: [{ type: "form", collection: "udhaar", title: "Add udhaar", fields: ["customer", "phone", "amount", "due"] }, { type: "board", collection: "udhaar", titleField: "customer", subField: "due" }] },
      { title: "Money", icon: "💰", blocks: spendBlocks },
    ],
  }),
  freelancer: (title) => ({
    title, icon: "💼", kind: "freelancer", accent: "#3FC9AE",
    collections: {
      clients: { label: "Clients", statuses: ["Lead", "Active", "Past"], fields: [t("name", "Name", true), t("email", "Email"), ph("phone", "Phone"), long("notes", "Notes"), t("message", "Message")] },
      projects: { label: "Projects", statuses: ["To do", "Doing", "Review", "Done"], fields: [t("title", "Project", true), t("client", "Client"), m("value", "Value"), d("due", "Due")] },
      invoices: { label: "Invoices", statuses: ["Draft", "Sent", "Paid", "Overdue"], fields: [t("number", "No.", true), t("client", "Client"), m("amount", "Amount", true), d("due", "Due")] },
      tasks: { label: "Tasks", statuses: ["To do", "Doing", "Done"], fields: [t("title", "Task", true), d("due", "Due")] },
    },
    pages: [
      { title: "Overview", icon: "📈", blocks: [
        { type: "stats", items: [stat("Active projects", "projects", "count", { where: [{ field: "status", op: "in", value: ["To do", "Doing", "Review"] }] }), stat("To collect", "invoices", "sum", { field: "amount", where: [{ field: "status", op: "in", value: ["Sent", "Overdue"] }] }), stat("Paid this month", "invoices", "sum", { field: "amount", period: "month", where: [{ field: "status", op: "eq", value: "Paid" }] })] },
        { type: "board", title: "Projects", collection: "projects", titleField: "title", subField: "client" },
      ] },
      { title: "Clients", icon: "👥", blocks: [{ type: "board", collection: "clients", titleField: "name", subField: "email" }, { type: "form", title: "Add client", collection: "clients", fields: ["name", "email", "phone"] }] },
      { title: "Invoices", icon: "🧾", blocks: [{ type: "board", collection: "invoices", titleField: "number", subField: "client" }, { type: "form", title: "Add invoice", collection: "invoices" }] },
      { title: "Tasks", icon: "✅", blocks: [{ type: "board", collection: "tasks", titleField: "title", subField: "due" }, { type: "form", title: "Add task", collection: "tasks" }] },
      { title: "Share", icon: "🔗", blocks: [{ type: "links", title: "Enquiry form" }] },
    ],
  }),
  gym: (title) => ({
    title, icon: "🏋️", kind: "gym", accent: "#EFA83B",
    collections: {
      members: { label: "Members", statuses: ["Active", "Expiring", "Expired"], fields: [t("name", "Name", true), ph("phone", "Phone"), t("plan", "Plan"), d("start", "Start"), d("expiry", "Expiry"), m("fee", "Fee"), t("message", "Message")] },
      payments: { label: "Payments", fields: [t("member", "Member", true), m("amount", "Amount", true), d("date", "Date"), s("mode", "Mode", ["Cash", "UPI", "Card"])] },
      expenses,
    },
    pages: [
      { title: "Overview", icon: "📈", blocks: [
        { type: "stats", items: [stat("Active members", "members", "count", { where: [{ field: "status", op: "eq", value: "Active" }] }), stat("Expiring", "members", "count", { where: [{ field: "status", op: "eq", value: "Expiring" }] }), stat("Collected this month", "payments", "sum", { field: "amount", period: "month", dateField: "date" })] },
        { type: "chart", title: "Collections by month", collection: "payments", kind: "bar", groupBy: "month", agg: "sum", field: "amount", dateField: "date" },
        { type: "board", title: "Members", collection: "members", titleField: "name", subField: "expiry" },
      ] },
      { title: "Members", icon: "👥", blocks: [{ type: "form", title: "Add member", collection: "members", fields: ["name", "phone", "plan", "start", "expiry", "fee"] }, { type: "table", collection: "members", columns: ["status", "name", "phone", "plan", "expiry"], sortBy: "expiry", desc: false, limit: 100 }] },
      { title: "Payments", icon: "💳", blocks: [{ type: "form", title: "Add payment", collection: "payments" }, { type: "table", collection: "payments", columns: ["member", "amount", "mode", "date"], sortBy: "date", limit: 40 }] },
      { title: "Money", icon: "💰", blocks: spendBlocks },
      { title: "Share", icon: "🔗", blocks: [{ type: "links", title: "Join / enquiry form" }] },
    ],
  }),
  personal: (title) => ({
    title, icon: "🗂️", kind: "personal", accent: "#7FBF93",
    collections: {
      tasks: { label: "Tasks", statuses: ["To do", "Doing", "Done"], fields: [t("title", "Task", true), d("due", "Due"), s("priority", "Priority", ["Low", "Medium", "High"])] },
      expenses,
      notes: { label: "Notes", fields: [t("title", "Title", true), long("body", "Note")] },
    },
    pages: [
      { title: "Home", icon: "🏠", blocks: [
        { type: "stats", items: [stat("Open tasks", "tasks", "count", { where: [{ field: "status", op: "ne", value: "Done" }] }), stat("Spent this month", "expenses", "sum", { field: "amount", period: "month", dateField: "date" })] },
        { type: "board", title: "Tasks", collection: "tasks", titleField: "title", subField: "due" },
        { type: "form", title: "Add task", collection: "tasks" },
      ] },
      { title: "Money", icon: "💰", blocks: spendBlocks },
      { title: "Notes", icon: "📝", blocks: [{ type: "form", collection: "notes", title: "New note" }, { type: "table", collection: "notes", columns: ["title", "body"], limit: 30 }] },
    ],
  }),
};

export const TEMPLATE_KINDS = Object.keys(RAW) as Array<Exclude<AppKind, "custom">>;

/** A cleaned, ready-to-store spec for a kind. Unknown kinds give a tiny blank app the agent can grow. */
export function templateSpec(kind: string, title?: string): VApp {
  const k = kind as Exclude<AppKind, "custom">;
  const name = (title || "").trim();
  if (RAW[k]) return cleanSpec(RAW[k](name || ({ restaurant: "My Restaurant", salon: "My Salon", shop: "My Shop", freelancer: "My Studio", gym: "My Gym", personal: "My Life" } as Record<string, string>)[k]));
  return cleanSpec({
    title: name || "My app", icon: "📊", kind: "custom",
    collections: { items: { label: "Items", statuses: ["To do", "Doing", "Done"], fields: [t("title", "Title", true), long("note", "Note"), d("date", "Date")] } },
    pages: [{ title: "Home", icon: "🏠", blocks: [{ type: "stats", items: [stat("Items", "items", "count")] }, { type: "board", collection: "items", titleField: "title" }, { type: "form", title: "Add item", collection: "items" }] }],
  });
}
