# Agent Machine — NO BRIDGE

App -> Firebase job -> this machine picks it up directly.
Owner keys: Venus Vault (vault.mjs), Prince-only. User keys: user-vault.mjs, user-only.
Full design: docs/NO_BRIDGE_VENUS_VAULT.md

Run: VAULT_FILE=./vault.json MACHINE_KEY_FILE=./machine.key node server.mjs
Admin: node vault-admin.mjs init|set NAME|list|rotate-machine
