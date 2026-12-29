// The core builds without Node types (it runs in a Web Worker); tests read and write fixture files with these.
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function writeFileSync(path: string, data: string): void;
  export function readdirSync(path: string): string[];
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
}
declare module 'node:url' {
  export function fileURLToPath(url: URL | string): string;
}
declare const process: { env: Record<string, string | undefined> };
