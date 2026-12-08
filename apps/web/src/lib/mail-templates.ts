import type { SiteRole } from "shared";
import { formatDuration } from "@/i18n/duration";
import type { AppLocale } from "@/i18n/locales";
import { translatorFor } from "@/i18n/translator";

// Plain-text email bodies sent by the app, in the recipient's language
// (i18n/locale.ts: userLocale() for an account, siteDefaultLocale() for an
// address without one). Links must be built from getPublicUrl(), never from
// request headers. Callers pass values only; the text is in i18n/messages.

type Mail = { subject: string; text: string };

// Who an email is for: their language, and the site's name as the texts
// call it ({site}: the name set in Admin → Overview, "knowlective" until
// then). Made by mailTo() (lib/mail-to.ts).
export type MailTo = { locale: AppLocale; site: string };

// The recipient's translator, with {site} filled in for every text (keys
// as plain strings: the translator's own key type is too large to wrap).
function mailT(to: MailTo): (key: string, values?: Record<string, string | number>) => string {
  const t = translatorFor(to.locale) as unknown as (key: string, values?: Record<string, string | number>) => string;
  return (key, values) => t(key, { site: to.site, ...values });
}

function duration(locale: AppLocale, minutes: number): string {
  const t = translatorFor(locale);
  return formatDuration((unit, values) => t(`duration.${unit}`, values), minutes);
}

export function invitationMail(
  to: MailTo,
  input: {
    link: string;
    // null: invited by an admin signed in with the master password.
    inviterName: string | null;
    siteRole: SiteRole;
    groupNames: string[];
    ttlDays: number;
  },
): Mail {
  const t = mailT(to);
  return {
    subject: t("mail.invitation.subject"),
    text: [
      t("mail.invitation.invitedBy", {
        inviter: input.inviterName ?? t("mail.invitation.administrator"),
        role: t(`mail.invitation.role.${input.siteRole}`),
      }),
      ...(input.groupNames.length > 0
        ? [t("mail.invitation.groups", { groups: input.groupNames.join(t("common.listSeparator")) })]
        : []),
      "",
      t("mail.invitation.open"),
      input.link,
      "",
      t("mail.invitation.expires", { duration: duration(to.locale, input.ttlDays * 24 * 60) }),
      t("mail.invitation.ignore"),
    ].join("\n"),
  };
}

// /signup: confirms the address and opens the registration page.
export function signupMail(to: MailTo, input: { link: string; ttlHours: number }): Mail {
  const t = mailT(to);
  return {
    subject: t("mail.signup.subject"),
    text: [
      t("mail.signup.received"),
      "",
      t("mail.signup.open"),
      input.link,
      "",
      t("mail.signup.expires", { duration: duration(to.locale, input.ttlHours * 60) }),
      t("mail.signup.ignore"),
    ].join("\n"),
  };
}

// /signup for an address that already has an account. Sent instead of a
// registration link, so the form itself never reveals who is registered.
export function alreadyRegisteredMail(to: MailTo, input: { loginLink: string }): Mail {
  const t = mailT(to);
  return {
    subject: t("mail.alreadyRegistered.subject"),
    text: [
      t("mail.alreadyRegistered.exists"),
      "",
      t("mail.alreadyRegistered.login"),
      input.loginLink,
      "",
      t("mail.alreadyRegistered.forgot", { forgotLink: t("login.forgotPasswordLink") }),
      t("mail.alreadyRegistered.ignore"),
    ].join("\n"),
  };
}

// /forgot-password, or a link a site admin chose to mail from /admin/users.
export function passwordResetMail(
  to: MailTo,
  input: { link: string; ttlMinutes: number; byAdmin: boolean },
): Mail {
  const t = mailT(to);
  return {
    subject: t("mail.passwordReset.subject"),
    text: [
      input.byAdmin ? t("mail.passwordReset.issuedByAdmin") : t("mail.passwordReset.requested"),
      "",
      t("mail.passwordReset.open"),
      input.link,
      "",
      t("mail.passwordReset.expires", { duration: duration(to.locale, input.ttlMinutes) }),
      t("mail.passwordReset.ignore"),
    ].join("\n"),
  };
}

// A one-time code confirming it's the user (issuing an API key), in their language.
export function emailCodeMail(to: MailTo, input: { code: string; ttlMinutes: number }): Mail {
  const t = mailT(to);
  return {
    subject: t("mail.emailCode.subject", { code: input.code }),
    text: [
      t("mail.emailCode.intro"),
      "",
      input.code,
      "",
      t("mail.emailCode.expires", { duration: duration(to.locale, input.ttlMinutes) }),
      t("mail.emailCode.ignore"),
    ].join("\n"),
  };
}

// The link confirming a new email address, sent to that address.
export function emailChangeConfirmMail(to: MailTo, input: { link: string; ttlMinutes: number }): Mail {
  const t = mailT(to);
  return {
    subject: t("mail.emailChange.subject"),
    text: [
      t("mail.emailChange.intro"),
      "",
      t("mail.emailChange.open"),
      input.link,
      "",
      t("mail.emailChange.expires", { duration: duration(to.locale, input.ttlMinutes) }),
      t("mail.emailChange.ignore"),
    ].join("\n"),
  };
}

// A change of address asked for from the admin console: the code the user
// enters on their account screen, sent to the new address.
export function adminEmailChangeCodeMail(to: MailTo, input: { code: string; ttlHours: number; accountUrl: string }): Mail {
  const t = mailT(to);
  return {
    subject: t("mail.adminEmailChange.subject", { code: input.code }),
    text: [
      t("mail.adminEmailChange.intro"),
      "",
      input.code,
      "",
      t("mail.adminEmailChange.where"),
      input.accountUrl,
      "",
      t("mail.adminEmailChange.expires", { duration: duration(to.locale, input.ttlHours * 60) }),
      t("mail.adminEmailChange.ignore"),
    ].join("\n"),
  };
}

// To a new address that already belongs to an account here: it can't be used.
export function emailChangeInUseMail(to: MailTo): Mail {
  const t = mailT(to);
  return { subject: t("mail.emailChange.subject"), text: [t("mail.emailChange.inUse"), "", t("mail.emailChange.ignore")].join("\n") };
}

// To the old address, once the change is made.
export function emailChangedNoticeMail(to: MailTo, input: { newEmail: string }): Mail {
  const t = mailT(to);
  return {
    subject: t("mail.emailChanged.subject"),
    text: [t("mail.emailChanged.body", { email: input.newEmail }), "", t("mail.emailChanged.notYou")].join("\n"),
  };
}

// The admin console's test email (overview → mail settings), in the
// sending admin's language.
export function testMail(to: MailTo): Mail {
  const t = mailT(to);
  return { subject: t("mail.test.subject"), text: [t("mail.test.body"), t("mail.test.works")].join("\n") };
}
