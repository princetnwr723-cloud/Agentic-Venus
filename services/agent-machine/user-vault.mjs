// User Vault — har user ki apni tijori. Prince isse KHOL NAHI SAKTA.
//
//  - User ki API key / plan token: user ke PC par device vault me, ya hamare
//    server par sirf ciphertext (Firestore users/{uid}/vault) me rehta hai.
//  - Har user ka apna Data Key, wrapped sirf user ke passphrase / device key
//    se. Owner vault se koi wrap NAHI hai — Prince ke paas iski chabi hi
//    nahi hai, isliye "bas mujhe pata hoga" dono taraf sach hai:
//    Prince ki Firebase-type keys sirf Prince ko, user ki keys sirf user ko.
//  - Job ke time: app unlock karke short-lived session (5 min) cloud PC ko
//    deta hai, key sirf job ki memory me khulti hai, job khatam = lock.
//    Server par plain key kabhi save nahi hoti, log kabhi nahi hoti.
//  - User passphrase bhool jaye to hum bhi nahi khol sakte: key dobara
//    lagani hogi. Ye kamzori nahi, yehi suraksha hai — onboarding me saaf
//    likhna hai.

import { initVault, unlockVault } from "./vault.mjs";

export const USER_SESSION_MS = 5 * 60_000;

/** New user vault. Recovery code user ko ek baar dikhao, usi ke paas rahega. */
export function initUserVault(uid, userPassphrase, { deviceKey } = {}) {
  const { vault, recoveryCode } = initVault(userPassphrase, { machineKey: deviceKey });
  vault.owner = uid;
  vault.kind = "user-vault-v1";
  // Rename machine wrap -> device wrap in meaning: it is the USER's device
  // key (PC/phone secure store), never Prince's machine key.
  return { vault, recoveryCode };
}

export function unlockUserVault(vault, uid, credential) {
  if (vault.owner !== uid) throw new Error("Ye vault is user ki nahi hai.");
  const session = unlockVault(vault, credential);
  const expiresAt = Date.now() + USER_SESSION_MS;
  return {
    get: (name) => {
      if (Date.now() > expiresAt) { session.lock(); throw new Error("User vault session khatam. App se dobara unlock karo."); }
      return session.get(name);
    },
    set: (name, value) => session.set(name, value),
    names: () => session.names(),
    lock: () => session.lock(),
    expiresAt,
  };
}

/** Server par save karne layak hissa: sirf ciphertext. Plain key isme nahi hoti. */
export function serverCopy(vault) {
  return {
    format: vault.format, kind: vault.kind, owner: vault.owner,
    salt: vault.salt, wraps: vault.wraps, secrets: vault.secrets,
    audit: vault.audit, createdAt: vault.createdAt,
  };
}
