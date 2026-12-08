import type { AppLocale } from "@/i18n/locales";
import { getBrand } from "@/lib/brand";
import type { MailTo } from "@/lib/mail-templates";

// An email's recipient for lib/mail-templates.ts: their language and the
// site's name now (a renamed site's emails say its new name).
export async function mailTo(locale: AppLocale): Promise<MailTo> {
  return { locale, site: (await getBrand()).name };
}
