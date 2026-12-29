// Minimal type surface used by schema.ts. Netlify supplies this global at runtime.
declare namespace Netlify {
  const env: { get(name: string): string | undefined }
}
