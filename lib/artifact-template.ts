// The fixed project template. Every website / app the agent builds is Vite + React + TypeScript + Tailwind (the same idea as Lovable):
// the agent writes only src/ files and the platform adds the rest (package.json with pinned versions, index.html, main.tsx, css, configs).
// Why: the stack never surprises the preview, the in-browser bundler (lib/artifact-bundle.ts) runs it instantly with no server, and the
// project downloads as a complete runnable folder. Pure string work, no React / server code.
import type { PFile } from "./artifact-bundle.ts";

const VERSIONS: Record<string, string> = {
  react: "18.3.1", "react-dom": "18.3.1", "react-router-dom": "6.28.0", "lucide-react": "0.462.0", "framer-motion": "11.11.17", recharts: "2.13.3",
  clsx: "2.1.1", "tailwind-merge": "2.5.4", "date-fns": "4.1.0", zustand: "4.5.5", "class-variance-authority": "0.7.0", "react-hook-form": "7.53.2",
  "@tanstack/react-query": "5.59.20", sonner: "1.7.0", "react-icons": "5.3.0", "react-countup": "6.5.3", "embla-carousel-react": "8.3.1",
};
const DEV: Record<string, string> = { vite: "5.4.11", "@vitejs/plugin-react": "4.3.4", typescript: "5.6.3", tailwindcss: "3.4.17", postcss: "8.4.49", autoprefixer: "10.4.20", "@types/react": "18.3.12", "@types/react-dom": "18.3.1" };

const has = (files: PFile[], p: string) => files.some((f) => f.path === p);
const isSrc = (p: string) => /\.(tsx?|jsx?|mjs)$/.test(p);

/** bare npm packages the sources import */
export function importedPackages(files: PFile[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    if (!isSrc(f.path)) continue;
    for (const m of f.content.matchAll(/(?:from\s+|import\s+|import\(\s*)["']([^"'./@][^"']*|@[^"'/]+\/[^"']+)["']/g)) {
      const parts = m[1].split("/");
      out.add(m[1].startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]);
    }
  }
  return [...out].sort();
}

const UTILS = `import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
`;

/** True when the files are a Vite / React style project (not Next.js, not a server). */
export function isViteStyle(files: PFile[]): boolean {
  if (files.some((f) => /(^|\/)(next\.config\.[mc]?[jt]s)$/.test(f.path) || /(^|\/)app\/(layout|page)\.[jt]sx?$/.test(f.path))) return false;
  const pk = files.find((f) => f.path === "package.json");
  if (pk) { try { const j = JSON.parse(pk.content); const d = { ...(j.dependencies ?? {}), ...(j.devDependencies ?? {}) }; if (d.next || d.nuxt || d.express || d["@sveltejs/kit"] || d.astro) return false; } catch { /* unreadable: go on */ } }
  return files.some((f) => /^src\/(App|main|index)\.(tsx|jsx)$/.test(f.path));
}

/** Adds whatever scaffold is missing. Never overwrites a file the agent wrote. */
export function completeViteProject(input: PFile[], title = "App"): PFile[] {
  if (!isViteStyle(input)) return input;
  const files = input.map((f) => ({ path: f.path, content: f.content }));
  const add = (path: string, content: string) => { if (!has(files, path)) files.push({ path, content }); };
  const ts = files.some((f) => /\.tsx?$/.test(f.path));
  const mainExt = files.some((f) => f.path === "src/App.jsx" || f.path === "src/main.jsx") && !ts ? "jsx" : "tsx";

  // shadcn style helper that many components import
  if (files.some((f) => isSrc(f.path) && /from\s+["'](@\/lib\/utils|\.{1,2}\/(?:\.\.\/)*lib\/utils)["']/.test(f.content))) add(mainExt === "tsx" ? "src/lib/utils.ts" : "src/lib/utils.js", UTILS);

  const pkgs = importedPackages(files).filter((p) => !["react", "react-dom"].includes(p));
  if (!has(files, "package.json")) {
    const deps: Record<string, string> = { react: VERSIONS.react, "react-dom": VERSIONS["react-dom"] };
    for (const p of pkgs) deps[p] = VERSIONS[p] ?? "latest";
    const dev: Record<string, string> = { ...DEV };
    if (mainExt === "jsx") { delete dev.typescript; delete dev["@types/react"]; delete dev["@types/react-dom"]; }
    const name = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "app";
    const sorted = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
    add("package.json", JSON.stringify({ name, private: true, version: "0.0.0", type: "module", scripts: { dev: "vite --host 0.0.0.0 --port 3000", build: mainExt === "tsx" ? "tsc --noEmit && vite build" : "vite build", preview: "vite preview" }, dependencies: sorted(deps), devDependencies: sorted(dev) }, null, 2));
  }
  const entry = files.find((f) => /^src\/main\.(tsx|jsx)$/.test(f.path))?.path;
  const app = files.find((f) => /^src\/App\.(tsx|jsx)$/.test(f.path));
  if (!entry && app) add(`src/main.${mainExt}`, `import { StrictMode } from "react";\nimport { createRoot } from "react-dom/client";\nimport App from "./App";\nimport "./index.css";\n\ncreateRoot(document.getElementById("root")!).render(\n  <StrictMode>\n    <App />\n  </StrictMode>\n);\n`);
  const mainPath = entry ?? `src/main.${mainExt}`;
  if (!files.some((f) => /\.html?$/i.test(f.path))) add("index.html", `<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>${title.replace(/[<>&"]/g, "")}</title>\n  </head>\n  <body>\n    <div id="root"></div>\n    <script type="module" src="/${mainPath}"></script>\n  </body>\n</html>\n`);
  const css = files.find((f) => /\.css$/.test(f.path) && /@tailwind|@import\s+["']tailwindcss/.test(f.content));
  if (!css && !files.some((f) => f.path === "src/index.css")) add("src/index.css", `@tailwind base;\n@tailwind components;\n@tailwind utilities;\n\nbody {\n  margin: 0;\n  font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;\n  -webkit-font-smoothing: antialiased;\n}\n`);
  add("tailwind.config.js", `export default {\n  content: ["./index.html", "./src/**/*.{ts,tsx,js,jsx}"],\n  darkMode: "class",\n  theme: { extend: {} },\n  plugins: [],\n};\n`);
  add("postcss.config.js", `export default {\n  plugins: { tailwindcss: {}, autoprefixer: {} },\n};\n`);
  add("vite.config.ts", `import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\nimport path from "path";\n\nexport default defineConfig({\n  plugins: [react()],\n  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },\n});\n`);
  if (mainExt === "tsx") add("tsconfig.json", JSON.stringify({ compilerOptions: { target: "ES2020", useDefineForClassFields: true, lib: ["ES2020", "DOM", "DOM.Iterable"], module: "ESNext", skipLibCheck: true, moduleResolution: "bundler", allowImportingTsExtensions: true, resolveJsonModule: true, isolatedModules: true, noEmit: true, jsx: "react-jsx", strict: false, baseUrl: ".", paths: { "@/*": ["src/*"] } }, include: ["src"] }, null, 2));
  return files;
}
