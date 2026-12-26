// Единый набор иконок Nova — тонкая штриховка на сетке 16×16, цвет через currentColor.
// Одна визуальная семья вместо разнородных юникод-глифов/эмодзи (ровнее и чётче на HiDPI).
import type { JSX } from 'react'

export type IconName =
  | 'image'
  | 'video'
  | 'text'
  | 'solid'
  | 'scene'
  | 'cube'
  | 'insert'
  | 'razor'
  | 'freeze'
  | 'arrow-left'
  | 'arrow-right'
  | 'move'
  | 'fit'
  | 'eye'
  | 'eye-off'
  | 'up'
  | 'down'
  | 'duplicate'
  | 'copy-keys'
  | 'paste-keys'
  | 'trash'
  | 'play'
  | 'pause'
  | 'loop'
  | 'diamond'
  | 'flag'
  | 'camera'
  | 'link'
  | 'ease-in'
  | 'ease-out'
  | 'ease-inout'
  | 'align-left'
  | 'align-hcenter'
  | 'align-right'
  | 'align-top'
  | 'align-vcenter'
  | 'align-bottom'
  | 'align-center'
  | 'spread-x'
  | 'spread-y'
  | 'text-left'
  | 'text-center'
  | 'text-right'
  | 'undo'
  | 'redo'
  | 'download'
  | 'volume'
  | 'volume-off'
  | 'plus'
  | 'minus'
  | 'nova'
  | 'to-start'
  | 'frame-back'
  | 'frame-next'
  | 'close'
  | 'transition'
  | 'film'
  | 'music'
  | 'captions'
  | 'library'
  | 'folder'
  | 'air'
  | 'doodle'
  | 'ai'
  | 'gear'
  | 'keyboard'
  | 'history'
  | 'stash'
  | 'aim'
  | 'mic'
  | 'censor'
  | 'textcut'
  | 'emoji'
  | 'new-chat'

// Каждая иконка — функция, рисующая содержимое <svg>. fill='none' по умолчанию,
// stroke=currentColor; где нужна заливка — пишем fill='currentColor' явно.
const PATHS: Record<IconName, JSX.Element> = {
  image: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.6" />
      <circle cx="5.6" cy="6" r="1.1" fill="currentColor" stroke="none" />
      <path d="M2.4 11.5 L6 8 L8.5 10.2 L10.5 8.4 L13.6 11.3" />
    </>
  ),
  video: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.6" />
      <path d="M6.5 5.8 L10.5 8 L6.5 10.2 Z" fill="currentColor" stroke="none" />
    </>
  ),
  text: <path d="M4 4 H12 M8 4 V12.5" />,
  solid: <rect x="3" y="3" width="10" height="10" rx="1.6" fill="currentColor" stroke="none" />,
  move: (
    <path d="M8 2.2 V13.8 M2.2 8 H13.8 M8 2.2 L6.2 4.2 M8 2.2 L9.8 4.2 M8 13.8 L6.2 11.8 M8 13.8 L9.8 11.8 M2.2 8 L4.2 6.2 M2.2 8 L4.2 9.8 M13.8 8 L11.8 6.2 M13.8 8 L11.8 9.8" />
  ),
  fit: <path d="M6 2.5 H2.5 V6 M10 2.5 H13.5 V6 M13.5 10 V13.5 H10 M2.5 10 V13.5 H6" />,
  eye: (
    <>
      <path d="M1.5 8 C3.5 4.2 6 3 8 3 C10 3 12.5 4.2 14.5 8 C12.5 11.8 10 13 8 13 C6 13 3.5 11.8 1.5 8 Z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M1.5 8 C3.5 4.2 6 3 8 3 C10 3 12.5 4.2 14.5 8 C12.5 11.8 10 13 8 13 C6 13 3.5 11.8 1.5 8 Z" />
      <circle cx="8" cy="8" r="2" />
      <path d="M2.5 2.5 L13.5 13.5" />
    </>
  ),
  up: <path d="M4 10 L8 6 L12 10" />,
  down: <path d="M4 6 L8 10 L12 6" />,
  duplicate: (
    <>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.4" />
      <path d="M3 10.5 H2.9 A0.4 0.4 0 0 1 2.5 10.1 V2.9 A0.4 0.4 0 0 1 2.9 2.5 H10.1 A0.4 0.4 0 0 1 10.5 2.9 V3" />
    </>
  ),
  'copy-keys': (
    <>
      <path d="M9.5 6.5 L12.5 9.5 L9.5 12.5 L6.5 9.5 Z" />
      <path d="M6 3 L8.7 5.7 L6 8.4 L3.3 5.7 Z" fill="currentColor" stroke="none" />
    </>
  ),
  'paste-keys': (
    <>
      <path d="M8 2.5 L10.8 5.3 L8 8.1 L5.2 5.3 Z" fill="currentColor" stroke="none" />
      <path d="M8 8.1 V10.5 M3 13 H13" />
    </>
  ),
  trash: <path d="M3 4.5 H13 M6 4.5 V3 A0.5 0.5 0 0 1 6.5 2.5 H9.5 A0.5 0.5 0 0 1 10 3 V4.5 M4.5 4.5 L5.2 13 A0.6 0.6 0 0 0 5.8 13.5 H10.2 A0.6 0.6 0 0 0 10.8 13 L11.5 4.5" />,
  play: <path d="M5 3 L13 8 L5 13 Z" fill="currentColor" stroke="none" strokeLinejoin="round" strokeWidth="1.4" />,
  pause: (
    <>
      <rect x="4" y="3" width="2.8" height="10" rx="0.6" fill="currentColor" stroke="none" />
      <rect x="9.2" y="3" width="2.8" height="10" rx="0.6" fill="currentColor" stroke="none" />
    </>
  ),
  loop: (
    <path d="M4 7 V6 A2.5 2.5 0 0 1 6.5 3.5 H11.5 M11.5 3.5 L9.8 2 M11.5 3.5 L9.8 5 M12 9 V10 A2.5 2.5 0 0 1 9.5 12.5 H4.5 M4.5 12.5 L6.2 11 M4.5 12.5 L6.2 14" />
  ),
  flag: (
    <>
      <path d="M4 14V2.5" />
      <path d="M4 3h7.5l-1.8 2.6L11.5 8.2H4" />
    </>
  ),
  diamond: <path d="M8 2.5 L13.5 8 L8 13.5 L2.5 8 Z" fill="currentColor" stroke="none" />,
  camera: (
    <>
      <rect x="1.8" y="4.5" width="8.4" height="7.5" rx="1.4" />
      <path d="M10.2 7.4 L14.2 5.2 V11.3 L10.2 9.1 Z" fill="currentColor" stroke="none" />
    </>
  ),
  link: (
    <>
      <path d="M8 4.8 V8 M8 8 L4.2 11 M8 8 L11.8 11" />
      <circle cx="8" cy="3.4" r="1.6" />
      <circle cx="3.4" cy="12" r="1.6" />
      <circle cx="12.6" cy="12" r="1.6" />
    </>
  ),
  'ease-in': <path d="M3 13 C8 13 13 8.5 13 3" />,
  'ease-out': <path d="M3 13 C3 7.5 8 3 13 3" />,
  'ease-inout': <path d="M3 13 C7 13 9 3 13 3" />,
  'align-left': (
    <>
      <path d="M2.5 2 V14" />
      <rect x="4.5" y="6" width="7" height="4" rx="0.8" fill="currentColor" stroke="none" />
    </>
  ),
  'align-hcenter': (
    <>
      <path d="M8 2 V14" />
      <rect x="4" y="6" width="8" height="4" rx="0.8" fill="currentColor" stroke="none" />
    </>
  ),
  'align-right': (
    <>
      <path d="M13.5 2 V14" />
      <rect x="4.5" y="6" width="7" height="4" rx="0.8" fill="currentColor" stroke="none" />
    </>
  ),
  'align-top': (
    <>
      <path d="M2 2.5 H14" />
      <rect x="6" y="4.5" width="4" height="7" rx="0.8" fill="currentColor" stroke="none" />
    </>
  ),
  'align-vcenter': (
    <>
      <path d="M2 8 H14" />
      <rect x="6" y="4" width="4" height="8" rx="0.8" fill="currentColor" stroke="none" />
    </>
  ),
  'align-bottom': (
    <>
      <path d="M2 13.5 H14" />
      <rect x="6" y="4.5" width="4" height="7" rx="0.8" fill="currentColor" stroke="none" />
    </>
  ),
  'align-center': (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.4" />
      <path d="M8 5.5 V10.5 M5.5 8 H10.5" />
    </>
  ),
  'spread-x': (
    <>
      <path d="M2 2.5 V13.5 M14 2.5 V13.5" />
      <rect x="4.2" y="5" width="2.6" height="6" rx="0.6" fill="currentColor" stroke="none" />
      <rect x="9.2" y="5" width="2.6" height="6" rx="0.6" fill="currentColor" stroke="none" />
    </>
  ),
  'spread-y': (
    <>
      <path d="M2.5 2 H13.5 M2.5 14 H13.5" />
      <rect x="5" y="4.2" width="6" height="2.6" rx="0.6" fill="currentColor" stroke="none" />
      <rect x="5" y="9.2" width="6" height="2.6" rx="0.6" fill="currentColor" stroke="none" />
    </>
  ),
  'text-left': <path d="M3 4.5 H13 M3 8 H9 M3 11.5 H12" />,
  'text-center': <path d="M3 4.5 H13 M5 8 H11 M3.5 11.5 H12.5" />,
  'text-right': <path d="M3 4.5 H13 M7 8 H13 M4 11.5 H13" />,
  undo: <path d="M6 5 L3 8 L6 11 M3 8 H9.5 A3.5 3.5 0 0 1 9.5 15 H8" transform="translate(0 -1.5)" />,
  redo: <path d="M10 5 L13 8 L10 11 M13 8 H6.5 A3.5 3.5 0 0 0 6.5 15 H8" transform="translate(0 -1.5)" />,
  download: <path d="M8 2.5 V10 M5 7 L8 10 L11 7 M3.5 13 H12.5" />,
  volume: (
    <>
      <path d="M2.5 6 H4.5 L8 3 V13 L4.5 10 H2.5 Z" fill="currentColor" stroke="none" />
      <path d="M10.5 6 A3 3 0 0 1 10.5 10 M12.4 4.3 A5.6 5.6 0 0 1 12.4 11.7" />
    </>
  ),
  'volume-off': (
    <>
      <path d="M2.5 6 H4.5 L8 3 V13 L4.5 10 H2.5 Z" fill="currentColor" stroke="none" />
      <path d="M10.8 6.3 L13.8 9.3 M13.8 6.3 L10.8 9.3" />
    </>
  ),
  minus: <path d="M3.5 8 H12.5" />,
  // знак Nova — та же звезда, что на значке приложения
  nova: <path d="M8 0.6 C8.7 4.6 11.4 7.3 15.4 8 C11.4 8.7 8.7 11.4 8 15.4 C7.3 11.4 4.6 8.7 0.6 8 C4.6 7.3 7.3 4.6 8 0.6 Z" fill="currentColor" stroke="none" />,
  'to-start': <path d="M4 3.5 V12.5 M12 4 L6.5 8 L12 12 Z" />,
  'frame-back': <path d="M10 4 L5.5 8 L10 12" />,
  'frame-next': <path d="M6 4 L10.5 8 L6 12" />,
  plus: <path d="M8 3.5 V12.5 M3.5 8 H12.5" />,
  close: <path d="M4 4 L12 12 M12 4 L4 12" />,
  gear: (
    <>
      <circle cx="8" cy="8" r="3.6" />
      <circle cx="8" cy="8" r="1.4" />
      <path d="M8 1.8 V4.4 M8 11.6 V14.2 M1.8 8 H4.4 M11.6 8 H14.2 M3.6 3.6 L5.4 5.4 M10.6 10.6 L12.4 12.4 M12.4 3.6 L10.6 5.4 M5.4 10.6 L3.6 12.4" />
    </>
  ),
  emoji: <path d="M8 2.3 A5.7 5.7 0 1 0 8 13.7 A5.7 5.7 0 1 0 8 2.3 Z M5.4 9.3 Q8 12 10.6 9.3 M6 6.4 H6.2 M9.8 6.4 H10" />,
  textcut: <path d="M2.5 4.5 H13.5 M2.5 7.5 H13.5 M2.5 10.5 H7 M9.8 9.6 L13.6 13.4 M13.6 9.6 L9.8 13.4" />,
  mic: <path d="M8 2 A2 2 0 0 1 10 4 V7.5 A2 2 0 0 1 6 7.5 V4 A2 2 0 0 1 8 2 Z M3.8 7.5 A4.2 4.2 0 0 0 12.2 7.5 M8 11.7 V14 M5.8 14 H10.2" />,
  aim: <path d="M2.5 5 V2.5 H5 M11 2.5 H13.5 V5 M13.5 11 V13.5 H11 M5 13.5 H2.5 V11 M8 5.6 V10.4 M5.6 8 H10.4" />,
  censor: <path d="M2.5 4.5 H13.5 V11.5 H2.5 Z M2.5 8 H13.5 M6.2 4.5 V11.5 M9.8 4.5 V11.5" />,
  stash: <path d="M4 2.5 H12 A1 1 0 0 1 13 3.5 V13.5 L8 10.5 L3 13.5 V3.5 A1 1 0 0 1 4 2.5 Z" />,
  history: <path d="M2.6 8 A5.4 5.4 0 1 0 4.2 4.2 M2.4 2.6 V4.8 H4.6 M8 5 V8 L10 9.4" />,
  keyboard: <path d="M2 4.5 H14 V11.5 H2 Z M4.2 6.6 H4.8 M6.7 6.6 H7.3 M9.2 6.6 H9.8 M11.7 6.6 H12.3 M5 9.4 H11" />,
  'new-chat': <path d="M3 3.5 H13 V10.5 H7 L4 13 V10.5 H3 Z M8 5.3 V8.7 M6.3 7 H9.7" />,
  // кросс-диссолв: два треугольника, направленные друг к другу
  transition: (
    <>
      <path d="M2 3 L8 8 L2 13 Z" fill="currentColor" stroke="none" />
      <path d="M14 3 L8 8 L14 13 Z" fill="currentColor" stroke="none" />
    </>
  ),
  // вложенная сцена: кадр внутри кадра
  scene: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.4" />
      <rect x="5" y="5.5" width="6" height="5" rx="0.6" />
    </>
  ),
  cube: <path d="M8 1.8 L13.6 4.9 V11.1 L8 14.2 L2.4 11.1 V4.9 Z M2.4 4.9 L8 8 L13.6 4.9 M8 8 V14.2" />,
  // вставить в дорожку: стрелка вниз к линии монтажа
  insert: <path d="M8 2.5 V9 M5.2 6.4 L8 9.2 L10.8 6.4 M2.5 13 H13.5 M2.5 11 V13 M13.5 11 V13" />,
  // разрез: клип, разделённый линией
  freeze: (
    <>
      <rect x="2.5" y="3.5" width="11" height="9" rx="1.5" />
      <path d="M6.5 6.2 V9.8 M9.5 6.2 V9.8" />
    </>
  ),
  razor: <path d="M6 4.5 H3.2 A1 1 0 0 0 2.2 5.5 V10.5 A1 1 0 0 0 3.2 11.5 H6 M10 4.5 H12.8 A1 1 0 0 1 13.8 5.5 V10.5 A1 1 0 0 1 12.8 11.5 H10 M8 2 V14" />,
  'arrow-left': <path d="M13 8 H3 M6.5 4.5 L3 8 L6.5 11.5" />,
  'arrow-right': <path d="M3 8 H13 M9.5 4.5 L13 8 L9.5 11.5" />,
  captions: (
    <>
      <rect x="1.7" y="3" width="12.6" height="10" rx="1.6" />
      <path d="M4.2 10.3 H6.6 M8.4 10.3 H11.8 M4.2 7.7 H8.2" />
    </>
  ),
  library: (
    <>
      <path d="M3 2.8 V13.2 M6 2.8 V13.2" />
      <path d="M8.8 3.4 L11.2 2.8 L13.6 12.6 L11.2 13.2 Z" />
    </>
  ),
  air: (
    <path d="M8 1.8 V14.2 M2.6 4.9 L13.4 11.1 M13.4 4.9 L2.6 11.1 M6.4 2.9 L8 4.4 L9.6 2.9 M6.4 13.1 L8 11.6 L9.6 13.1" />
  ),
  // искра: большая четырёхлучевая и маленькая рядом
  ai: <path d="M6.5 2 C6.9 5.2 7.8 6.1 11 6.5 C7.8 6.9 6.9 7.8 6.5 11 C6.1 7.8 5.2 6.9 2 6.5 C5.2 6.1 6.1 5.2 6.5 2 Z M12 9.5 C12.2 11 12.6 11.4 14 11.6 C12.6 11.8 12.2 12.2 12 13.6 C11.8 12.2 11.4 11.8 10 11.6 C11.4 11.4 11.8 11 12 9.5 Z" />,
  doodle: <path d="M5.2 3.6 C2.4 4.6 1.6 8.6 3.6 11 C5.6 13.4 10.6 13.2 12.8 10.6 C14.8 8.2 13.6 4.2 10.4 3.2 C8.6 2.6 6.4 2.8 4.6 4.2" />,
  folder: <path d="M2 4.2 a1 1 0 0 1 1-1 H6 L7.5 4.8 H13 a1 1 0 0 1 1 1 V12 a1 1 0 0 1-1 1 H3 a1 1 0 0 1-1-1 Z" />,
  music: (
    <>
      <path d="M6 11.8 V3.6 L13 2.4 V10.6" />
      <circle cx="4.3" cy="11.8" r="1.7" />
      <circle cx="11.3" cy="10.6" r="1.7" />
    </>
  ),
  film: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.4" />
      <path d="M5 3 V13 M11 3 V13 M2 6.3 H5 M2 9.7 H5 M11 6.3 H14 M11 9.7 H14" />
    </>
  )
}

export function Icon(props: { name: IconName; size?: number; className?: string }): JSX.Element {
  const s = props.size ?? 15
  return (
    <svg
      className={props.className}
      width={s}
      height={s}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[props.name]}
    </svg>
  )
}
