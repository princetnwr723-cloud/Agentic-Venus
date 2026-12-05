# Browser sandbox template (build once)

```bash
npm i -g @e2b/cli
e2b auth login
cd e2b-template
e2b template build -n agenticvenus-browser -d e2b.Dockerfile --cpu-count 2 --memory-mb 4096
```

Then set `E2B_TEMPLATE=agenticvenus-browser` in Vercel (next to `E2B_API_KEY`) and redeploy.
Without `E2B_TEMPLATE` the app falls back to the stock e2b desktop image and installs Chrome on first start (slow, ~1-3 min).

If you change `PC_SETUP_VERSION` in `lib/pc-toolbelt.ts`, change the `echo 9` line in `e2b.Dockerfile` too and rebuild.
