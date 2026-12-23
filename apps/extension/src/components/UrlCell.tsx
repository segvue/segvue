/** Splits a URL into "host/…/" and its file name, so the file name stays visible when space runs out. */
export function urlParts(url: string): { head: string; tail: string } {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const tail = parts.pop() ?? '';
    return { head: `${u.hostname}/${parts.length ? '…/' : ''}`, tail };
  } catch {
    return { head: '', tail: url };
  }
}

/** URL table cell: the host shortens first, then the file name; the full URL is in the tooltip. */
export function UrlCell({ url }: { url: string }) {
  const { head, tail } = urlParts(url);
  return (
    <td class="url" title={url}>
      <span class="url-cell">
        <span class="url-head">{head}</span>
        <span class="url-tail">{tail}</span>
      </span>
    </td>
  );
}
