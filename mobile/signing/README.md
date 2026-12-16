# Fixed debug signing key
This keystore (password `android`, alias `androiddebugkey`) is the standard public "debug" kind, NOT a secret.
It is committed on purpose so every APK the workflow builds has the SAME signature.
Without it each GitHub run could make a new random key, and Android then refuses to install the new APK
over the old app ("App not installed"). Do not use it for the Play Store (use the ANDROID_KEYSTORE_* secrets there).
