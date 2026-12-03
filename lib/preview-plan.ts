// Venus Apps: HOW to run a project so it can be seen, whatever it is written in. Pure functions (no server code, no imports):
// from the file list and the text of a few marker files (package.json, requirements.txt, ...) it finds the project folder (it may be a
// subfolder such as dashboard/), recognises the framework, and writes the one command that serves it on 0.0.0.0:PORT inside the
// computer. The Preview tab then shows that port. Used by preview-server.ts; tested in scripts/tests/preview-plan.test.mjs.

export type RunPlan = {
  id: string; label: string;
  dir: string;                       // project folder relative to the workspace root ("" = the root)
  port: number; score: number;
  needs?: string[];                  // programs that must exist (php, ruby, go, java, ...)
  install?: string;                  // shell, run before the server starts
  cmd: string;                       // the server command (run with exec)
  env?: Record<string, string>;
  note: string;
};

const IGNORED = /(^|\/)(node_modules|\.git|\.next|dist|build|\.venv|venv|__pycache__|target|vendor|\.vercel|\.nuxt|\.svelte-kit|\.output|\.cache|coverage)(\/|$)/;
const MARKER = /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|Pipfile|manage\.py|composer\.json|artisan|Gemfile|config\.ru|go\.mod|main\.go|pom\.xml|build\.gradle(\.kts)?|Cargo\.toml|mix\.exs|pubspec\.yaml|index\.php|index\.html|(app|main|server|api|index|wsgi|application|streamlit_app)\.py|app\.rb|[^/]+\.csproj)$/;
const READ = /(^|\/)(package\.json|requirements\.txt|pyproject\.toml|Pipfile|composer\.json|Gemfile|pom\.xml|build\.gradle(\.kts)?|Cargo\.toml|mix\.exs|pubspec\.yaml|(app|main|server|api|index|wsgi|application|streamlit_app)\.py|app\.rb|config\.ru|[^/]+\.csproj)$/;
const PY_ENTRIES = ["app.py", "main.py", "server.py", "api.py", "index.py", "application.py", "wsgi.py", "streamlit_app.py"];

const clean = (files: string[]) => files.map((f) => String(f).replace(/^\.\//, "")).filter((f) => f && !IGNORED.test(f));
const depthOf = (dir: string) => (dir ? dir.split("/").length : 0);
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const dirname = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** Which files the server should read (small, capped) before calling planRun. */
export function filesToRead(rawFiles: string[]): string[] {
  return clean(rawFiles).filter((f) => depthOf(dirname(f)) <= 3 && READ.test(f)).slice(0, 40);
}
/** The folders that look like a project (a marker file lives there). */
export function projectDirs(rawFiles: string[]): string[] {
  return [...new Set(clean(rawFiles).filter((f) => depthOf(dirname(f)) <= 3 && MARKER.test(f)).map(dirname))].sort((a, b) => depthOf(a) - depthOf(b) || a.localeCompare(b)).slice(0, 30);
}

type Pkg = { scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; main?: string };
const NPM_INSTALL = "[ -d node_modules ] || npm install --no-audit --no-fund";
const pip = (args: string) => `(pip install -q --break-system-packages ${args} || pip install -q ${args}) 2>&1 | tail -3`;
const pyEnsure = (mod: string, pkg: string) => `python3 -c "import ${mod}" 2>/dev/null || ${pip(pkg)}`;

export function planRun(rawFiles: string[], read: (path: string) => string | undefined, port = 3000): RunPlan | null {
  const files = clean(rawFiles), set = new Set(files);
  const has = (dir: string, name: string) => set.has(join(dir, name));
  const plans: RunPlan[] = [];
  const add = (p: Omit<RunPlan, "port">) => plans.push({ ...p, port });
  const P = String(port);

  for (const dir of projectDirs(files)) {
    // ---------------- Node / JavaScript ----------------
    const pkgText = read(join(dir, "package.json"));
    if (pkgText !== undefined) {
      let pkg: Pkg | null = null;
      try { pkg = JSON.parse(pkgText); } catch { pkg = null; }
      if (pkg && typeof pkg === "object") {
        const sc = pkg.scripts ?? {}, deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
        const d = (n: string) => n in deps;
        const simple = (s: string | undefined, re: RegExp) => !!s && re.test(s.trim());
        let id = "node", label = "Node app", cmd = "", score = 0, note = "";
        const dev = sc.dev, start = sc.start;
        if (d("next")) {
          id = "next"; label = "Next.js"; score = 130;
          cmd = !dev || simple(dev, /^next dev\b/) ? `npx next dev -H 0.0.0.0 -p ${P}` : `npm run dev -- -H 0.0.0.0 -p ${P}`;
        } else if (d("nuxt") || d("nuxt3")) {
          id = "nuxt"; label = "Nuxt"; score = 125;
          cmd = !dev || simple(dev, /^nuxt(i)? dev\b/) ? `npx nuxt dev --host 0.0.0.0 --port ${P}` : `npm run dev -- --host 0.0.0.0 --port ${P}`;
        } else if (d("astro")) {
          id = "astro"; label = "Astro"; score = 125;
          cmd = !dev || simple(dev, /^astro dev\b/) ? `npx astro dev --host 0.0.0.0 --port ${P}` : `npm run dev -- --host 0.0.0.0 --port ${P}`;
        } else if (d("@sveltejs/kit")) {
          id = "sveltekit"; label = "SvelteKit"; score = 125; cmd = `npm run dev -- --host 0.0.0.0 --port ${P}`;
        } else if (d("@angular/core") && (d("@angular/cli") || has(dir, "angular.json"))) {
          id = "angular"; label = "Angular"; score = 125; cmd = `npx ng serve --host 0.0.0.0 --port ${P} --disable-host-check`;
        } else if (d("gatsby")) {
          id = "gatsby"; label = "Gatsby"; score = 120; cmd = `npx gatsby develop -H 0.0.0.0 -p ${P}`;
        } else if (d("react-scripts")) {
          id = "cra"; label = "React (Create React App)"; score = 125; cmd = "npm start";
        } else if (d("@vue/cli-service")) {
          id = "vuecli"; label = "Vue CLI"; score = 120; cmd = `npx vue-cli-service serve --host 0.0.0.0 --port ${P}`;
        } else if (d("vite")) {
          id = "vite"; label = d("react") ? "Vite + React" : d("vue") ? "Vite + Vue" : d("svelte") ? "Vite + Svelte" : d("preact") ? "Vite + Preact" : d("solid-js") ? "Vite + Solid" : "Vite";
          score = 130; cmd = !dev || simple(dev, /^vite(\s|$)/) ? `npx vite --host 0.0.0.0 --port ${P}` : `npm run dev -- --host 0.0.0.0 --port ${P}`;
        } else if (d("parcel")) {
          id = "parcel"; label = "Parcel"; score = 100; cmd = sc.start || sc.dev ? `npm run ${sc.dev ? "dev" : "start"}` : `npx parcel index.html --host 0.0.0.0 --port ${P}`;
        } else if (dev) { label = "Node app (npm run dev)"; score = 80; cmd = "npm run dev"; }
        else if (start) { label = "Node app (npm start)"; score = 78; cmd = "npm start"; }
        else if (sc.serve) { label = "Node app (npm run serve)"; score = 70; cmd = "npm run serve"; }
        else {
          const main = [pkg.main, "server.js", "index.js", "app.js", "main.js", "server.mjs", "index.mjs"].find((f) => f && has(dir, f));
          if (main) { label = "Node server"; score = 60; cmd = `node ${main}`; }
        }
        if (cmd) {
          note = `${label}: runs with ${cmd.replace(/\s+--host 0\.0\.0\.0.*$/, "")} in ${dir || "the project root"}. The first start installs packages and can take a minute.`;
          add({ id, label, dir, score: score - depthOf(dir), install: NPM_INSTALL, cmd, note, ...(id === "cra" ? { env: { DANGEROUSLY_DISABLE_HOST_CHECK: "true" } } : {}) });
        }
      }
    }

    // ---------------- Python ----------------
    const entries = PY_ENTRIES.filter((f) => has(dir, f));
    const reqs = [read(join(dir, "requirements.txt")), read(join(dir, "pyproject.toml")), read(join(dir, "Pipfile"))].filter(Boolean).join("\n").toLowerCase();
    const installReq = has(dir, "requirements.txt") ? pip("-r requirements.txt") : has(dir, "pyproject.toml") ? pip(".") : "";
    if (has(dir, "manage.py")) {
      add({ id: "django", label: "Django", dir, score: 120 - depthOf(dir), install: [installReq, pyEnsure("django", "django")].filter(Boolean).join("\n"), cmd: `python3 manage.py runserver 0.0.0.0:${P}`,
        note: "Django: if the page says DisallowedHost, set ALLOWED_HOSTS = ['*'] in settings.py (the preview address is not localhost)." });
    } else if (entries.length || reqs) {
      const text = (f: string) => (read(join(dir, f)) ?? "");
      const find = (re: RegExp) => entries.find((f) => re.test(text(f)));
      const mod = (f: string) => f.replace(/\.py$/, "");
      const st = find(/\bimport streamlit\b|\bfrom streamlit\b/) ?? (reqs.includes("streamlit") ? entries[0] : undefined);
      const gr = find(/\bimport gradio\b|\bfrom gradio\b/) ?? (reqs.includes("gradio") ? entries[0] : undefined);
      const fa = find(/\bFastAPI\s*\(/);
      const fl = find(/\bFlask\s*\(/);
      if (st) add({ id: "streamlit", label: "Streamlit", dir, score: 120 - depthOf(dir), install: [installReq, pyEnsure("streamlit", "streamlit")].filter(Boolean).join("\n"), cmd: `python3 -m streamlit run ${st} --server.port ${P} --server.address 0.0.0.0 --server.headless true`, note: "Streamlit app." });
      else if (gr) add({ id: "gradio", label: "Gradio", dir, score: 115 - depthOf(dir), install: [installReq, pyEnsure("gradio", "gradio")].filter(Boolean).join("\n"), cmd: `python3 ${gr}`, env: { GRADIO_SERVER_NAME: "0.0.0.0", GRADIO_SERVER_PORT: P }, note: "Gradio app." });
      else if (fa) add({ id: "fastapi", label: "FastAPI", dir, score: 118 - depthOf(dir), install: [installReq, pyEnsure("fastapi", "fastapi"), pyEnsure("uvicorn", "uvicorn")].filter(Boolean).join("\n"), cmd: `python3 -m uvicorn ${mod(fa)}:app --host 0.0.0.0 --port ${P}`, note: "FastAPI: the interactive API docs are at /docs." });
      else if (fl) add({ id: "flask", label: "Flask", dir, score: 118 - depthOf(dir), install: [installReq, pyEnsure("flask", "flask")].filter(Boolean).join("\n"), cmd: `python3 -m flask --app ${mod(fl)} run --host 0.0.0.0 --port ${P}`, note: "Flask app." });
    }

    // ---------------- PHP ----------------
    if (has(dir, "composer.json") || has(dir, "index.php") || has(dir, "public/index.php")) {
      const composer = read(join(dir, "composer.json")) ?? "";
      if (has(dir, "artisan") || /laravel\/framework/.test(composer)) {
        add({ id: "laravel", label: "Laravel", dir, score: 120 - depthOf(dir), needs: ["php", "composer"], install: "[ -d vendor ] || composer install --no-interaction -q\n[ -f .env ] || { [ -f .env.example ] && cp .env.example .env && php artisan key:generate -q; }", cmd: `php artisan serve --host=0.0.0.0 --port=${P}`, note: "Laravel (php artisan serve)." });
      } else if (has(dir, "index.php") || has(dir, "public/index.php")) {
        const docroot = has(dir, "public/index.php") ? "public" : ".";
        add({ id: "php", label: "PHP", dir, score: 100 - depthOf(dir), needs: ["php"], cmd: `php -S 0.0.0.0:${P} -t ${docroot}`, note: "PHP built-in server." });
      }
    }

    // ---------------- Ruby ----------------
    if (has(dir, "Gemfile") || has(dir, "config.ru") || has(dir, "app.rb")) {
      const gem = (read(join(dir, "Gemfile")) ?? "").toLowerCase(), app = (read(join(dir, "app.rb")) ?? "").toLowerCase();
      if (/\brails\b/.test(gem)) add({ id: "rails", label: "Ruby on Rails", dir, score: 120 - depthOf(dir), needs: ["ruby", "bundle"], install: "bundle install -q", cmd: `bin/rails server -b 0.0.0.0 -p ${P}`, note: "Rails: if the page says Blocked host, add config.hosts.clear to config/environments/development.rb." });
      else if (has(dir, "config.ru")) add({ id: "rack", label: "Ruby (Rack)", dir, score: 95 - depthOf(dir), needs: ["ruby", "bundle"], install: has(dir, "Gemfile") ? "bundle install -q" : undefined, cmd: `bundle exec rackup -o 0.0.0.0 -p ${P}`, note: "Rack app." });
      else if (/sinatra/.test(gem + app) && has(dir, "app.rb")) add({ id: "sinatra", label: "Sinatra", dir, score: 95 - depthOf(dir), needs: ["ruby", "bundle"], install: has(dir, "Gemfile") ? "bundle install -q" : "gem install sinatra webrick -q --no-document", cmd: `ruby app.rb -o 0.0.0.0 -p ${P}`, note: "Sinatra app." });
    }

    // ---------------- Go, Java, Rust, .NET, Elixir, Flutter ----------------
    if (has(dir, "go.mod") && (has(dir, "main.go") || files.some((f) => f.startsWith(join(dir, "cmd/"))))) {
      add({ id: "go", label: "Go", dir, score: 60 - depthOf(dir), needs: ["go"], cmd: "go run .", env: { PORT: P }, note: "Go: the server must listen on the PORT environment variable (or :3000)." });
    }
    const pom = (read(join(dir, "pom.xml")) ?? "").toLowerCase();
    const gradle = (read(join(dir, "build.gradle")) ?? read(join(dir, "build.gradle.kts")) ?? "").toLowerCase();
    if (/spring-boot/.test(pom)) add({ id: "spring", label: "Java (Spring Boot)", dir, score: 100 - depthOf(dir), needs: ["java", ...(has(dir, "mvnw") ? [] : ["mvn"])], cmd: `${has(dir, "mvnw") ? "sh ./mvnw" : "mvn"} -q -DskipTests spring-boot:run -Dspring-boot.run.arguments=--server.port=${P}`, note: "Spring Boot via Maven. The first start downloads dependencies and can take several minutes." });
    else if (/org\.springframework\.boot/.test(gradle)) add({ id: "spring", label: "Java (Spring Boot)", dir, score: 100 - depthOf(dir), needs: ["java"], cmd: `${has(dir, "gradlew") ? "sh ./gradlew" : "gradle"} bootRun --args=--server.port=${P}`, note: "Spring Boot via Gradle. The first start can take several minutes." });
    if (has(dir, "Cargo.toml")) add({ id: "rust", label: "Rust", dir, score: 55 - depthOf(dir), needs: ["cargo"], cmd: "cargo run", env: { PORT: P }, note: "Rust: the server must listen on the PORT environment variable (or 0.0.0.0:3000). The first build can take minutes." });
    const cs = files.find((f) => dirname(f) === dir && /\.csproj$/.test(f));
    if (cs) add({ id: "dotnet", label: ".NET", dir, score: 70 - depthOf(dir), needs: ["dotnet"], cmd: `dotnet run --urls http://0.0.0.0:${P}`, note: ".NET web app." });
    if (has(dir, "mix.exs") && /phoenix/.test((read(join(dir, "mix.exs")) ?? "").toLowerCase())) add({ id: "phoenix", label: "Elixir (Phoenix)", dir, score: 80 - depthOf(dir), needs: ["mix"], install: "mix deps.get", cmd: "mix phx.server", env: { PORT: P }, note: "Phoenix app." });
    if (has(dir, "pubspec.yaml") && /flutter/.test((read(join(dir, "pubspec.yaml")) ?? "").toLowerCase())) add({ id: "flutter", label: "Flutter (web)", dir, score: 80 - depthOf(dir), needs: ["flutter"], cmd: `flutter run -d web-server --web-hostname 0.0.0.0 --web-port ${P}`, note: "Flutter web." });

    // ---------------- static fallback: a folder with an index.html ----------------
    if (has(dir, "index.html")) add({ id: "static", label: "Static website", dir, score: 20 - depthOf(dir), cmd: `python3 -m http.server ${P} --bind 0.0.0.0`, note: "Static files served as they are." });
  }
  if (!plans.length) return null;
  return plans.sort((a, b) => b.score - a.score || depthOf(a.dir) - depthOf(b.dir) || a.dir.localeCompare(b.dir))[0];
}

const sq = (s: string) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const PKGS: Record<string, string> = { php: "php-cli", composer: "composer", ruby: "ruby-full", bundle: "ruby-bundler", go: "golang-go", java: "default-jdk", mvn: "maven", cargo: "cargo", dotnet: "dotnet-sdk-8.0", mix: "elixir" };

/** The shell script that frees the port, installs what is missing and starts the server in the foreground. */
export function buildScript(rootAbs: string, plan: RunPlan): string {
  const L: string[] = [
    `cd ${sq(rootAbs)}${plan.dir ? ` && cd ${sq(plan.dir)}` : ""} || exit 1`,
    `fuser -k ${plan.port}/tcp >/dev/null 2>&1 || true`,
    `pkill -f 'http.server ${plan.port}' >/dev/null 2>&1 || true`,
    `export PATH="$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/go/bin:$HOME/.cargo/bin:$HOME/.dotnet:$HOME/flutter/bin:$PATH"`,
    `export __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=.e2b.app HOST=0.0.0.0 BROWSER=none CI=1 PORT=${plan.port}`,
    ...Object.entries(plan.env ?? {}).map(([k, v]) => `export ${k.replace(/[^A-Za-z0-9_]/g, "")}=${sq(v)}`),
    `printf '[venus] %s in %s on port %s\\n' ${sq(plan.label)} ${sq(plan.dir || ".")} ${sq(String(plan.port))}`,
  ];
  for (const bin of plan.needs ?? []) {
    const pk = PKGS[bin];
    L.push(`if ! command -v ${bin} >/dev/null 2>&1; then${pk ? ` echo '[venus] ${bin} is not installed here, installing it...'; (sudo -n apt-get update -qq && sudo -n apt-get install -y -qq ${pk}) >/dev/null 2>&1 || apt-get install -y -qq ${pk} >/dev/null 2>&1;` : ""} fi`);
    L.push(`command -v ${bin} >/dev/null 2>&1 || { echo '[venus] ${bin} could not be installed on this computer. Ask the agent to install it (or use the Terminal tab).'; exit 127; }`);
  }
  if (plan.install) L.push(plan.install);
  L.push(`exec ${plan.cmd}`);
  return L.join("\n") + "\n";
}

/** A page that is only the entry of a bundler (Vite, CRA, Parcel ...): opening it as a plain file shows a blank page. */
export function isBundlerEntry(html: string): boolean {
  const t = String(html ?? "");
  return /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']\/?(src|app|main)\//i.test(t) || /<script\b[^>]*\bsrc=["']\/?src\/[^"']+\.(jsx?|tsx?|vue|svelte|mjs)["']/i.test(t) || /%PUBLIC_URL%/.test(t) || /\/@vite\/client|\/@react-refresh/.test(t);
}
