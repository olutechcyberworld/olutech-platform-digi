/** English messages. Yoruba, Hausa and Nigerian Pidgin are added in phase 6, each reviewed by a second fluent person. */
export const en = {
  brand: "Olutech Cyberworld DigitalHub",
  nav: { signIn: "Sign in", account: "Your account", signOut: "Sign out" },
  signIn: {
    title: "Sign in",
    intro: "Sign in to start a request. You can browse the site without signing in.",
    google: "Continue with Google",
    emailLabel: "Email address",
    emailButton: "Send me a sign-in link",
    emailSent: "Check your email for a sign-in link.",
    orEmail: "Or use your email",
    errorCallback: "Sign-in did not complete. Please try again.",
    errorGeneric: "Something went wrong. Please try again.",
  },
  account: {
    title: "Your account",
    emptyTitle: "No requests yet",
    emptyBody: "When services open, your requests and their progress will appear here.",
    profileMissing: "Your profile is still being set up. Refresh this page in a moment.",
  },
} as const;

export type Messages = typeof en;
