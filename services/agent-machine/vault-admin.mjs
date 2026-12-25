// Venus Vault admin — Prince runs this on his own machine/PC only.
//   node vault-admin.mjs init            create vault.json, print recovery code ONCE
//   node vault-admin.mjs set NAME        value read from stdin (never argv, never chat)
//   node vault-admin.mjs list            names + versions only
//   node vault-admin.mjs rotate-machine  new machine key file, old one stops working
// Passphrase comes from VENUS_VAULT_PASSPHRASE in Prince's terminal session.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { initVault, unlockVault, newMachineKey, verifyAudit } from "./vault.mjs";

const file = process.env.VAULT_FILE ?? "./vault.json";
const [cmd, arg] = process.argv.slice(2);
const save = (vault) => writeFileSync(file, JSON.stringify(vault, null, 2), { mode: 0o600 });
const load = () => JSON.parse(readFileSync(file, "utf8"));
const unlock = (vault) => unlockVault(vault, { passphrase: process.env.VENUS_VAULT_PASSPHRASE });

if (cmd === "init") {
  if (existsSync(file)) throw new Error(`${file} already exists. Refusing to overwrite a vault.`);
  const machineKey = newMachineKey();
  const { vault, recoveryCode } = initVault(process.env.VENUS_VAULT_PASSPHRASE, { machineKey });
  save(vault);
  writeFileSync("./machine.key", machineKey, { mode: 0o600 });
  console.log("Vault created:", file);
  console.log("Machine key written: ./machine.key (0600, agent machine only)");
  console.log("RECOVERY CODE — likh kar offline rakho, dobara nahi dikhega:\n" + recoveryCode);
} else if (cmd === "set") {
  const vault = load();
  const value = readFileSync(0, "utf8").trim();
  const version = unlock(vault).set(arg, value);
  save(vault);
  console.log(`${arg} saved as version ${version}. Value kahin print nahi hua.`);
} else if (cmd === "list") {
  const vault = load();
  console.log(unlock(vault).names());
  console.log("audit chain ok:", verifyAudit(vault));
} else if (cmd === "rotate-machine") {
  const vault = load();
  const machineKey = newMachineKey();
  unlock(vault).rewrap({ machineKey });
  save(vault);
  writeFileSync("./machine.key", machineKey, { mode: 0o600 });
  console.log("Machine key rotated. Purani machine.key abb kaam nahi karegi.");
} else {
  console.log("Usage: init | set NAME (stdin) | list | rotate-machine");
}
