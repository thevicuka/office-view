// Small JSON files in DATA_DIR. Changes are batched (at most one write per `delayMs`) and written
// through a temp file and a rename, so a stop mid-write never leaves a half-written file behind.
// `flush()` writes a pending batch at once: the shutdown hook calls it before the process exits.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'

/** Reads state this server saved earlier; missing or unreadable files fall back to the default. */
export const readJson = <T>(file: string, fallback: T): T => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

/** Writes `value` to `file` in one step: readers see the old file or the new one, never half. */
export const writeJsonAtomic = (file: string, value: unknown): void => {
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(value))
  renameSync(tmp, file)
}

export type JsonFile = { save: () => void; flush: () => void; pending: () => boolean }

/** `data` is read when the write happens, so a batch always saves the latest state. */
export const jsonFile = (file: string, data: () => unknown, delayMs = 500): JsonFile => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const write = () => {
    timer = undefined
    try {
      writeJsonAtomic(file, data())
    } catch (err) {
      console.error(`could not save ${file}`, err)
    }
  }
  return {
    save: () => {
      if (timer === undefined) timer = setTimeout(write, delayMs)
    },
    flush: () => {
      if (timer === undefined) return
      clearTimeout(timer)
      write()
    },
    pending: () => timer !== undefined,
  }
}
