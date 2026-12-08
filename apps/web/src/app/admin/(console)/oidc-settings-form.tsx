"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useRef, useState } from "react";
import styles from "@/styles/ui.module.css";
import {
  type OidcFormState,
  saveOidcSettings,
  startOidcTestLogin,
  testOidcSettings,
} from "./actions";

type Values = {
  enabled: boolean;
  issuer: string;
  clientId: string;
  hasSecret: boolean;
  buttonLabel: string;
  nameClaim: string;
  syncName: boolean;
  groupsClaim: string;
  newUserRole: "USER" | "CONTENT_MANAGER";
  allowedDomains: string[];
  trustEmail: boolean;
  allowNameChange: boolean;
  allowEmailChangeUnconfirmed: boolean;
  allowNoEmail: boolean;
  passwordLogin: "ALLOWED" | "SITE_ADMINS_ONLY";
};

export function OidcSettingsForm({
  values,
  callbackUrl,
  roleLabels,
}: {
  values: Values;
  // Redirect URI to register at the IdP.
  callbackUrl: string;
  // From the server: lib/roles can't be imported into a client component.
  roleLabels: Record<"USER" | "CONTENT_MANAGER", string>;
}) {
  const [state, formAction, saving] = useActionState(
    saveOidcSettings,
    {} as OidcFormState,
  );
  const [test, testAction, testing] = useActionState(
    testOidcSettings,
    {} as OidcFormState,
  );
  const [enabled, setEnabled] = useState(values.enabled);
  // While the name is set again at every log-in, changing it on the account
  // screen isn't possible (profileRules): the box is off-limits then, and
  // its value is still sent as it was (a disabled box isn't sent at all).
  const [syncName, setSyncName] = useState(values.syncName);
  const [allowNameChange, setAllowNameChange] = useState(values.allowNameChange);
  const [loginTest, setLoginTest] = useState<{ starting: boolean; error?: string }>({ starting: false });
  const ta = useTranslations("admin");
  const formRef = useRef<HTMLFormElement>(null);
  // Submitted by hand, not via `action`, so React doesn't reset the fields.
  const submit = (action: (data: FormData) => void) => {
    if (!formRef.current) return;
    const data = new FormData(formRef.current);
    startTransition(() => action(data));
  };
  // The test login runs in a new tab (the IdP's login, then the result), so
  // what's typed here stays. The tab is opened at the click: one opened
  // after the action returns would be taken for a pop-up and blocked.
  const startTestLogin = async () => {
    if (!formRef.current) return;
    const data = new FormData(formRef.current);
    const tab = window.open("about:blank", "_blank");
    setLoginTest({ starting: true });
    const result = await startOidcTestLogin(data).catch(() => ({ url: undefined, error: ta("oidc.testLoginFailed") }));
    if (result.url && tab) {
      tab.location.href = result.url;
      setLoginTest({ starting: false });
    } else {
      tab?.close();
      setLoginTest({ starting: false, error: result.error ?? ta("oidc.testLoginBlocked") });
    }
  };

  return (
    <form
      ref={formRef}
      data-ui="OidcSettingsForm"
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        submit(formAction);
      }}
    >
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input
          type="checkbox"
          name="enabled"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          data-ui="OidcSettingsForm.enabled"
        />
        {ta("oidc.enabled")}
      </label>

      {/* The rest only while enabled (hidden, not removed, so typed values
          survive toggling). Saving while off only turns it off. */}
      <div
        className={styles.form}
        // Not the `hidden` attribute: .form's display: grid would override it.
        style={enabled ? undefined : { display: "none" }}
        data-ui="OidcSettingsForm.details"
      >
        <div>
          <div>{ta("oidc.redirectUri")}</div>
          <code
            className={styles.secret}
            style={{ display: "block", marginTop: 4 }}
            data-ui="OidcSettingsForm.callbackUrl"
          >
            {callbackUrl}
          </code>
        </div>

        <label>
          Issuer URL
          <input
            name="issuer"
            defaultValue={values.issuer}
            placeholder="https://login.microsoftonline.com/<tenant-id>/v2.0"
            className={styles.field}
            spellCheck={false}
            data-ui="OidcSettingsForm.issuer"
          />
          <span className={styles.note}>
            {ta("oidc.issuerNote")}
          </span>
        </label>
        <label>
          {ta("oidc.clientId")}
          <input
            name="clientId"
            defaultValue={values.clientId}
            className={styles.field}
            spellCheck={false}
            data-ui="OidcSettingsForm.clientId"
          />
        </label>
        <label>
          {ta("oidc.clientSecret")}
          <input
            name="clientSecret"
            type="password"
            autoComplete="new-password"
            placeholder={
              values.hasSecret ? ta("common.inputHint") : ""
            }
            className={styles.field}
            data-ui="OidcSettingsForm.clientSecret"
          />
          <span className={styles.note}>
            {ta("oidc.secretNote")}
          </span>
        </label>
        <label>
          {ta("oidc.buttonLabel")}
          <input
            name="buttonLabel"
            defaultValue={values.buttonLabel}
            maxLength={40}
            className={styles.field}
            data-ui="OidcSettingsForm.buttonLabel"
          />
          <span className={styles.note}>
            {ta("oidc.buttonLabelNote")}
            {ta("oidc.buttonLabelExample")}
          </span>
        </label>

        <label>
          {ta("oidc.nameClaim")}
          <input
            name="nameClaim"
            defaultValue={values.nameClaim}
            placeholder="name"
            maxLength={200}
            className={styles.field}
            spellCheck={false}
            data-ui="OidcSettingsForm.nameClaim"
          />
          <span className={styles.note}>
            {/* Raw: the examples are templates with {braces}. */}
            {ta.raw("oidc.nameClaimNote")}
          </span>
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input
            type="checkbox"
            name="syncName"
            checked={syncName}
            onChange={(e) => setSyncName(e.target.checked)}
            data-ui="OidcSettingsForm.syncName"
          />
          <span>
            {ta("oidc.syncName")}
            <span className={styles.note} style={{ display: "block" }}>
              {ta("oidc.syncNameNote")}
            </span>
          </span>
        </label>

        <label>
          {ta("oidc.groupsClaim")}
          <input
            name="groupsClaim"
            defaultValue={values.groupsClaim}
            placeholder="groups"
            maxLength={100}
            className={styles.field}
            spellCheck={false}
            data-ui="OidcSettingsForm.groupsClaim"
          />
          <span className={styles.note}>
            {ta("oidc.groupsClaimNote")}
          </span>
        </label>

        <label>
          {ta("oidc.newUserRole")}
          <select
            name="newUserRole"
            defaultValue={values.newUserRole}
            className={styles.field}
            data-ui="OidcSettingsForm.newUserRole"
          >
            <option value="USER">
              {roleLabels.USER}
              {ta("common.defaultSuffix")}
            </option>
            <option value="CONTENT_MANAGER">
              {roleLabels.CONTENT_MANAGER}
            </option>
          </select>
          <span className={styles.note}>
            {ta("oidc.newUserNote")}
          </span>
        </label>
        <label>
          {ta("oidc.domains")}
          <textarea
            name="allowedDomains"
            rows={2}
            defaultValue={values.allowedDomains.join("\n")}
            placeholder="example.co.jp"
            className={styles.field}
            spellCheck={false}
            data-ui="OidcSettingsForm.allowedDomains"
          />
          <span className={styles.note}>
            {ta("oidc.domainsNote")}
          </span>
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input
            type="checkbox"
            name="trustEmail"
            defaultChecked={values.trustEmail}
            data-ui="OidcSettingsForm.trustEmail"
          />
          <span>
            {ta("oidc.trustEmail")}
            <span className={styles.note} style={{ display: "block" }}>
              {ta("oidc.trustEmailNote")}
            </span>
          </span>
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input
            type="checkbox"
            name="allowNoEmail"
            defaultChecked={values.allowNoEmail}
            data-ui="OidcSettingsForm.allowNoEmail"
          />
          <span>
            {ta("oidc.allowNoEmail")}
            <span className={styles.note} style={{ display: "block" }}>
              {ta("oidc.allowNoEmailNote")}
            </span>
          </span>
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start", opacity: syncName ? 0.6 : undefined }}>
          <input
            type="checkbox"
            name="allowNameChange"
            checked={allowNameChange}
            onChange={(e) => setAllowNameChange(e.target.checked)}
            disabled={syncName}
            data-ui="OidcSettingsForm.allowNameChange"
          />
          {syncName && allowNameChange && <input type="hidden" name="allowNameChange" value="on" />}
          <span>
            {ta("oidc.allowNameChange")}
            <span className={styles.note} style={{ display: "block" }}>
              {ta("oidc.allowNameChangeNote")}
            </span>
            {syncName && (
              <span className={styles.note} style={{ display: "block" }} data-ui="OidcSettingsForm.allowNameChangeBlocked">
                {ta("oidc.allowNameChangeBlocked")}
              </span>
            )}
          </span>
        </label>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input
            type="checkbox"
            name="allowEmailChangeUnconfirmed"
            defaultChecked={values.allowEmailChangeUnconfirmed}
            data-ui="OidcSettingsForm.allowEmailChangeUnconfirmed"
          />
          <span>
            {ta("oidc.allowEmailChangeUnconfirmed")}
            <span className={styles.note} style={{ display: "block" }}>
              {ta("oidc.allowEmailChangeUnconfirmedNote")}
            </span>
          </span>
        </label>

        <fieldset style={{ border: 0, display: "grid", gap: 6 }}>
          <legend style={{ marginBottom: 6 }}>{ta("oidc.passwordLogin")}</legend>
          <label style={{ display: "flex", gap: 8 }}>
            <input
              type="radio"
              name="passwordLogin"
              value="ALLOWED"
              defaultChecked={values.passwordLogin === "ALLOWED"}
            />
            {ta("oidc.passwordAllowed")}
          </label>
          <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
            <input
              type="radio"
              name="passwordLogin"
              value="SITE_ADMINS_ONLY"
              defaultChecked={values.passwordLogin === "SITE_ADMINS_ONLY"}
              data-ui="OidcSettingsForm.ssoOnly"
            />
            <span>
              {ta("oidc.passwordSiteAdminsOnly")}
              <span className={styles.note} style={{ display: "block" }}>
                {ta("oidc.passwordSiteAdminsOnlyNote")}
              </span>
            </span>
          </label>
        </fieldset>

        <fieldset style={{ border: 0, display: "grid", gap: 6 }} data-ui="OidcSettingsForm.testLogin">
          <legend style={{ marginBottom: 6 }}>{ta("oidc.testLogin")}</legend>
          <span className={styles.note}>{ta("oidc.testLoginNote")}</span>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input
              // Not a setting: only sent to the test.
              name="testUser"
              aria-label={ta("oidc.testUser")}
              placeholder={ta("oidc.testUser")}
              maxLength={200}
              className={styles.field}
              style={{ flex: "1 1 240px" }}
              spellCheck={false}
              autoComplete="off"
              data-ui="OidcSettingsForm.testUserInput"
            />
            <button
              type="button"
              className={styles.buttonSecondary}
              disabled={loginTest.starting}
              onClick={() => void startTestLogin()}
              data-ui="OidcSettingsForm.testLoginButton"
            >
              {loginTest.starting ? ta("common.checking") : ta("oidc.testLoginButton")}
            </button>
          </div>
          {loginTest.error && (
            <p className={styles.error} data-ui="OidcSettingsForm.testLoginError">
              {loginTest.error}
            </p>
          )}
        </fieldset>
      </div>

      {test.message && enabled && (
        <p
          className={test.error ? styles.error : styles.success}
          data-ui="OidcSettingsForm.testResult"
        >
          {test.message}
        </p>
      )}
      <p
        data-ui="OidcSettingsForm.status"
        aria-live="polite"
        className={state.error ? styles.error : styles.success}
      >
        {state.error ?? (state.saved ? ta("common.saved") : "")}
      </p>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.buttonSecondary}
          style={enabled ? undefined : { display: "none" }}
          disabled={testing}
          onClick={() => submit(testAction)}
          data-ui="OidcSettingsForm.testButton"
        >
          {testing ? ta("common.checking") : ta("oidc.test")}
        </button>
        <button
          type="submit"
          className={styles.button}
          disabled={saving}
          data-ui="OidcSettingsForm.submitButton"
        >
          {saving ? ta("common.saving") : ta("common.save")}
        </button>
      </div>
    </form>
  );
}
