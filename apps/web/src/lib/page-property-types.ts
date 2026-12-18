// Shapes shared by the child-page Server Actions and the editor blocks
// (browser) — keep dependency-free.

// MASKED: text sealed with a passphrase in the browser (lib/secret-text.ts);
// the server only ever has the sealed string. AUTO_NUMBER: 1, 2, 3… given
// by the server to each child page once (lib/auto-number.ts), not typed in.
// DATETIME: a day and a time of day (lib/date-values.ts).
export type PropertyType = "TEXT" | "LONG_TEXT" | "DATE" | "DATETIME" | "USER" | "SELECT" | "MASKED" | "AUTO_NUMBER";

export type SelectOption = { id: string; name: string; color: string };

export type PropertyColumn = {
  id: string;
  type: PropertyType;
  name: string;
  options: SelectOption[];
};

// Every type, in the order offered (named by editor.childTable.types).
export const PROPERTY_TYPES: PropertyType[] = ["TEXT", "LONG_TEXT", "DATE", "DATETIME", "USER", "SELECT", "MASKED", "AUTO_NUMBER"];

// An AUTO_NUMBER value as stored: a whole number from 1.
export const AUTO_NUMBER_VALUE = /^[1-9]\d{0,14}$/;

// The most text a MASKED value holds (before it's sealed; as a TEXT value).
export const MAX_MASKED_TEXT_LENGTH = 2000;

export const OPTION_COLORS = ["#e3e2e0", "#fadec9", "#fdecc8", "#dbeddb", "#d3e5ef", "#e8deee", "#f5e0e9", "#ffe2dd"];

// Columns every child-page table offers besides the custom ones (named by
// editor.childTable.builtin).
export const BUILTIN_COLUMNS = ["createdAt", "createdBy", "updatedAt", "updatedBy"] as const;
export type BuiltinColumn = (typeof BUILTIN_COLUMNS)[number];

export type UserRef = { id: string; name: string };

export type ChildPageItem = {
  id: string;
  parentId: string;
  title: string;
  icon: string | null;
  // ISO time of the last stored edit (body, title or a property value).
  updatedAt: string;
  // ISO time the page was made.
  createdAt: string;
};

export type ChildTableRow = {
  id: string;
  title: string;
  icon: string | null;
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
  createdById: string;
  updatedById: string | null;
  values: Record<string, string>;
};

// One child page's row, for the properties under its title.
export type PageProperties = Pick<ChildTableData, "columns" | "assignees" | "userNames"> & { row: ChildTableRow };

export type ChildTableData = {
  // The page whose child pages these are (shown by linked views).
  page: { title: string; icon: string | null };
  // The page is a presentation (its rows are slides).
  presentation?: boolean;
  canEditColumns: boolean;
  columns: PropertyColumn[];
  rows: ChildTableRow[];
  // Selectable for USER cells: enabled users who can open this page.
  assignees: UserRef[];
  // Display names for every user id appearing in the table.
  userNames: Record<string, string>;
};
