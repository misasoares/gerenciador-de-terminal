/** a partir daqui "Conectando ao daemon…" vira "Ainda conectando…" com as ações */
export const SLOW_BOOT_MS = 5_000

import type { ConnState } from '../../shared/remote'

export type BootView =
  | { kind: 'app' }
  /** janela remota antes do primeiro estado: o passo da conexão ou o erro dela */
  | { kind: 'remote'; state: ConnState }
  | { kind: 'loading'; slow: boolean }
  | { kind: 'error'; message: string }

/** o que a janela mostra enquanto o primeiro estado do daemon não chega */
export function bootView(o: { ready: boolean; bootError: string | null; waitedMs: number; remote?: ConnState | null }): BootView {
  if (o.ready) return { kind: 'app' }
  // a conexão remota explica melhor que "tempo esgotado": o erro dela e os passos ganham do resto
  if (o.remote && o.remote.s !== 'connected' && o.remote.s !== 'idle') return { kind: 'remote', state: o.remote }
  if (o.bootError) return { kind: 'error', message: o.bootError }
  return { kind: 'loading', slow: o.waitedMs >= SLOW_BOOT_MS }
}
