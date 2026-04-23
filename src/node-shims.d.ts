declare module 'node:readline' {
  export function createInterface(opts: any): any;
}

declare module 'node:fs' {
  export const promises: any;
}

declare module 'node:path' {
  const p: any;
  export default p;
}

declare module 'node:url' {
  export function fileURLToPath(url: string): string;
}

declare const process: any;
declare const console: any;
