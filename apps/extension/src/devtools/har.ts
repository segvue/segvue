import { classifyRequest, type NetRequest } from '@segvue/core';
import type { Browser } from 'wxt/browser';

export type HarEntry = Browser.devtools.network.Request;

function getContent(entry: HarEntry): Promise<string | undefined> {
  return new Promise((resolve) => {
    entry.getContent((content: string, encoding: string) => {
      if (!content) return resolve(undefined);
      if (encoding === 'base64') {
        try {
          const bytes = Uint8Array.from(atob(content), (c) => c.charCodeAt(0));
          return resolve(new TextDecoder().decode(bytes));
        } catch {
          return resolve(undefined);
        }
      }
      resolve(content);
    });
  });
}

/** Keeps only stream requests; reads the body of manifests (segments are skipped). */
export async function toNetRequest(entry: HarEntry): Promise<NetRequest | null> {
  const url = entry.request.url;
  const mimeType = entry.response.content?.mimeType ?? '';
  const kind = classifyRequest(url, mimeType);
  if (!kind) return null;
  const size = entry.response.content?.size ?? -1;
  return {
    url,
    status: entry.response.status,
    mimeType,
    startedAt: Date.parse(entry.startedDateTime),
    time: entry.time,
    timings: entry.timings,
    bytes: size > 0 ? size : Math.max(0, entry.response.bodySize),
    content: kind === 'segment' ? undefined : await getContent(entry),
  };
}
