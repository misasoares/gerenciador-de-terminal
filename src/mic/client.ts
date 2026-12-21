import { RpcClient } from '../shared/rpc-client'

const fail = (msg: string): number => {
  process.stderr.write(`arecord: ${msg}\n`)
  return 1
}

/** escreve em `out` o PCM do microfone do usuário até a gravação acabar; devolve o código de saída */
export async function recordTo(out: NodeJS.WritableStream, env: NodeJS.ProcessEnv, pid: number): Promise<number> {
  const { GT_PANE_ID: paneId, GT_SOCKET: socket } = env
  if (!paneId || !socket) return fail('fora de um painel do Gerenciador de Terminal')
  let client: RpcClient
  try {
    client = await RpcClient.connect(socket)
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  }
  const end = new Promise<string | null>((resolve) => {
    client.onMessage((m) => {
      if (m.t === 'mic.audio') out.write(Buffer.from(m.data, 'base64'))
      else if (m.t === 'mic.end') resolve(m.reason)
    })
    client.onClose(() => resolve('a conexão com o app caiu'))
  })
  try {
    await client.request({ t: 'mic.open', paneId, pid })
    const reason = await end
    return reason === null ? 0 : fail(reason)
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e))
  } finally {
    client.close()
  }
}
