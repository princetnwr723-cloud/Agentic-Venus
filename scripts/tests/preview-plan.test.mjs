import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScript, filesToRead, isBundlerEntry, planRun, projectDirs } from '../../lib/preview-plan.ts';

const run = (files, contents = {}) => planRun(files, (p) => contents[p]);
const pkg = (o) => JSON.stringify(o);

test('the dashboard the agent wrote in dashboard/ (Vite + React) is found and served from that folder', () => {
  const files = ['.gitignore', 'VENUS.md', 'dashboard/.gitignore', 'dashboard/README.md', 'dashboard/index.html', 'dashboard/package-lock.json', 'dashboard/package.json', 'dashboard/postcss.config.js', 'dashboard/public/favicon.svg', 'dashboard/src/main.jsx', 'dashboard/src/App.jsx'];
  const p = run(files, { 'dashboard/package.json': pkg({ scripts: { dev: 'vite', build: 'vite build' }, dependencies: { react: '^18', 'react-dom': '^18' }, devDependencies: { vite: '^5', tailwindcss: '^3' } }) });
  assert.equal(p.id, 'vite');
  assert.equal(p.label, 'Vite + React');
  assert.equal(p.dir, 'dashboard');
  assert.equal(p.cmd, 'npx vite --host 0.0.0.0 --port 3000');
  assert.match(p.install, /npm install/);
});

test('Next.js, CRA, Nuxt, Astro, SvelteKit, Angular get the right command and host flags', () => {
  const one = (deps, scripts = { dev: 'x' }, extra = []) => run(['package.json', ...extra], { 'package.json': pkg({ scripts, dependencies: deps }) });
  assert.equal(one({ next: '14', react: '18' }, { dev: 'next dev' }).cmd, 'npx next dev -H 0.0.0.0 -p 3000');
  assert.equal(one({ next: '14' }, { dev: 'next dev --turbo' }).cmd, 'npx next dev -H 0.0.0.0 -p 3000');
  assert.equal(one({ next: '14' }, { dev: 'cross-env A=1 next dev' }).cmd, 'npm run dev -- -H 0.0.0.0 -p 3000');
  const cra = one({ 'react-scripts': '5' }, { start: 'react-scripts start' });
  assert.equal(cra.cmd, 'npm start'); assert.equal(cra.env.DANGEROUSLY_DISABLE_HOST_CHECK, 'true');
  assert.equal(one({ nuxt: '3' }).id, 'nuxt');
  assert.equal(one({ astro: '4' }, { dev: 'astro dev' }).cmd, 'npx astro dev --host 0.0.0.0 --port 3000');
  assert.equal(one({ '@sveltejs/kit': '2' }).cmd, 'npm run dev -- --host 0.0.0.0 --port 3000');
  assert.match(one({ '@angular/core': '17', '@angular/cli': '17' }, { start: 'ng serve' }).cmd, /ng serve --host 0\.0\.0\.0 --port 3000/);
  assert.equal(one({ express: '4' }, { start: 'node server.js' }).cmd, 'npm start');
  assert.equal(one({ express: '4' }, {}, ['server.js']).cmd, 'node server.js');
  assert.equal(one({}, {}), null);
});

test('a frontend beats the backend next to it, and a shallow project beats a deep one', () => {
  const files = ['package.json', 'server/package.json', 'client/package.json', 'client/index.html'];
  const p = run(files, {
    'package.json': pkg({ scripts: { dev: 'concurrently "npm:server" "npm:client"' }, devDependencies: { concurrently: '8' } }),
    'server/package.json': pkg({ scripts: { start: 'node index.js' }, dependencies: { express: '4' } }),
    'client/package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '5' }, dependencies: { vue: '3' } }),
  });
  assert.equal(p.dir, 'client'); assert.equal(p.label, 'Vite + Vue');
});

test('Python web frameworks: Flask, FastAPI, Django, Streamlit, Gradio', () => {
  const flask = run(['app.py', 'requirements.txt', 'templates/index.html'], { 'app.py': 'from flask import Flask\napp = Flask(__name__)', 'requirements.txt': 'flask' });
  assert.equal(flask.id, 'flask'); assert.equal(flask.cmd, 'python3 -m flask --app app run --host 0.0.0.0 --port 3000'); assert.match(flask.install, /-r requirements\.txt/);
  const fast = run(['backend/main.py', 'backend/requirements.txt'], { 'backend/main.py': 'app = FastAPI()', 'backend/requirements.txt': 'fastapi\nuvicorn' });
  assert.equal(fast.dir, 'backend'); assert.equal(fast.cmd, 'python3 -m uvicorn main:app --host 0.0.0.0 --port 3000');
  assert.equal(run(['manage.py', 'site/settings.py']).id, 'django');
  const st = run(['app.py'], { 'app.py': 'import streamlit as st' });
  assert.match(st.cmd, /streamlit run app\.py --server\.port 3000 --server\.address 0\.0\.0\.0/);
  const gr = run(['app.py'], { 'app.py': 'import gradio as gr' });
  assert.equal(gr.env.GRADIO_SERVER_NAME, '0.0.0.0');
  assert.equal(run(['script.py', 'util.py']), null, 'a plain script is not a web app');
  assert.equal(run(['main.py'], { 'main.py': 'print("hi")' }), null);
});

test('PHP, Laravel, Ruby, Go, Java, Rust, .NET, static', () => {
  assert.equal(run(['index.php', 'style.css']).cmd, 'php -S 0.0.0.0:3000 -t .');
  assert.equal(run(['public/index.php', 'composer.json']).cmd, 'php -S 0.0.0.0:3000 -t public');
  const lv = run(['composer.json', 'artisan'], { 'composer.json': '{"require":{"laravel/framework":"^11"}}' });
  assert.equal(lv.id, 'laravel'); assert.deepEqual(lv.needs, ['php', 'composer']);
  assert.equal(run(['Gemfile', 'bin/rails'], { Gemfile: "gem 'rails'" }).id, 'rails');
  assert.equal(run(['app.rb'], { 'app.rb': "require 'sinatra'" }).cmd, 'ruby app.rb -o 0.0.0.0 -p 3000');
  assert.equal(run(['go.mod', 'main.go']).env.PORT, '3000');
  assert.match(run(['pom.xml', 'mvnw'], { 'pom.xml': '<artifactId>spring-boot-starter-web</artifactId>' }).cmd, /^sh \.\/mvnw .*--server\.port=3000$/);
  assert.equal(run(['Cargo.toml', 'src/main.rs']).id, 'rust');
  assert.equal(run(['Api.csproj', 'Program.cs']).cmd, 'dotnet run --urls http://0.0.0.0:3000');
  const st = run(['index.html', 'style.css']);
  assert.equal(st.id, 'static'); assert.equal(st.cmd, 'python3 -m http.server 3000 --bind 0.0.0.0');
  assert.equal(run(['site/index.html']).dir, 'site');
  assert.equal(run([]), null);
  assert.equal(run(['node_modules/x/package.json', '.git/HEAD']), null);
});

test('which files to read and which folders are projects', () => {
  const files = ['package.json', 'a/b/c/d/e/package.json', 'node_modules/z/package.json', 'src/app.py', 'README.md', 'dashboard/package.json'];
  assert.deepEqual(filesToRead(files), ['package.json', 'src/app.py', 'dashboard/package.json']);
  assert.deepEqual(projectDirs(files), ['', 'dashboard', 'src']);
});

test('the start script frees the port, installs missing runtimes, quotes everything and runs the server in the foreground', () => {
  const p = run(['my app/package.json'], { 'my app/package.json': pkg({ scripts: { dev: 'vite' }, devDependencies: { vite: '5' } }) });
  const s = buildScript("/home/user/ws/o'neil", p);
  assert.match(s, /^cd '\/home\/user\/ws\/o'\\''neil' && cd 'my app' \|\| exit 1/);
  assert.match(s, /fuser -k 3000\/tcp/);
  assert.match(s, /__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=\.e2b\.app/);
  assert.match(s, /exec npx vite --host 0\.0\.0\.0 --port 3000\n$/);
  const php = buildScript('/w', run(['index.php']));
  assert.match(php, /command -v php/); assert.match(php, /apt-get install -y -qq php-cli/); assert.match(php, /exit 127/);
});

test('a bundler entry page (blank when opened as a plain file) is recognised, a normal page is not', () => {
  assert.ok(isBundlerEntry('<div id="root"></div><script type="module" src="/src/main.jsx"></script>'));
  assert.ok(isBundlerEntry('<script src="/src/index.tsx"></script>'));
  assert.ok(isBundlerEntry('<link rel="icon" href="%PUBLIC_URL%/favicon.ico">'));
  assert.ok(!isBundlerEntry('<h1>Hello</h1><script src="app.js"></script>'));
  assert.ok(!isBundlerEntry('<script type="module" src="https://cdn.example.com/x.js"></script>'));
});
