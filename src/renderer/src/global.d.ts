/// <reference types="vite/client" />
import type { UpdateState } from '../../main/updater'
import type { NativeExportApi } from '../../preload/nativeExport'
import type { NovaFilesApi } from '../../preload/files'
import type { NovaFramesApi } from '../../preload/frames'
import type { NovaSpeechApi } from '../../preload/speech'
import type { NovaLibraryApi } from '../../preload/library'
import type { NovaReverseApi } from '../../preload/reverse'
import type { NovaRampApi } from '../../preload/ramp'
import type { NovaScene3dApi } from '../../preload/scene3d'
import type { NovaCutoutApi } from '../../preload/cutout'
import type { NovaAiApi } from '../../preload/ai'

declare global {
  interface Window {
    // есть только в приложении, в обычном браузере — undefined
    novaExport?: NativeExportApi
    novaFiles?: NovaFilesApi
    novaFrames?: NovaFramesApi
    novaSpeech?: NovaSpeechApi
    novaLibrary?: NovaLibraryApi
    novaReverse?: NovaReverseApi
    novaRamp?: NovaRampApi
    novaScene3d?: NovaScene3dApi
    novaCutout?: NovaCutoutApi
    novaAi?: NovaAiApi
    novaStill?: import('../../preload/still').NovaStillApi
    novaVoice?: import('../../preload/voice').NovaVoiceApi
    novaEnhance?: import('../../preload/enhance').NovaEnhanceApi
    novaPresets?: import('../../preload/presets').NovaPresetsApi
    novaApp?: {
      info: () => Promise<{ version: string; packaged: boolean; ffmpeg: string }>
      updateState: () => Promise<UpdateState>
      checkUpdate: () => Promise<UpdateState>
      installUpdate: () => Promise<void>
      onUpdate: (cb: (s: UpdateState) => void) => () => void
    }
  }
}
