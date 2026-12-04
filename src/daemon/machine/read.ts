import fs from 'node:fs'
import os from 'node:os'
import type { MemPressure } from '../../shared/types'
import { run } from '../platform/procs'
import { etimeOf, snapshotWinProcs, winPageFile } from '../platform/win-procs'
import { parsePsDetail, type PsRow } from './groups'
import type { MemSample } from './monitor'
import { parseMeminfo, parsePressureLevel, parsePsi, parseSwapUsage, parseVmStatUsed } from './parse'

export function makeMemReader(platform: NodeJS.Platform = process.platform): () => Promise<MemSample> {
  if (platform === 'win32') {
    return async () => {
      const swap = await winPageFile()
      return { ramUsed: os.totalmem() - os.freemem(), ramTotal: os.totalmem(), swapUsed: swap?.used ?? 0, swapTotal: swap?.total ?? 0, pressure: null }
    }
  }
  if (platform === 'linux') {
    return async () => {
      const mem = parseMeminfo(fs.readFileSync('/proc/meminfo', 'utf8'))
      if (!mem) throw new Error('/proc/meminfo inesperado')
      let pressure: MemPressure = null
      try {
        pressure = parsePsi(fs.readFileSync('/proc/pressure/memory', 'utf8'))
      } catch {
        // kernel sem PSI: nível só por CPU e swap
      }
      return { ...mem, pressure }
    }
  }
  return async () => {
    const [vm, sc] = await Promise.all([run('/usr/bin/vm_stat', []), run('/usr/sbin/sysctl', ['vm.swapusage', 'kern.memorystatus_vm_pressure_level'])])
    const ramUsed = parseVmStatUsed(vm)
    const swap = parseSwapUsage(sc)
    if (ramUsed === null || swap === null) throw new Error('saída inesperada de vm_stat/sysctl')
    return { ramUsed, ramTotal: os.totalmem(), swapUsed: swap.used, swapTotal: swap.total, pressure: parsePressureLevel(sc) }
  }
}

/** só sob demanda (painel aberto, gate, uso_da_maquina) */
export async function snapshotPsDetail(): Promise<PsRow[]> {
  if (process.platform === 'win32') {
    // %CPU como o do ps: tempo de CPU sobre o tempo de vida
    return (await snapshotWinProcs()).map((p) => ({ pid: p.pid, ppid: p.ppid, rss: p.rss, cpu: p.ageSec > 0 ? Math.round((p.cpuSec / p.ageSec) * 1000) / 10 : 0, etime: etimeOf(p.ageSec), args: p.args }))
  }
  return parsePsDetail(await run('/bin/ps', ['-A', '-o', 'pid=,ppid=,rss=,pcpu=,etime=,args=']))
}
