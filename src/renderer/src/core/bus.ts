// Command Bus — держит документ, применяет команды, уведомляет подписчиков. Общая точка входа для UI и (позже) MCP.
import { NovaDocument, createDocument } from './document'
import { Command, applyCommand } from './commands'
import { describe } from './history'

type Listener = (doc: NovaDocument) => void

export class CommandBus {
  private doc: NovaDocument
  private undoStack: NovaDocument[] = []
  private redoStack: NovaDocument[] = []
  // подписи шагов для «Истории действий», параллельно стекам
  private undoLabels: string[] = []
  private redoLabels: string[] = []
  private txnBase: NovaDocument | null = null
  private txnLabel: string | null = null
  private listeners = new Set<Listener>()

  constructor(doc: NovaDocument = createDocument()) {
    this.doc = doc
  }

  getDocument(): NovaDocument {
    return this.doc
  }

  dispatch(cmd: Command): void {
    this.undoStack.push(this.doc)
    this.undoLabels.push(describe(cmd, this.doc))
    this.redoStack = []
    this.redoLabels = []
    this.doc = applyCommand(this.doc, cmd)
    this.emit()
  }

  undo(): void {
    const prev = this.undoStack.pop()
    if (!prev) return
    this.redoStack.push(this.doc)
    this.redoLabels.push(this.undoLabels.pop() ?? 'Изменение')
    this.doc = prev
    this.emit()
  }

  redo(): void {
    const next = this.redoStack.pop()
    if (!next) return
    this.undoStack.push(this.doc)
    this.undoLabels.push(this.redoLabels.pop() ?? 'Изменение')
    this.doc = next
    this.emit()
  }

  // --- Транзакция для живого перетаскивания: много apply = одна запись undo ---
  // label — подпись шага в истории; без неё берётся первая команда транзакции
  beginTransaction(label?: string): void {
    if (this.txnBase !== null) return
    this.txnBase = this.doc
    this.txnLabel = label ?? null
  }

  // применить команду без записи в undo (используется внутри транзакции)
  apply(cmd: Command): void {
    if (this.txnBase !== null && this.txnLabel === null && cmd.type !== 'time.set') this.txnLabel = describe(cmd, this.doc)
    this.doc = applyCommand(this.doc, cmd)
    this.emit()
  }

  endTransaction(): void {
    if (this.txnBase !== null && this.txnBase !== this.doc) {
      this.undoStack.push(this.txnBase)
      this.undoLabels.push(this.txnLabel ?? 'Изменение')
      this.redoStack = []
      this.redoLabels = []
    }
    this.txnBase = null
    this.txnLabel = null
  }

  // Несколько шагов подряд (каждый со своей транзакцией) — в одну отмену: undoMark() до, squashUndo() после
  undoMark(): number {
    return this.undoStack.length
  }

  squashUndo(mark: number, label?: string): void {
    if (this.undoStack.length > mark + 1) {
      this.undoStack.length = mark + 1
      this.undoLabels.length = mark + 1
    }
    if (label && this.undoLabels.length === mark + 1) this.undoLabels[mark] = label
  }

  // «История действий»: past — от старых к новым (последний — шаг, который отменит Ctrl+Z), future — что вернёт Ctrl+Shift+Z, по порядку
  history(limit = 60): { past: string[]; future: string[]; depth: number } {
    return { past: this.undoLabels.slice(-limit), future: [...this.redoLabels].reverse().slice(0, limit), depth: this.undoLabels.length }
  }

  // Прыгнуть на steps шагов: больше нуля — назад (отменить), меньше — вперёд (повторить). Одно обновление в конце.
  jump(steps: number): number {
    let done = 0
    while (steps > done && this.undoStack.length) {
      this.redoStack.push(this.doc)
      this.redoLabels.push(this.undoLabels.pop() ?? 'Изменение')
      this.doc = this.undoStack.pop()!
      done++
    }
    while (-steps > done && this.redoStack.length) {
      this.undoStack.push(this.doc)
      this.undoLabels.push(this.redoLabels.pop() ?? 'Изменение')
      this.doc = this.redoStack.pop()!
      done++
    }
    if (done) this.emit()
    return done
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  private emit(): void {
    for (const l of this.listeners) l(this.doc)
  }
}
