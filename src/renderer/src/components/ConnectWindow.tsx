import { useEffect, useState } from 'react'
import { connId, DEV_NAME_RE, type ConnState, type RemoteClient, type RemoteInfo, type RemotesFile } from '../../../shared/remote'
import { errorMessage } from '../api'
import { remoteStateText } from '../remote-model'

const q = new URLSearchParams(location.search)
const newId = () => Math.random().toString(36).slice(2, 10)

/** janela "Conectar a uma máquina remota": escolhe máquina e cliente (cadastra na hora), o apelido e conecta */
export function ConnectWindow() {
  const [r, setR] = useState<RemotesFile | null>(null)
  const [machineId, setMachineId] = useState(q.get('m') ?? '')
  const [clientId, setClientId] = useState(q.get('c') ?? '')
  const [dev, setDev] = useState('')
  const [newMachine, setNewMachine] = useState<{ name: string; address: string; port: string } | null>(null)
  const [newClient, setNewClient] = useState<{ name: string; user: string } | null>(null)
  const [status, setStatus] = useState<{ state: ConnState; info: RemoteInfo } | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** permissão do microfone da conexão escolhida; null = ainda não perguntou */
  const [mic, setMic] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    window.gt.remotes
      .get()
      .then((x) => {
        setR(x)
        setDev(x.dev ?? '')
        setMachineId((m) => m || x.machines[0]?.id || '')
      })
      .catch((e) => setError(errorMessage(e)))
    return window.gt.onEvent((e) => {
      if (e.t === 'remote.state') setStatus({ state: e.state, info: e.info })
    })
  }, [])

  const machine = r?.machines.find((m) => m.id === machineId) ?? null
  const client = machine?.clients.find((c) => c.id === clientId) ?? machine?.clients[0] ?? null

  const save = async (next: RemotesFile) => {
    await window.gt.remotes.save(next)
    setR(next)
  }

  const addMachine = async () => {
    if (!r || !newMachine?.name.trim() || !newMachine.address.trim()) return
    const port = Number(newMachine.port)
    const m = { id: newId(), name: newMachine.name.trim(), address: newMachine.address.trim(), ...(port > 0 ? { port } : {}), clients: [] }
    await save({ ...r, machines: [...r.machines, m] }).catch((e) => setError(errorMessage(e)))
    setMachineId(m.id)
    setNewMachine(null)
  }

  const addClient = async () => {
    if (!r || !machine || !newClient?.name.trim() || !newClient.user.trim()) return
    const c = { id: newId(), name: newClient.name.trim(), user: newClient.user.trim() }
    await save({ ...r, machines: r.machines.map((m) => (m.id === machine.id ? { ...m, clients: [...m.clients, c] } : m)) }).catch((e) => setError(errorMessage(e)))
    setClientId(c.id)
    setNewClient(null)
  }

  /** tira do cadastro a máquina escolhida (c null) ou só o cliente; nada é apagado na máquina */
  const remove = async (c: RemoteClient | null) => {
    if (!machine) return
    setError(null)
    try {
      const { open } = await window.gt.remotes.get()
      const connected = (c ? [c] : machine.clients).some((x) => open.includes(connId(machine.id, x.id)))
      const res = await window.gt.confirm({
        message: c ? `Remover o cliente ${c.name} de ${machine.name}?` : `Remover a máquina ${machine.name}?`,
        detail: `${connected ? 'As janelas abertas desta conexão fecham. ' : ''}Sai só da lista deste computador: as sessões e os arquivos continuam na máquina.`,
        confirmLabel: 'Remover',
      })
      if (!res.ok) return
      setBusy(true)
      const next = await window.gt.remotes.remove(machine.id, c?.id ?? null)
      setR(next)
      if (!c) setMachineId(next.machines[0]?.id ?? '')
      setClientId('')
      setNewClient(null)
      setStatus(null)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const micId = machine && client ? connId(machine.id, client.id) : null
  useEffect(() => {
    let current = true
    setMic(null)
    if (micId) void window.gt.mic.get(micId).then((v) => current && setMic(v))
    return () => {
      current = false
    }
  }, [micId])
  const forgetMic = async () => {
    if (!micId) return
    await window.gt.mic.forget(micId).then(() => setMic(null), (e) => setError(errorMessage(e)))
  }

  const devOk = DEV_NAME_RE.test(dev)
  const connect = async () => {
    if (!r || !machine || !client || !devOk) return
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      if (r.dev !== dev) await save({ ...r, dev })
      await window.gt.remotes.connect(connId(machine.id, client.id))
      window.close()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  const st = status ? remoteStateText(status.state, status.info) : null
  const failed = status?.state.s === 'error'

  return (
    <div className="reopen connect-window">
      <h3>Conectar a uma máquina remota</h3>
      {!r ? (
        <p className="sb-dim">Carregando…</p>
      ) : (
        <>
          <div className="cw-row">
            <span className="cw-label">Máquina</span>
            <select value={machine?.id ?? ''} onChange={(e) => setMachineId(e.target.value)} disabled={busy}>
              {r.machines.length === 0 && <option value="">nenhuma cadastrada</option>}
              {r.machines.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <button onClick={() => setNewMachine({ name: '', address: '', port: '' })} disabled={busy}>
              + nova
            </button>
            <button onClick={() => void remove(null)} disabled={busy || !machine} title="Tirar esta máquina da lista">
              Remover
            </button>
          </div>
          {newMachine && (
            <div className="cw-new">
              <input autoFocus placeholder="Nome (ex.: servidor)" value={newMachine.name} onChange={(e) => setNewMachine({ ...newMachine, name: e.target.value })} />
              <input placeholder="Endereço: IP, domínio ou Host do ~/.ssh/config" value={newMachine.address} onChange={(e) => setNewMachine({ ...newMachine, address: e.target.value })} />
              <input placeholder="Porta (22)" value={newMachine.port} onChange={(e) => setNewMachine({ ...newMachine, port: e.target.value.replace(/\D/g, '') })} />
              <button onClick={() => void addMachine()}>Adicionar</button>
            </div>
          )}
          <div className="cw-row">
            <span className="cw-label">Cliente</span>
            <select value={client?.id ?? ''} onChange={(e) => setClientId(e.target.value)} disabled={busy || !machine}>
              {!machine?.clients.length && <option value="">nenhum cadastrado</option>}
              {machine?.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <button onClick={() => setNewClient({ name: '', user: '' })} disabled={busy || !machine}>
              + novo
            </button>
            <button onClick={() => client && void remove(client)} disabled={busy || !client} title="Tirar este cliente da lista">
              Remover
            </button>
          </div>
          {client && machine && (
            <div className="cw-dest sb-dim">
              → {client.user}@{machine.address}
              {machine.port ? `:${machine.port}` : ''}
            </div>
          )}
          {mic !== null && (
            <div className="cw-dest sb-dim">
              Microfone: {mic ? 'permitido' : 'não permitido'}{' '}
              <button onClick={() => void forgetMic()} disabled={busy} title="O app volta a perguntar no próximo ditado">
                Perguntar de novo
              </button>
            </div>
          )}
          {newClient && (
            <div className="cw-new">
              <input autoFocus placeholder="Nome (ex.: Cliente A)" value={newClient.name} onChange={(e) => setNewClient({ ...newClient, name: e.target.value })} />
              <input placeholder="Usuário Linux na máquina" value={newClient.user} onChange={(e) => setNewClient({ ...newClient, user: e.target.value })} />
              <button onClick={() => void addClient()}>Adicionar</button>
            </div>
          )}
          <div className="cw-row">
            <span className="cw-label">Você</span>
            <input value={dev} onChange={(e) => setDev(e.target.value.toLowerCase())} disabled={busy || r.dev !== null} placeholder="seu apelido (ex.: misael)" />
          </div>
          {dev && !devOk && <p className="modal-warn">Use só minúsculas, números e hífen (até 32).</p>}
          {st && (
            <div className={`cw-status${failed ? ' error' : ''}`}>
              <div>{st.title}</div>
              {st.detail && <div className="sb-dim">{st.detail}</div>}
            </div>
          )}
          {error && !failed && <p className="modal-warn">{error}</p>}
        </>
      )}
      <div className="modal-actions">
        <button onClick={() => window.close()}>Cancelar</button>
        <button className="primary" disabled={busy || !machine || !client || !devOk} onClick={() => void connect()}>
          {busy ? 'Conectando…' : 'Conectar'}
        </button>
      </div>
    </div>
  )
}
