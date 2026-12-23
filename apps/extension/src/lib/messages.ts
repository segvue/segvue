/** chrome.i18n-style message lookup that works for a language the user picks. */
export interface MessageEntry {
  message: string;
  placeholders?: Record<string, { content: string }>;
}

export type MessageBundle = Record<string, MessageEntry>;

/**
 * Fills a message the way chrome.i18n.getMessage does: named placeholders
 * ($NAME$) point at $1..$9, which take the substitutions in order.
 */
export function formatMessage(entry: MessageEntry, substitutions?: string | string[]): string {
  const subs = substitutions === undefined ? [] : Array.isArray(substitutions) ? substitutions : [substitutions];
  const fill = (text: string) => text.replace(/\$(\d)/g, (_m, n: string) => subs[Number(n) - 1] ?? '');
  return entry.message
    .replace(/\$([A-Za-z0-9_@]+)\$/g, (whole, name: string) => {
      const content = entry.placeholders?.[name.toLowerCase()]?.content;
      return content === undefined ? whole : fill(content);
    })
    .replace(/\$\$/g, '$');
}
