import type { BridgeEvent } from '../../shared/protocol'
import type { DaemonLink } from '../daemon-link'
import type { DaemonContext } from '../contexts'
import type { BridgePeer, RecadoBridge, RecadoNames } from './bridge'
import type { Conn } from '../remote/config'
import { connLabel } from '../remote/config'

export const LOCAL_NAMES: RecadoNames = { name: 'local', aliases: [], label: 'este computador' }

export function namesOf(c: Conn): RecadoNames {
  return { name: c.client.name, aliases: [c.client.user], label: connLabel(c) }
}

export function peerOf(c: DaemonContext): BridgePeer {
  return { key: c.key, ...c.recado, link: c.service }
}

/** atende os relay.request que chegam pela conexão de serviço de um contexto e devolve o resultado por ela */
export function relayHandler(key: string, bridge: () => RecadoBridge, link: () => Pick<DaemonLink, 'send'>): (e: BridgeEvent) => void {
  return (e) => {
    if (e.t !== 'relay.request') return
    const reply = (r: Awaited<ReturnType<RecadoBridge['handle']>>): void => link().send({ t: 'relay.result', id: e.id, reply: r })
    void bridge()
      .handle(key, e.req)
      .then(reply, (err) => {
        console.error('ponte de recados falhou', err)
        reply({ ok: false, code: 'incerto', motivo: String(err) })
      })
  }
}
