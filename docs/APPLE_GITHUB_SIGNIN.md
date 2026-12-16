# Apple and GitHub sign-in

The login screen now shows **Continue with Google**, **Continue with Apple** and
**Continue with GitHub**. All three use Firebase Authentication, the same system
the email and Google sign-in already used, so no new environment variables are
needed in this repo.

The buttons will only work after the providers are enabled in Firebase.
Provider secrets stay in Firebase / Apple / GitHub — never commit them here.

## 1. GitHub

1. In GitHub, go to **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Set the **Authorization callback URL** to:

   ```text
   https://YOUR_FIREBASE_AUTH_DOMAIN/__/auth/handler
   ```

   `YOUR_FIREBASE_AUTH_DOMAIN` is the value of
   `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` (usually
   `your-project.firebaseapp.com`).
3. Copy the **Client ID** and generate a **Client secret**.
4. In the Firebase Console, go to **Authentication → Sign-in method → GitHub**,
   enable it, and paste the Client ID and Client secret.

## 2. Apple

Sign in with Apple on the web needs an Apple Developer account.

1. In the Apple Developer portal, create or open an **App ID** with
   **Sign in with Apple** enabled.
2. Create a **Services ID** (this is the client ID Firebase asks for) and
   configure Sign in with Apple on it:
   - Domain: `YOUR_FIREBASE_AUTH_DOMAIN`
   - Return URL: `https://YOUR_FIREBASE_AUTH_DOMAIN/__/auth/handler`
3. Create a **Sign in with Apple key** (`.p8` file) and note your **Team ID**
   and the **Key ID**.
4. In the Firebase Console, go to **Authentication → Sign-in method → Apple**,
   enable it, and enter the Services ID, Team ID, Key ID and the `.p8` key.

## 3. Authorized domains

In Firebase Console → **Authentication → Settings → Authorized domains**, make
sure every domain the login page runs on is listed (production domain,
`localhost` for local testing).

## 4. Test

- Open `/login` and try each button.
- If a button says the provider "is not enabled yet", step 1 or 2 above is
  not finished in Firebase.
- If an email already has an account through another method (for example
  Google) and the same email is used with Apple or GitHub, Firebase reports
  `auth/account-exists-with-different-credential`; the login screen tells the
  person to sign in with their original method first.

The phone app and desktop app hand social sign-in to the real browser through
`/native-login?provider=google|apple|github`, exactly like Google did before.
