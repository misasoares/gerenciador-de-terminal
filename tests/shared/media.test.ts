import { describe, expect, it } from 'vitest'
import { mediaKind, mediaUrl, mediaTarget } from '../../src/shared/media'

describe('media', () => {
  it('tipo pela extensão (sem diferenciar maiúsculas); texto e desconhecido → null', () => {
    expect(mediaKind('/a/print.PNG')).toBe('image')
    expect(['x.jpg', 'x.jpeg', 'x.gif', 'x.webp', 'x.svg', 'x.avif', 'x.bmp', 'x.ico'].map(mediaKind)).toEqual(Array(8).fill('image'))
    expect(['x.mp4', 'x.mov', 'x.webm', 'x.m4v'].map(mediaKind)).toEqual(Array(4).fill('video'))
    expect(['x.mp3', 'x.wav', 'x.m4a', 'x.ogg', 'x.flac', 'x.aac'].map(mediaKind)).toEqual(Array(6).fill('audio'))
    expect(mediaKind('/docs/contrato.pdf')).toBe('pdf')
    expect(mediaKind('/a/README.md')).toBeNull()
    expect(mediaKind('/a/sem-extensao')).toBeNull()
  })
  it('endereço do protocolo: ida e volta com espaço, acento, # e ?', () => {
    const p = '/Volumes/SSD MISA/apps/ação #1/foto?v=2.png'
    const u = mediaUrl(p, 0, null)
    expect(u.startsWith('gt-file://local/')).toBe(true)
    expect(u).not.toContain(' ')
    expect(mediaTarget(u)).toEqual({ remote: null, path: p })
  })
  it('versão (mtime) muda o endereço para recarregar sem cache', () => {
    expect(mediaUrl('/a/b.png', 1, null)).not.toBe(mediaUrl('/a/b.png', 2, null))
    expect(mediaTarget(mediaUrl('/a/b.png', 2, null))).toEqual({ remote: null, path: '/a/b.png' })
  })
  it('arquivo da máquina remota leva o id da conexão; caminho relativo da página continua na mesma máquina', () => {
    const u = mediaUrl('/home/web01/site/index.html', 3, 'abcd1234')
    expect(mediaTarget(u)).toEqual({ remote: 'abcd1234', path: '/home/web01/site/index.html' })
    expect(mediaTarget('gt-file://r-/etc/passwd')).toBeNull()
  })
  it('endereço de outro host ou esquema não vira caminho', () => {
    expect(mediaTarget('gt-file://outro/etc/passwd')).toBeNull()
    expect(mediaTarget('https://local/etc/passwd')).toBeNull()
  })
})
