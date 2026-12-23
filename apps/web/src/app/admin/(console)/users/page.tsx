import Link from "next/link";
import { Avatar } from "@/components/avatar";
import { avatarLook } from "@/lib/avatar-check";
import { getFormatter, getTranslations } from "next-intl/server";
import type { SiteRole } from "shared";
import { prisma } from "@/lib/db";
import { withEmails } from "@/lib/emails";
import { requireAdminView } from "@/lib/admin/auth";
import { auditorsSeePersonalRoots } from "@/lib/personal-root-audit";
import { AdminReadOnly } from "../admin-read-only";
import { INVITATION_TTL_DAYS, listPendingInvitations } from "@/lib/auth/invitations";
import { isMailConfigured } from "@/lib/mail";
import { getSignupSettings } from "@/lib/auth/signup";
import { getOidcSettings, oidcCallbackUrl } from "@/lib/auth/oidc";
import { SITE_ROLES, invitableRoles } from "@/lib/roles";
import { manageableGroupIds } from "@/lib/group-access";
import styles from "@/styles/ui.module.css";
import { revokeInvitation } from "../actions";
import { InvitationForm } from "../invitation-form";
import { RowMenu, type RowMenuItem } from "../row-menu";
import { FilteredTable } from "../filtered-table";
import { SignupSettingsForm } from "../signup-settings-form";
import { OidcSettingsForm } from "../oidc-settings-form";
import { ApiSettingsForm } from "../api-settings-form";
import { PasskeySettingsForm } from "../passkey-settings-form";
import { changeSiteRole, disableUser, enableUser, openEmailChange, openPasswordReset, resetPasskeys, revokeApiKeys } from "./actions";

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  siteRole: SiteRole;
  disabledAt: Date | null;
  _count: { passkeys: number; apiKeys: number };
};

// The menu's text, in the viewer's language.
type UserMenuText = {
  role: (role: SiteRole) => string;
  makeRole: (role: SiteRole) => string;
  roleConfirm: (who: string, role: SiteRole) => string;
  issueReset: string;
  changeEmail: string;
  enable: string;
  disable: string;
  disableConfirm: (who: string) => string;
  resetPasskeys: string;
  resetPasskeysConfirm: (who: string, count: number) => string;
  revokeApiKeys: string;
  revokeApiKeysConfirm: (who: string, count: number) => string;
};

// Site admins only: change role, password reset link, change the email
// address (confirmed by the user with a code), remove passkeys,
// revoke API keys, disable / enable.
function userMenu(u: UserRow, text: UserMenuText): RowMenuItem[] {
  const who = u.name ?? u.email;
  const roleItems: RowMenuItem[] = SITE_ROLES.filter((r) => r !== u.siteRole).map((r) => ({
    label: text.makeRole(r),
    action: changeSiteRole,
    fields: { userId: u.id, siteRole: r },
    confirm: text.roleConfirm(who, r),
  }));
  return [
    ...roleItems,
    ...(u.disabledAt
      ? []
      : [
          { label: text.issueReset, action: openPasswordReset, fields: { userId: u.id } },
          { label: text.changeEmail, action: openEmailChange, fields: { userId: u.id } },
        ]),
    ...(u._count.passkeys > 0
      ? [
          {
            label: text.resetPasskeys,
            action: resetPasskeys,
            fields: { userId: u.id },
            danger: true,
            confirm: text.resetPasskeysConfirm(who, u._count.passkeys),
          },
        ]
      : []),
    ...(u._count.apiKeys > 0
      ? [
          {
            label: text.revokeApiKeys,
            action: revokeApiKeys,
            fields: { userId: u.id },
            danger: true,
            confirm: text.revokeApiKeysConfirm(who, u._count.apiKeys),
          },
        ]
      : []),
    u.disabledAt
      ? { label: text.enable, action: enableUser, fields: { userId: u.id } }
      : {
          label: text.disable,
          action: disableUser,
          fields: { userId: u.id },
          danger: true,
          confirm: text.disableConfirm(who),
        },
  ];
}

export default async function AdminUsersPage({ searchParams }: PageProps<"/admin/users">) {
  const { session, role, actor, readOnly, auditor } = await requireAdminView();
  // An auditor may open each person's personal root, while that's allowed.
  const personalRoots =
    auditor && (await auditorsSeePersonalRoots())
      ? new Map(
          (await prisma.knowledgeRoot.findMany({ where: { ownerId: { not: null } }, select: { ownerId: true, rootPageId: true } })).map(
            (r) => [r.ownerId!, r.rootPageId],
          ),
        )
      : null;
  const allowedGroups = await manageableGroupIds(actor);
  const isSiteAdmin = role === "SITE_ADMIN";
  const [groups, invitations, users, mailConfigured, signup, oidc, callbackUrl, t, format, passkeys, api] = await Promise.all([
    // Content managers can only hand out groups within trees they manage.
    prisma.group.findMany({
      // Built-in groups (all users) need no invitation: everyone is in them.
      where: { builtIn: null, ...(allowedGroups === "all" ? {} : { id: { in: [...allowedGroups] } }) },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, description: true },
    }),
    listPendingInvitations(),
    // The user list (roles, disabling) is for site admins only.
    isSiteAdmin
      ? prisma.user
          .findMany({
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              emailEnc: true,
              name: true,
              siteRole: true,
              createdAt: true,
              disabledAt: true,
              avatarUpdatedAt: true,
              avatarColor: true,
              avatarSeed: true,
              groups: { select: { group: { select: { name: true } } } },
              _count: { select: { passkeys: true, apiKeys: true } },
            },
          })
          .then(withEmails)
      : Promise.resolve([]),
    isMailConfigured(),
    getSignupSettings(),
    getOidcSettings(),
    oidcCallbackUrl(),
    getTranslations(),
    getFormatter(),
    // The setting, and how many enabled accounts have no passkey yet (they'd
    // be asked to register one), for site admins.
    isSiteAdmin
      ? Promise.all([
          prisma.instanceConfig.findUniqueOrThrow({ where: { id: 1 }, select: { passkeyRequired: true } }),
          prisma.user.count({ where: { disabledAt: null, passkeys: { none: {} } } }),
        ]).then(([config, withoutPasskey]) => ({ required: config.passkeyRequired, withoutPasskey }))
      : Promise.resolve(null),
    isSiteAdmin
      ? Promise.all([
          prisma.instanceConfig.findUniqueOrThrow({ where: { id: 1 }, select: { apiEnabled: true, mcpEnabled: true, apiKeyRoles: true, pageImportAllowPrivate: true } }),
          prisma.apiKey.count(),
        ]).then(([config, keyCount]) => ({
          enabled: config.apiEnabled,
          mcp: config.mcpEnabled,
          importPrivate: config.pageImportAllowPrivate,
          roles: config.apiKeyRoles,
          keyCount,
        }))
      : Promise.resolve(null),
  ]);
  const error = (await searchParams).error;
  const roleLabel = (r: SiteRole) => t(`roles.${r}`);
  const formatDate = (d: Date) => format.dateTime(d, { dateStyle: "short", timeStyle: "medium" });
  const separator = t("common.listSeparator");
  const menuText: UserMenuText = {
    role: roleLabel,
    makeRole: (r) => t("admin.users.makeRole", { role: roleLabel(r) }),
    roleConfirm: (who, r) => t("admin.users.roleConfirm", { who, role: roleLabel(r) }),
    issueReset: t("admin.users.issueReset"),
    changeEmail: t("admin.users.changeEmail"),
    enable: t("admin.users.enable"),
    disable: t("admin.users.disable"),
    disableConfirm: (who) => t("admin.users.disableConfirm", { who }),
    resetPasskeys: t("admin.users.resetPasskeys"),
    resetPasskeysConfirm: (who, count) => t("admin.users.resetPasskeysConfirm", { who, count }),
    revokeApiKeys: t("admin.users.revokeApiKeys"),
    revokeApiKeysConfirm: (who, count) => t("admin.users.revokeApiKeysConfirm", { who, count }),
  };
  const signupRoleLabels = { USER: roleLabel("USER"), CONTENT_MANAGER: roleLabel("CONTENT_MANAGER") };

  return (
    <AdminReadOnly
      readOnly={readOnly}
      // The list stays usable for an auditor (filter, pages): outside the disabled part.
      after={
        isSiteAdmin && (
          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>{t("admin.users.users")}</h2>
            {error === "last-site-admin" && (
              <p data-ui="AdminUsersPage.lastSiteAdminError" className={styles.error} style={{ marginBottom: 12 }}>
                {t("admin.users.lastSiteAdmin")}
              </p>
            )}
            <FilteredTable
              label={t("admin.users.users")}
              readOnly={readOnly}
              head={
                <tr>
                  <th>{t("admin.users.name")}</th>
                  <th>{t("admin.users.email")}</th>
                  <th>{t("admin.users.role")}</th>
                  <th>{t("admin.users.groups")}</th>
                  <th>{t("admin.users.registered")}</th>
                  <th />
                </tr>
              }
              rows={users.map((u) => ({
                id: u.id,
                text: `${u.name ?? ""} ${u.email}`,
                row: (
                    <tr data-ui="AdminUsersPage.userRow" data-id={u.id} key={u.id} className={u.disabledAt ? styles.disabledRow : undefined}>
                      <td>
                        <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
                          <Avatar
                            userId={u.id}
                            name={u.name ?? u.email}
                            // The picture through the admin console (its cookie is sent only there).
                            look={{
                              ...avatarLook(u),
                              url: u.avatarUpdatedAt && `/admin/users/${u.id}/avatar?v=${u.avatarUpdatedAt.getTime()}`,
                            }}
                            size={22}
                          />
                          {u.name ?? "-"}
                        </span>
                        {u.disabledAt && <span className={styles.badge}>{t("admin.common.disabled")}</span>}
                      </td>
                      <td>{u.email || <span className={styles.note}>{t("common.noEmail")}</span>}</td>
                      <td>{roleLabel(u.siteRole)}</td>
                      <td>{u.groups.map((g) => g.group.name).join(separator) || "-"}</td>
                      <td>{formatDate(u.createdAt)}</td>
                      <td>
                        {personalRoots?.get(u.id) && u.id !== session.userId && (
                          <Link
                            href={`/pages/${personalRoots.get(u.id)}`}
                            className={styles.note}
                            style={{ textDecoration: "underline", marginRight: 12 }}
                            data-ui="AdminUsersPage.personalRootLink"
                            data-id={u.id}
                          >
                            {t("admin.users.personalRoot")}
                          </Link>
                        )}
                        {u.id === session.userId && (
                          <span className={styles.note} style={{ marginRight: 12 }}>
                            {t("admin.common.you")}
                          </span>
                        )}
                        <RowMenu
                          label={t("admin.common.actionsFor", { name: u.name ?? u.email })}
                          // On oneself, only adding to groups (as on the group's screen).
                          items={u.id === session.userId ? [] : userMenu(u, menuText)}
                          addToGroups={{ label: t("admin.users.addToGroups.menu"), userId: u.id, who: u.name ?? u.email }}
                        />
                      </td>
                    </tr>
                ),
              }))}
            />
          </section>
        )
      }
    >
      {isSiteAdmin && (
        <section className={styles.section} data-ui="AdminUsersPage.signupSection">
          <h2 className={styles.sectionTitle}>{t("admin.users.signup")}</h2>
          <SignupSettingsForm
            mode={signup.mode}
            allowedDomains={signup.allowedDomains}
            siteRole={signup.siteRole}
            roleLabels={signupRoleLabels}
            mailConfigured={signup.mailConfigured}
          />
        </section>
      )}

      {isSiteAdmin && (
        <section className={styles.section} data-ui="AdminUsersPage.oidcSection">
          <h2 className={styles.sectionTitle}>{t("admin.users.oidc")}</h2>
          <OidcSettingsForm values={oidc} callbackUrl={callbackUrl} roleLabels={signupRoleLabels} />
        </section>
      )}

      {isSiteAdmin && api && (
        <section className={styles.section} data-ui="AdminUsersPage.apiSection">
          <h2 className={styles.sectionTitle}>{t("admin.users.api")}</h2>
          <ApiSettingsForm
            enabled={api.enabled}
            mcp={api.mcp}
            importPrivate={api.importPrivate}
            roles={api.roles}
            roleLabels={{ SITE_ADMIN: roleLabel("SITE_ADMIN"), CONTENT_MANAGER: roleLabel("CONTENT_MANAGER"), USER: roleLabel("USER") }}
            keyCount={api.keyCount}
          />
        </section>
      )}

      {isSiteAdmin && passkeys && (
        <section className={styles.section} data-ui="AdminUsersPage.passkeySection">
          <h2 className={styles.sectionTitle}>{t("admin.users.passkeys")}</h2>
          <PasskeySettingsForm required={passkeys.required} withoutPasskey={passkeys.withoutPasskey} />
        </section>
      )}

      <section className={styles.section}>
        <h2 className={styles.sectionTitle}>{t("admin.users.invite")}</h2>
        <InvitationForm
          groups={groups}
          ttlDays={INVITATION_TTL_DAYS}
          mailConfigured={mailConfigured}
          siteRoles={invitableRoles(role).map((r) => ({ value: r, label: roleLabel(r) }))}
        />
        {invitations.length > 0 && (
          <div className={styles.tableWrap} style={{ marginTop: 24 }}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>{t("admin.users.role")}</th>
                  <th>{t("admin.users.joinGroups")}</th>
                  <th>{t("admin.users.to")}</th>
                  <th>{t("admin.users.expires")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {invitations.map((inv) => (
                  <tr data-ui="AdminUsersPage.invitationRow" data-id={inv.id} key={inv.id}>
                    <td>{roleLabel(inv.siteRole)}</td>
                    <td>{inv.groups.map((g) => g.group.name).join(separator) || "-"}</td>
                    <td>{inv.email ?? t("admin.users.noAddress")}</td>
                    <td>{formatDate(inv.expiresAt)}</td>
                    <td>
                      <form data-ui="AdminUsersPage.revokeInvitationForm" action={revokeInvitation}>
                        <input type="hidden" name="id" value={inv.id} />
                        <button data-ui="AdminUsersPage.revokeInvitationButton" type="submit" className={styles.danger}>
                          {t("admin.users.revoke")}
                        </button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </AdminReadOnly>
  );
}
