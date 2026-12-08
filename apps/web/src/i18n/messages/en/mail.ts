// Emails (lib/mail-templates.ts). {site}: the site's name (Admin → Overview).

export default {
  mail: {
    invitation: {
      subject: "Your invitation to {site}",
      invitedBy: "{inviter} has invited you to {site} as {role}.",
      administrator: "A {site} administrator",
      role: {
        SITE_ADMIN: "a site admin",
        CONTENT_MANAGER: "a content manager",
        USER: "a user",
      },
      groups: "Once registered, you'll join these groups: {groups}",
      open: "Open this link to create your account:",
      expires: "The link works once and expires in {duration}.",
      ignore: "If you weren't expecting this, you can ignore this email.",
    },
    signup: {
      subject: "Create your {site} account",
      received: "We received a request to create a {site} account for this address.",
      open: "Open this link to choose your display name and password:",
      expires: "The link works once and expires in {duration}.",
      ignore: "If you didn't ask for this, you can ignore this email (no account will be created).",
    },
    alreadyRegistered: {
      subject: "About your {site} registration",
      exists: "Someone asked to create a {site} account for this address, but it already has one.",
      login: "Log in here:",
      forgot: "If you don't know your password, reset it from \"{forgotLink}\" on the login screen.",
      ignore: "If you didn't ask for this, you can ignore this email.",
    },
    passwordReset: {
      subject: "Reset your {site} password",
      requested: "We received a request to reset your {site} password.",
      issuedByAdmin: "An administrator has issued a link for resetting your {site} password.",
      open: "Open this link to set a new password:",
      expires: "The link works once and expires in {duration}. Resetting your password logs you out on every device.",
      ignore: "If you didn't ask for this, you can ignore this email (your password stays the same).",
    },
    emailChange: {
      subject: "Confirm your new {site} email address",
      intro: "Someone asked to use this address for their {site} account.",
      open: "If it was you, open this link to confirm the change:",
      expires: "The link works once and expires in {duration}.",
      inUse: "This address is already used by another {site} account, so it can't be used for this one. Nothing was changed.",
      ignore: "If you didn't ask for this, you can ignore this email.",
    },
    adminEmailChange: {
      subject: "Your {site} confirmation code: {code}",
      intro: "An administrator asked to change your {site} account's email address to this address. To confirm, enter this code:",
      where: "Sign in to {site} (with your current address) and enter it under \"Account\":",
      expires: "The code works once and expires in {duration}. Until you enter it, your address stays as it is.",
      ignore: "If you don't know about this, you can ignore this email: nothing changes.",
    },
    emailChanged: {
      subject: "Your {site} email address was changed",
      body: "Your {site} account's email address was changed to {email}. Emails go there from now on.",
      notYou: "If you didn't do this, contact an administrator right away.",
    },
    emailCode: {
      subject: "Your {site} confirmation code: {code}",
      intro: "Enter this code in {site} to confirm it's you and issue an API key:",
      expires: "The code works once and expires in {duration}.",
      ignore: "If you didn't ask for this, someone may be signed in to your account: change your password, and tell an administrator.",
    },
    test: {
      subject: "{site} test email",
      body: "This is a test email sent from the {site} admin console.",
      works: "If you received it, the mail settings work.",
    },
  },
} as const;
