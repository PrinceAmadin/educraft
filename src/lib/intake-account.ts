/**
 * The order form's login step, in words and limits. Pure: the form and the
 * server read the same figures. Clients read every sentence.
 */

export const INTAKE_PASSWORD_MIN = 8;
/** bcrypt ignores anything longer. */
export const INTAKE_PASSWORD_MAX = 72;

/** What the email typed on the form already is to us. */
export type IntakeAccountKind = "new" | "login" | "returning";

export const INTAKE_ACCOUNT_TEXT = {
  heading: "Your EduCraft account",
  checking: "Checking your email…",
  newIntro:
    "Create a password for your dashboard. You'll sign in with your email and this password to follow your project and download your work.",
  password: "Create a password",
  passwordHint: `At least ${INTAKE_PASSWORD_MIN} characters.`,
  confirm: "Type the password again",
  mismatch: "The two passwords don't match.",
  tooShort: `Use at least ${INTAKE_PASSWORD_MIN} characters.`,
  loginIntro:
    "This email already has an EduCraft account, so this order will be added to it. Sign in with your email and your usual password.",
  forgot: "Forgot your password?",
  returningIntro:
    "Welcome back. You've ordered with this email before. To keep your projects private, we'll email a 6-digit code to this address; enter it here and choose a password.",
  sendCode: "Email me a code",
  resend: "Send a new code",
  codeSentTo: (masked: string) => `We sent a code to ${masked}. It works for 10 minutes.`,
  code: "6-digit code",
  setPassword: "Save my password",
  passwordSet: "Your password is saved. Your projects, old and new, are on one dashboard.",
  needsAccount: "Finish setting up your password above to continue.",
  emailFirst: "Enter your email above first.",
} as const;
