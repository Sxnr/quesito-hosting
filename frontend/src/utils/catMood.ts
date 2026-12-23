// =========================================================
// Ánimo del Quesi-Cat según la hora y las fechas del año
// (funciones puras, sin React)
// =========================================================

export type Wear = 'none' | 'tophat' | 'crown' | 'bow' | 'glasses' | 'scarf' | 'flower' | 'santa' | 'party' | 'witch' | 'heart'

export const WEAR_LABEL: Record<Wear, string> = {
  none: 'Nada', tophat: 'Sombrero de copa', crown: 'Corona', bow: 'Moño', glasses: 'Lentes', scarf: 'Bufanda',
  flower: 'Flor', santa: 'Gorro navideño', party: 'Gorro de fiesta', witch: 'Sombrero de bruja', heart: 'Corazón',
}
/** Los que se pueden elegir a mano (en orden) */
export const WEARABLE: Wear[] = ['tophat', 'crown', 'bow', 'glasses', 'scarf', 'flower', 'santa', 'party', 'witch']

export interface Season { id: string; wear: Wear; title: string; text: string }

/** Fecha especial de hoy (o null) */
export function seasonOf(d: Date): Season | null {
  const m = d.getMonth() + 1, day = d.getDate()
  if (m === 12 && (day === 24 || day === 25)) return { id: 'xmas', wear: 'santa', title: '¡Feliz Navidad!', text: 'Ho, ho, miau 🎄' }
  if (m === 12 && day >= 18 && day <= 23) return { id: 'xmas-soon', wear: 'santa', title: 'Se viene la Navidad', text: `Faltan ${24 - day} día${24 - day === 1 ? '' : 's'} 🎁` }
  if ((m === 12 && day === 31) || (m === 1 && day === 1)) return { id: 'newyear', wear: 'party', title: '¡Feliz Año Nuevo!', text: 'Que los servidores no se caigan este año 🎉' }
  if (m === 10 && day === 31) return { id: 'halloween', wear: 'witch', title: 'Noche de brujas', text: '¿Dulce o reinicio? 🎃' }
  if (m === 2 && day === 14) return { id: 'valentine', wear: 'heart', title: 'Día del cariño', text: 'Quiero mucho a tus servidores 💛' }
  if (m === 9 && day >= 17 && day <= 19) return { id: 'patrias', wear: 'party', title: '¡Felices Fiestas Patrias!', text: 'Un pie de cueca y a jugar 🪁' }
  if (m === 4 && day === 1) return { id: 'april', wear: 'glasses', title: 'Modo incógnito', text: 'Nadie me reconoce 🕶️' }
  return null
}

export type DayPart = 'late' | 'morning' | 'afternoon' | 'evening'
export function dayPart(d: Date): DayPart {
  const h = d.getHours()
  if (h < 6) return 'late'
  if (h < 12) return 'morning'
  if (h < 20) return 'afternoon'
  return 'evening'
}
export const GREETING: Record<DayPart, string> = {
  late: 'Zzz… es tarde, ¿no duermes?', morning: 'Buenos días ☀️', afternoon: 'Buenas tardes', evening: 'Buenas noches 🌙',
}

/** Frases al hacerle cariño (clic) */
export const PET_LINES = [
  'Prrr… 💛', '¡Miau!', 'Sigo vigilando, tranquilo', '¿Me das una galleta de pescado?', 'Los servidores están en buenas patas',
  'Me gusta cuando juegan', 'Ronroneo de mantenimiento', '¿Otra vez tú? Prrr',
]

/** Secuencia del código Konami */
export const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']

/** Avanza el progreso del código; devuelve el nuevo índice (KONAMI.length = completo) */
export function konamiStep(progress: number, key: string): number {
  const k = key.length === 1 ? key.toLowerCase() : key
  if (k === KONAMI[progress]) return progress + 1
  return k === KONAMI[0] ? (progress === 2 ? 2 : 1) : 0
}
