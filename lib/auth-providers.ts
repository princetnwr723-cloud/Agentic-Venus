import {
  GithubAuthProvider,
  GoogleAuthProvider,
  OAuthProvider,
  type AuthProvider,
} from "firebase/auth";

/** The social sign-in providers shown on the login screen. */
export type SocialProviderId = "google" | "apple" | "github";

export const SOCIAL_PROVIDER_LABELS: Record<SocialProviderId, string> = {
  google: "Google",
  apple: "Apple",
  github: "GitHub",
};

export function isSocialProviderId(value: string | null | undefined): value is SocialProviderId {
  return value === "google" || value === "apple" || value === "github";
}

/**
 * Build the Firebase provider for a social sign-in button.
 *
 * Apple and GitHub must also be enabled in Firebase Console →
 * Authentication → Sign-in method. See docs/APPLE_GITHUB_SIGNIN.md.
 * No provider secrets belong in this repo: Firebase holds them.
 */
export function createSocialAuthProvider(provider: SocialProviderId): AuthProvider {
  switch (provider) {
    case "apple": {
      const apple = new OAuthProvider("apple.com");
      apple.addScope("email");
      apple.addScope("name");
      return apple;
    }
    case "github": {
      const github = new GithubAuthProvider();
      github.addScope("user:email");
      return github;
    }
    case "google":
    default:
      return new GoogleAuthProvider();
  }
}
