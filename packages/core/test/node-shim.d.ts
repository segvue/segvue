// The core builds without Node types (it runs in a Web Worker); tests read fixture files with these two.
declare module 'node:fs' {
  export function readFileSync(path: string): Uint8Array;
}
declare module 'node:url' {
  export function fileURLToPath(url: URL | string): string;
}
