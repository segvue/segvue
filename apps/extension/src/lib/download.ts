import type { ExportFile } from '@segvue/core';

function stamp(epochMs: number): string {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function exportFileName(streamUrl: string, startedAt: number, file: ExportFile): string {
  let host = 'stream';
  try {
    host = new URL(streamUrl).hostname.replace(/[^a-z0-9.-]/gi, '_') || host;
  } catch {
    // keep default
  }
  return `segvue-${host}-${stamp(startedAt)}-${file.suffix}`;
}

/** Saves a file through a temporary link; needs no downloads permission. */
export function saveFile(name: string, file: ExportFile): void {
  const blob = new Blob([file.text], { type: `${file.mime};charset=utf-8` });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}
