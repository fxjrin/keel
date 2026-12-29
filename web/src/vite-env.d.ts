/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_KEEL_API?: string
  readonly VITE_KEEL_FIXTURES?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
