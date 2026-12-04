import { describe, expect, it } from 'vitest'
import { remoteStateText, versionBannerText } from '../../src/renderer/src/remote-model'
import type { ConnErrorKind, ConnState } from '../../src/shared/remote'

const info = { machine: 'servidor', user: 'web01', version: '0.9.0' }
const err = (kind: ConnErrorKind, detail = ''): ConnState => ({ s: 'error', kind, detail, retryInMs: null })

describe('remoteStateText', () => {
  it('passos da conexão', () => {
    expect(remoteStateText({ s: 'connecting' }, info)).toEqual({ title: 'Conectando a servidor…', detail: null })
    expect(remoteStateText({ s: 'preparing' }, info)).toEqual({ title: 'Preparando o daemon em servidor…', detail: null })
    expect(remoteStateText({ s: 'forwarding' }, info)).toEqual({ title: 'Ligando a janela ao daemon…', detail: null })
  })
  it('erros', () => {
    expect(remoteStateText(err('auth'), info).title).toBe('A máquina recusou sua chave SSH (usuário web01).')
    expect(remoteStateText(err('unreachable'), info).title).toBe('Não consegui alcançar servidor.')
    expect(remoteStateText(err('hostkey-changed'), info).title).toBe('A identidade de servidor mudou. Confira com quem administra a máquina antes de continuar.')
    expect(remoteStateText(err('libs', 'libgtk-3.so.0'), info).title).toBe('Faltam bibliotecas na máquina: libgtk-3.so.0. Rode scripts/remoto/preparar-maquina.sh nela.')
    expect(remoteStateText(err('download'), info).title).toBe('Não consegui baixar o app 0.9.0 do GitHub na máquina.')
    expect(remoteStateText(err('checksum'), info).title).toBe('Não consegui baixar o app 0.9.0 do GitHub na máquina.')
    expect(remoteStateText(err('disk', '512 MB livres'), info).title).toBe('Pouco espaço em disco na máquina (512 MB livres).')
    expect(remoteStateText(err('arch'), info).title).toBe('A máquina não é x86_64: as versões do app só existem para x86_64.')
    expect(remoteStateText(err('socket-timeout', 'EADDRINUSE'), info)).toEqual({ title: 'O daemon não respondeu na máquina.', detail: 'EADDRINUSE' })
    expect(remoteStateText(err('other', 'x'), info)).toEqual({ title: 'O daemon não respondeu na máquina.', detail: 'x' })
  })
})

describe('versionBannerText', () => {
  it('sem sessão trabalhando oferece reiniciar; com sessão, avisa que espera', () => {
    expect(versionBannerText('0.8.9', '0.9.0')).toBe('Esta conexão roda a versão 0.8.9. Reiniciar para a 0.9.0 (as sessões fecham e voltam em Retomar)')
    expect(versionBannerText('0.8.9', '0.9.0', 2)).toBe('Esta conexão roda a versão 0.8.9. Vou pedir para reiniciar quando nenhuma sessão estiver trabalhando (2 agora).')
  })
})
