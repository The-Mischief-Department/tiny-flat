// Layout state: items + custom catalog. Persisted as one JSON file (atomic write), with an in-memory undo history.
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'

const HISTORY_MAX = 100

export class Store extends EventEmitter {
  constructor({ dir, defaults }) {
    super()
    this.file = dir ? path.join(dir, 'state.json') : null
    this.history = []
    this.lastPush = 0
    this.timer = null
    let saved = null
    if (this.file) {
      fs.mkdirSync(dir, { recursive: true })
      try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')) } catch { /* first run */ }
    }
    this.state = saved && Array.isArray(saved.items)
      ? { rev: saved.rev | 0, items: saved.items, custom: saved.custom || {} }
      : { rev: 1, items: defaults.items, custom: {} }
  }

  get snapshot() { return { rev: this.state.rev, items: this.state.items, custom: this.state.custom } }

  /** Replace items and/or custom catalog. `coalesceMs`: successive edits from a drag fold into one undo step. */
  commit({ items, custom }, { coalesceMs = 0 } = {}) {
    const now = Date.now()
    if (!(coalesceMs && now - this.lastPush < coalesceMs && this.history.length)) {
      this.history.push({ items: this.state.items, custom: this.state.custom })
      if (this.history.length > HISTORY_MAX) this.history.shift()
    }
    this.lastPush = now
    this.state = { rev: this.state.rev + 1, items: items ?? this.state.items, custom: custom ?? this.state.custom }
    this.#changed()
    return this.state.rev
  }

  undo(steps = 1) {
    let n = 0
    while (n < steps && this.history.length) {
      const h = this.history.pop()
      this.state = { rev: this.state.rev + 1, ...h }
      n++
    }
    if (n) this.#changed()
    return n
  }

  #changed() {
    this.emit('change', this.state.rev)
    if (!this.file) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), 150)
  }

  close() {
    clearTimeout(this.timer)
    this.flush()
  }

  flush() {
    if (!this.file) return
    const tmp = `${this.file}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.state))
    fs.renameSync(tmp, this.file)
  }
}
