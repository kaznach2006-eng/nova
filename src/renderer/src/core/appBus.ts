// Единый экземпляр Command Bus приложения.
// Его импортируют и UI (App.tsx), и мост MCP (mcpBridge.ts) — одна точка правды.
import { CommandBus } from './bus'

export const bus = new CommandBus()

// в dev кладём шину в window — удобно отлаживать из консоли
const isDev = (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
if (isDev) {
  ;(window as unknown as { __novaBus: CommandBus }).__novaBus = bus
}
