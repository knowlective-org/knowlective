// A notice carried in the address (?notice=<code>) to the screen a redirect
// lands on, shown once in a dialog (components/page-notice.tsx). Only the
// codes here are shown, as text of their own: nothing from the address is.
// No dependencies (both the server and the browser read it).

export const NOTICE_PARAM = "notice";
export const PAGE_UNAVAILABLE = "page-unavailable";
export const NOTICES = [PAGE_UNAVAILABLE] as const;
export type Notice = (typeof NOTICES)[number];

export const isNotice = (value: unknown): value is Notice => (NOTICES as readonly unknown[]).includes(value);

export const noticeSearch = (notice: Notice) => `?${NOTICE_PARAM}=${notice}`;
