/** a partir daqui "Conectando ao daemon…" vira "Ainda conectando…" com as ações */
export const SLOW_BOOT_MS = 5_000

export type BootView =
  | { kind: 'app' }
  | { kind: 'loading'; slow: boolean }
  | { kind: 'error'; message: string }

/** o que a janela mostra enquanto o primeiro estado do daemon não chega */
export function bootView(o: { ready: boolean; bootError: string | null; waitedMs: number }): BootView {
  if (o.ready) return { kind: 'app' }
  if (o.bootError) return { kind: 'error', message: o.bootError }
  return { kind: 'loading', slow: o.waitedMs >= SLOW_BOOT_MS }
}
