import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adminEmailChangeCodeMail,
  alreadyRegisteredMail,
  emailChangeConfirmMail,
  emailChangeInUseMail,
  emailChangedNoticeMail,
  emailCodeMail,
  invitationMail,
  passwordResetMail,
  signupMail,
  testMail,
} from "../src/lib/mail-templates";
import { LOCALES } from "../src/i18n/locales";

// Every email, in every language, names the site as it's called now (and
// renders: a key missing or misspelled would throw or show itself).
const SITE = "社内ナレッジ {x}";

for (const locale of LOCALES) {
  test(`emails name the site by its name (${locale})`, () => {
    const to = { locale, site: SITE };
    const mails = [
      invitationMail(to, { link: "https://e.example/i", inviterName: null, siteRole: "USER", groupNames: ["A"], ttlDays: 7 }),
      signupMail(to, { link: "https://e.example/s", ttlHours: 24 }),
      alreadyRegisteredMail(to, { loginLink: "https://e.example/login" }),
      passwordResetMail(to, { link: "https://e.example/r", ttlMinutes: 60, byAdmin: false }),
      passwordResetMail(to, { link: "https://e.example/r", ttlMinutes: 60, byAdmin: true }),
      emailCodeMail(to, { code: "123456", ttlMinutes: 10 }),
      emailChangeConfirmMail(to, { link: "https://e.example/c", ttlMinutes: 60 }),
      adminEmailChangeCodeMail(to, { code: "654321", ttlHours: 24, accountUrl: "https://e.example/account" }),
      emailChangeInUseMail(to),
      emailChangedNoticeMail(to, { newEmail: "new@e.example" }),
      testMail(to),
    ];
    for (const mail of mails) {
      const all = `${mail.subject}\n${mail.text}`;
      assert.ok(!/knowlective/i.test(all), all);
      assert.ok(!/\bmail\.[a-zA-Z]+\.[a-zA-Z]/.test(all), `a key shown as text: ${all}`);
    }
    // Every subject names the site.
    for (const mail of mails) assert.ok(mail.subject.includes(SITE), mail.subject);
  });
}
