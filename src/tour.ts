import { getContent } from './store'
import { esc } from './ui'
import type { Rec } from './content'

// Tour guiado: escurece a página, destaca o elemento real de cada passo e leva a Uly junto.
// Passos editáveis (Área editorial → Guia): título, texto, tela e seletor CSS do elemento destacado.
type Nav = (view: never) => void
let layer: HTMLElement | null = null
let steps: Rec[] = []
let at = 0
let navFn: Nav
let lastFocus: HTMLElement | null = null

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const find = (sel?: string): HTMLElement | null => {
  if (!sel) return null
  try { const e = document.querySelector<HTMLElement>(sel); return e && e.getClientRects().length ? e : null } catch { return null } // seletor inválido: passo sem destaque
}

function place(): void {
  if (!layer) return
  const s = steps[at], target = find(s.sel), spot = layer.querySelector<HTMLElement>('.tour-spot')!, dim = layer.querySelector<HTMLElement>('.tour-dim')!, pop = layer.querySelector<HTMLElement>('.tour-pop')!
  const vw = innerWidth, vh = innerHeight, pad = 8, m = 14
  if (!target) { // sem alvo: cartão no centro, sem recorte
    spot.style.cssText = 'opacity:0'; dim.style.clipPath = 'none'
    pop.style.left = Math.max(m, (vw - pop.offsetWidth) / 2) + 'px'; pop.style.top = Math.max(m, (vh - pop.offsetHeight) / 2) + 'px'
    return
  }
  const r = target.getBoundingClientRect()
  const x = Math.max(4, r.left - pad), y = Math.max(4, r.top - pad)
  const w = Math.min(vw - 8 - x, r.width + pad * 2), h = Math.min(vh - 8 - y, r.height + pad * 2)
  spot.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`
  dim.style.clipPath = `polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,${x}px ${y}px,${x}px ${y + h}px,${x + w}px ${y + h}px,${x + w}px ${y}px,${x}px ${y}px,0 0)` // tela toda menos o recorte
  const pw = pop.offsetWidth, ph = pop.offsetHeight
  const below = vh - (y + h) - m, above = y - m
  let top = below >= ph ? y + h + m : above >= ph ? y - ph - m : Math.max(m, vh - ph - m) // sem espaço: encosta embaixo
  if (below < ph && above < ph) top = below >= above ? Math.min(y + h + m, vh - ph - m) : Math.max(m, y - ph - m)
  pop.style.top = Math.max(m, top) + 'px'
  pop.style.left = Math.min(Math.max(m, x + w / 2 - pw / 2), vw - pw - m) + 'px'
}

function show(i: number): void {
  if (!layer) return
  at = Math.max(0, Math.min(steps.length - 1, i))
  const s = steps[at], last = at === steps.length - 1
  if (s.go) navFn(s.go as never)
  const pop = layer.querySelector<HTMLElement>('.tour-pop')!
  pop.innerHTML = `<div class="tp-top"><span class="tp-count">Passo ${at + 1} de ${steps.length}</span><button class="tp-skip" type="button" data-tour-do="end">Pular tour</button></div>
    <div class="tp-bar" aria-hidden="true"><i style="width:${((at + 1) / steps.length) * 100}%"></i></div>
    <div class="tp-body"><div><h3 id="tpTitle">${esc(s.title)}</h3><p>${esc(s.text)}</p></div><img src="${import.meta.env.BASE_URL}uly/${['apresentando', 'feliz', 'analisando'][at % 3]}.png" alt="" width="72" height="72"></div>
    <div class="tp-actions"><button class="btn secondary" type="button" data-tour-do="prev"${at === 0 ? ' disabled' : ''}>Voltar</button><button class="btn orange" type="button" data-tour-do="${last ? 'end' : 'next'}">${last ? 'Concluir' : 'Avançar'}</button></div>`
  const target = find(s.sel)
  target?.scrollIntoView({ block: 'center', behavior: 'auto' })
  if (!target) scrollTo({ top: 0, behavior: 'auto' })
  place()
  requestAnimationFrame(() => { place(); pop.querySelector<HTMLElement>('.btn.orange')?.focus({ preventScroll: true }) })
}

function end(): void {
  layer?.remove(); layer = null
  removeEventListener('resize', place); removeEventListener('scroll', place, true); removeEventListener('keydown', key, true)
  document.body.classList.remove('touring')
  lastFocus?.focus?.({ preventScroll: true })
}
function key(e: KeyboardEvent): void {
  if (e.key === 'Escape') { e.preventDefault(); end() }
  else if (e.key === 'ArrowRight') { e.preventDefault(); show(at + 1) }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); show(at - 1) }
  else if (e.key === 'Tab') { // mantém o foco dentro do cartão
    const b = [...layer!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    if (!b.length) return
    const i = b.indexOf(document.activeElement as HTMLButtonElement)
    e.preventDefault(); b[(i + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus()
  }
}

/** Inicia o tour no passo `from`. `nav` é a navegação do site (evita import circular com main.ts). */
export function startTour(nav: Nav, from = 0): void {
  steps = getContent<Rec>('passo')
  if (!steps.length) return
  navFn = nav
  if (layer) end()
  lastFocus = document.activeElement as HTMLElement | null
  layer = document.createElement('div')
  layer.className = 'tour-layer' + (reduce() ? ' still' : '')
  layer.innerHTML = '<div class="tour-dim"></div><div class="tour-spot"></div><div class="tour-pop" role="dialog" aria-modal="true" aria-labelledby="tpTitle" aria-live="polite"></div>'
  layer.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tour-do]')
    if (!b) return
    const d = b.dataset.tourDo
    if (d === 'next') show(at + 1); else if (d === 'prev') show(at - 1); else end()
  })
  document.body.append(layer)
  document.body.classList.add('touring')
  addEventListener('resize', place); addEventListener('scroll', place, true); addEventListener('keydown', key, true)
  show(from)
}
