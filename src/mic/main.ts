import { recordTo } from './client'

// roda com o binário do app (ELECTRON_RUN_AS_NODE=1), lançado pelo substituto do arecord (daemon/mic-shim.ts)
process.stdout.on('error', () => process.exit(0)) // o Claude parou de ler: fechar o socket solta o microfone
void recordTo(process.stdout, process.env, process.pid).then((code) => process.exit(code))
