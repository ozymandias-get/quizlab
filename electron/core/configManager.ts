import { promises as fs } from 'fs'
import path from 'path'

import { Logger } from './logger.js'

const PROHIBITED_CONFIG_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * SECURITY: Parse JSON with prototype pollution protection.
 * Strips __proto__, constructor, and prototype keys during parsing
 * to prevent pollution attacks via malicious config files.
 */
function tryParseConfig<T>(raw: string): { ok: true; value: T } | { ok: false } {
  try {
    const parsed = JSON.parse(raw, (key: string, val: unknown) => {
      if (PROHIBITED_CONFIG_KEYS.has(key)) {
        return undefined
      }
      return val
    })
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { ok: true, value: parsed as T }
    }
    return { ok: false }
  } catch {
    Logger.warn('[ConfigManager] Corrupted JSON, resetting to defaults')
    return { ok: false }
  }
}

/**
 * Generic JSON configuration manager for persistence
 * Uses a single operation queue to prevent race conditions between read and write operations.
 */
export class ConfigManager<T extends object> {
  private filePath: string
  private cache: T | null = null
  private fileEnsured = false
  /**
   * Single operation queue that serializes all read and write operations.
   * This prevents race conditions where a read and write could interleave.
   */
  private operationQueue: Promise<unknown> = Promise.resolve()

  constructor(filePath: string) {
    this.filePath = filePath
  }

  private async ensureFile(): Promise<void> {
    if (this.fileEnsured) return
    try {
      await fs.access(this.filePath)
      this.fileEnsured = true
      return
    } catch (error) {
      // Only a missing file may be created. A permission or I/O error is not
      // proof that the user has no config: writing `{}` over the file would
      // discard it.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }

    const dir = path.dirname(this.filePath)
    await fs.mkdir(dir, { recursive: true })

    // `wx` keeps two instances from truncating each other's new file. The
    // loser of that race simply finds a file that already exists.
    try {
      await fs.writeFile(this.filePath, JSON.stringify({}, null, 2), {
        encoding: 'utf8',
        flag: 'wx'
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    this.fileEnsured = true
  }

  /**
   * Enqueues an operation in the serial queue to prevent race conditions.
   * All reads and writes are serialized through this queue.
   */
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationQueue.then(operation, operation) as Promise<T>
    // Ensure queue continues even if operation fails
    this.operationQueue = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }

  private async preserveCorruptFile(): Promise<void> {
    try {
      const backupPath = `${this.filePath}.corrupt-${Date.now()}`
      await fs.copyFile(this.filePath, backupPath)
    } catch {
      // Best-effort backup before resetting corrupted state.
    }
  }

  public async read(shouldForce: boolean = false): Promise<T> {
    return this.enqueue(async () => {
      if (this.cache && !shouldForce) return this.cache
      if (shouldForce) {
        this.fileEnsured = false
      }
      try {
        await this.ensureFile()
        const data = await fs.readFile(this.filePath, 'utf8')
        if (!data.trim()) {
          this.cache = (this.cache || {}) as T
          return this.cache
        }
        const parsed = tryParseConfig<T>(data)
        if (!parsed.ok) {
          await this.preserveCorruptFile()
          this.cache = (this.cache || {}) as T
          return this.cache
        }
        this.cache = parsed.value
        return this.cache
      } catch (error) {
        this.fileEnsured = false
        Logger.error(`[ConfigManager] Failed to read ${this.filePath}:`, error)
        return (this.cache || {}) as T
      }
    })
  }

  /**
   * Writes the file through a unique sibling temp file and renames it into place.
   * Both write paths use it so a partial write can never replace a good file.
   */
  private async persist(config: T): Promise<void> {
    const content = JSON.stringify(config, null, 2)
    const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`
    const tempPath = `${this.filePath}.${suffix}.tmp`
    try {
      await fs.writeFile(tempPath, content, 'utf8')
      await fs.rename(tempPath, this.filePath)
    } catch (error) {
      await fs.unlink(tempPath).catch(() => undefined)
      throw error
    }
    this.cache = config
    this.fileEnsured = true
  }

  public async write(config: T): Promise<boolean> {
    return this.enqueue(async () => {
      try {
        await this.ensureFile()
        await this.persist(config)
        return true
      } catch (error) {
        this.fileEnsured = false
        Logger.error(`[ConfigManager] Failed to write ${this.filePath}:`, error)
        return false
      }
    })
  }

  public async update(updater: (current: T) => T | Promise<T>): Promise<boolean> {
    return this.enqueue(async () => {
      try {
        await this.ensureFile()
        let current: T
        if (this.cache) {
          current = this.cache
        } else {
          const content = await fs.readFile(this.filePath, 'utf8')
          if (!content.trim()) {
            current = {} as T
          } else {
            const parsed = tryParseConfig<T>(content)
            if (!parsed.ok) {
              await this.preserveCorruptFile()
              current = {} as T
            } else {
              current = parsed.value
            }
          }
          this.cache = current
        }
        await this.persist(await updater(current))
        return true
      } catch (error) {
        this.fileEnsured = false
        Logger.error(`[ConfigManager] Failed to update ${this.filePath}:`, error)
        return false
      }
    })
  }

  public async setItem<K extends keyof T>(key: K, val: T[K]): Promise<boolean> {
    if (PROHIBITED_CONFIG_KEYS.has(String(key))) return false
    return this.update((current) => ({
      ...current,
      [key]: val
    }))
  }

  public async deleteItem(key: keyof T): Promise<boolean> {
    if (PROHIBITED_CONFIG_KEYS.has(String(key))) return false
    return this.update((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
  }
}
