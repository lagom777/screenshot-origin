/** Only letters, in words. Anything else could be a record number, a key, an email address or a search. */
const WORDS = /^[\p{L}\p{M}]+(?:[-_.][\p{L}\p{M}]+)*$/u;
const API_VERSION = /^v\d$/;

/** Random keys can have letters only, but they are long or change case all the time. */
const looksRandom = (part: string): boolean => /[^-_.]{25}/.test(part) || (part.match(/\p{Ll}\p{Lu}/gu) ?? []).length > 3;

const isName = (part: string): boolean => API_VERSION.test(part) || (WORDS.test(part) && !looksRandom(part));

/** How routers write "any value": `:id`, `[id]`, `(group)`, `$id`, `{id}` and `*`. */
const isPlaceholder = (part: string): boolean => /^[:[($\{*]/.test(part);

const split = (path: string): string[] => path.split("/").filter(Boolean);

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** The part of an address that names the page. Some apps keep it after a `#`. */
export function pathOf({ pathname, hash }: { pathname: string; hash: string }): string {
  const [, inHash] = /^#!?(\/[^?#]*)/.exec(hash) ?? [];
  return inHash ? `${pathname.replace(/\/$/, "")}/#${inHash}` : pathname;
}

const matches = (pattern: string[], parts: string[]): boolean =>
  pattern.every((part, i) => part === "*" || (parts[i] !== undefined && (isPlaceholder(part) || part === parts[i]))) && (pattern.at(-1) === "*" || pattern.length === parts.length);

/** Join a pattern that the app gave. Fixed parts from `pages` stay as written: the developer put them in the build. */
const joinPattern = (pattern: string, keepFixedParts: boolean): string =>
  join(split(pattern.replace(/[?#](?!\/).*$/, "")).map((part) => (keepFixedParts || part === "#" || isPlaceholder(part) || isName(part) ? part : ":id")));

/** A pattern from `setPage` is checked too, in case it is a real address. */
export const cleanPattern = (pattern: string): string => joinPattern(pattern, false);

/** `/orders/991` as `/orders/:id`. The first pattern that fits is used, and without one it is worked out. */
export function patternOf(path: string, patterns: string[]): string {
  const parts = split(path).map(decode);
  const known = patterns.find((pattern) => matches(split(pattern), parts));
  return known ? joinPattern(known, true) : join(parts.map((part) => (part === "#" || isName(part) ? part : ":id")));
}

const join = (parts: string[]): string => `/${parts.join("/")}`.replace(/[|\p{C}\p{Z}]/gu, "_");
