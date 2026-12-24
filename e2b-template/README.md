# Browser sandbox template (build once)

```bash
npm i -g @e2b/cli
e2b auth login
cd e2b-template
e2b template build -n agenticvenus-browser -d e2b.Dockerfile --cpu-count 2 --memory-mb 2048
```

## Bigger machines for paid plans (build once each, same image)

E2B fixes CPU/RAM at template build time, so paid plans use bigger builds of the same image:

```bash
e2b template build -n agenticvenus-browser-pro  -d e2b.Dockerfile --cpu-count 4 --memory-mb 4096
e2b template build -n agenticvenus-browser-plus -d e2b.Dockerfile --cpu-count 4 --memory-mb 8192
e2b template build -n agenticvenus-browser-max  -d e2b.Dockerfile --cpu-count 8 --memory-mb 8192
```

Then set `E2B_TEMPLATE_PRO=agenticvenus-browser-pro`, `E2B_TEMPLATE_PLUS=agenticvenus-browser-plus`
and `E2B_TEMPLATE_MAX=agenticvenus-browser-max` (Free uses `E2B_TEMPLATE`, or `E2B_TEMPLATE_FREE`).
Without a per-plan template, that plan falls back to the shared `E2B_TEMPLATE` size — the plan
still works, it just does not get the bigger machine until the template is built.

Then set `E2B_TEMPLATE=agenticvenus-browser` in the server / bridge environment (next to `E2B_API_KEY`) and restart.
Without `E2B_TEMPLATE` the app falls back to the stock e2b desktop image and installs Chrome on first start (slow, ~1-3 min).

What is inside: Google Chrome (one profile, `/home/user/.chrome-agent`), a 1920x1080 screen, no desktop (a watchdog reopens Chrome within a second if it is closed),
uBlock Origin Lite (force-installed by Chrome policy, `chrome-policy.json`), downloads go to `~/Downloads`, Node 22, Python libraries, ffmpeg, LibreOffice (convert only).

Also set `VAULT_KEY` on the server: saved logins/cookies/extensions of each browser are backed up ENCRYPTED with it (AES-256-GCM, bound to user + chat).

If you change `PC_SETUP_VERSION` in `lib/pc-toolbelt.ts`, change the `echo 9` line in `e2b.Dockerfile` too and rebuild.
