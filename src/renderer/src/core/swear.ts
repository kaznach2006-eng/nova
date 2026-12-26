// Мат со звёздочкой: «п*здец» читается, но площадки не режут охват за текст на экране.
// Корни ищем от начала слова с приставками, иначе пострадали бы «страхуем», «употреблять», «требует».
const ROOTS = [
  /^(?:на|по|о|ни|а|до|за|от|при|пере|одно)?(ху[йеёяюи])/i,
  /(п[ие]зд|пзд)/i,
  /^(?:на|за|по|вы|у|до|от|раз|рас|с[ъь]|под[ъь]|об[ъь]|в[ъь]|из[ъь]|пере|при|про|недо|долбо|зл?о)?([её]б[аеиоулнёыш]?)/i,
  /^(?:вы)?(бля)(?!х)/i,
  /^(сук)(?=[аиуео])/i,
  /^(муда[кч]|мудил|мудо)/i,
  /^(п[ие]д[оа]?р)/i,
  /^(г[ао]ндон)/i,
  /(залуп)/i,
  /^(?:mother)?(fuck)/i,
  /^(?:bull)?(shit)/i,
  /^(bitch)/i
]
const VOWEL = /[аеёиоуыэюяaeiou]/i

export function hideSwear(word: string): string {
  const lead = /^[^\p{L}]*/u.exec(word)?.[0].length ?? 0
  const body = word.slice(lead)
  for (const re of ROOTS) {
    const m = re.exec(body)
    if (!m) continue
    const at = m.index + m[0].length - m[1].length
    const inner = m[1].slice(1).search(VOWEL)
    const i = lead + at + (inner < 0 ? 0 : inner + 1)
    return word.slice(0, i) + '*' + word.slice(i + 1)
  }
  return word
}
