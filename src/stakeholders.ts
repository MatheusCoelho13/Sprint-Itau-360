import { zipEntries } from './documents'
import { csv, toActor, type Allowed, type Parsed } from './importer'

/** Zip "Itau360_Planalto_Itau_Stakeholders": lê a aba "Selecionados" da matriz (.xlsx) e a Base_Consolidada_de_Fontes.csv e devolve perfis de ator.
 *  Tudo no navegador. Cada erro diz a aba, a linha e a coluna. As fotos ficam embutidas na planilha e não são importadas. */
export interface ZipParsed extends Parsed { warnings: string[] }

type Row = { n: number; cells: Record<string, string> } // n = número da linha na planilha; cells por letra da coluna

const text = async (read: () => Promise<Uint8Array>) => new TextDecoder().decode(await read())
const xmlDoc = (s: string, nome: string): Document => {
  const d = new DOMParser().parseFromString(s, 'application/xml')
  if (d.querySelector('parsererror')) throw new Error(`"${nome}" está ilegível (XML inválido).`)
  return d
}
const tags = (d: Document | Element, name: string) => Array.from(d.getElementsByTagName('*')).filter(e => e.localName === name)
const colOf = (ref: string) => ref.replace(/\d+/g, '')

function sheetRows(doc: Document, shared: string[]): Row[] {
  return tags(doc, 'row').map(r => ({
    n: Number(r.getAttribute('r')),
    cells: Object.fromEntries(tags(r, 'c').map(c => {
      const t = c.getAttribute('t'), v = tags(c, 'v')[0]?.textContent ?? ''
      const val = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? tags(c, 't').map(x => x.textContent ?? '').join('') : v
      return [colOf(c.getAttribute('r') ?? ''), val.trim()]
    })),
  }))
}

const GROUPS: [RegExp, string][] = [
  [/oposi[cç][aã]o/i, 'Oposição'],
  [/banco central/i, 'Reguladores'],
  [/senado|c[aâ]mara|congresso|presid[eê]ncia nacional|^pt\b|liderança|lideran[cç]a/i, 'Legislativo'],
  [/minist[eé]rio|casa civil|secretaria|vice-presid|assessoria|bndes|petrobras|banco do brasil|caixa/i, 'Executivo'], // estatais ficam no Executivo (controladas pela União)
]
const groupOf = (inst: string) => GROUPS.find(([re]) => re.test(inst))?.[1]
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const httpOk = (u: string) => /^https?:\/\/\S+$/i.test(u)

export async function parseStakeholderZip(file: File, allow: Allowed): Promise<ZipParsed> {
  const out: ZipParsed = { actors: [], analyses: [], errors: [], warnings: [] }
  let entries: ReturnType<typeof zipEntries>
  try { entries = zipEntries(await file.arrayBuffer()) } catch (e) { out.errors.push((e as Error).message); return out }
  const names = [...entries.keys()]
  const find = (re: RegExp) => names.find(n => re.test(n))
  const xlsx = find(/Matriz[^/]*\.xlsx$/i)
  const srcCsv = find(/Base_Consolidada_de_Fontes\.csv$/i)
  if (!xlsx) out.errors.push('Zip sem a matriz: esperado um arquivo "01_Matriz/…xlsx".')
  if (!srcCsv) out.errors.push('Zip sem "04_Evidencias/Base_Consolidada_de_Fontes.csv".')
  if (!xlsx || !srcCsv) return out

  // fontes F001… → { título, data, url }
  const fontes = new Map<string, { label: string; url: string }>()
  csv(await text(entries.get(srcCsv)!)).forEach((r, i) => {
    const id = String(r['ID'] ?? '').trim(), url = String(r['URL'] ?? '').trim()
    if (!id) return void out.errors.push(`${srcCsv.split('/').pop()}, linha ${i + 2}, coluna "ID": vazio.`)
    if (url && !httpOk(url)) out.warnings.push(`${srcCsv.split('/').pop()}, linha ${i + 2} (${id}), coluna "URL": "${url.slice(0, 50)}" não é um link http(s); a fonte foi ignorada.`)
    else fontes.set(id, { label: `${String(r['Título e veículo'] ?? '').trim() || id}${r['Data'] ? ` (${String(r['Data']).trim()})` : ''}`, url })
  })

  // planilha: abas por nome
  let book: ReturnType<typeof zipEntries>
  try {
    const bytes = await entries.get(xlsx)!()
    book = zipEntries(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) // .xlsx também é um zip
    for (const f of ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels']) if (!book.has(f)) throw new Error(`não é uma planilha válida (falta ${f}).`)
  } catch (e) { out.errors.push(`${xlsx.split('/').pop()}: ${(e as Error).message}`); return out }
  const wb = xmlDoc(await text(book.get('xl/workbook.xml')!), 'xl/workbook.xml')
  const rels = Object.fromEntries(tags(xmlDoc(await text(book.get('xl/_rels/workbook.xml.rels')!), 'workbook.xml.rels'), 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]))
  const abas = Object.fromEntries(tags(wb, 'sheet').map(s => [s.getAttribute('name')!, 'xl/' + String(rels[s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ?? ''] ?? '').replace(/^\/?(xl\/)?/, '')]))
  const shared = book.has('xl/sharedStrings.xml') ? tags(xmlDoc(await text(book.get('xl/sharedStrings.xml')!), 'sharedStrings.xml'), 'si').map(si => tags(si, 't').map(t => t.textContent ?? '').join('')) : []
  const aba = async (nome: string): Promise<Row[] | null> => { const p = abas[nome]; const r = p && book.get(p); return r ? sheetRows(xmlDoc(await text(r), p), shared) : null }

  const sel = await aba('Selecionados')
  if (!sel) { out.errors.push(`Matriz sem a aba "Selecionados" (abas encontradas: ${Object.keys(abas).join(', ') || 'nenhuma'}).`); return out }
  const head = sel[0]?.cells ?? {}
  const col = (re: RegExp) => Object.keys(head).find(k => re.test(head[k]))
  const C = { nome: col(/^stakeholder$/i), inst: col(/^institui/i), status: col(/^status/i), prova: col(/^evid[eê]ncia/i), data: col(/^data/i), fontes: col(/^fontes$/i), link: col(/^link da fonte/i) }
  const falta = Object.entries({ Stakeholder: C.nome, 'Instituição de referência': C.inst, 'Evidência de inclusão': C.prova, Fontes: C.fontes }).filter(([, v]) => !v).map(([k]) => `"${k}"`)
  if (falta.length) { out.errors.push(`Aba Selecionados, linha 1: faltam as colunas ${falta.join(', ')}.`); return out }

  const fotos = new Map((await aba('Fotos') ?? []).slice(1).map(r => [norm(r.cells['A'] ?? ''), r.cells['C'] ?? '']))

  for (const r of sel.slice(1)) {
    const c = r.cells, nome = c[C.nome!] ?? ''
    if (!Object.values(c).some(Boolean)) continue // linha em branco
    const where = (_k: string, h: string) => `aba Selecionados, linha ${r.n}, coluna "${h}"`
    const erros: string[] = []
    if (!nome) { out.errors.push(`${where('nome', 'Stakeholder')}: nome vazio.`); continue }
    const inst = c[C.inst!] ?? ''
    const group = groupOf(inst)
    if (!group) erros.push(`${where('inst', 'Instituição de referência')}: não consegui definir o grupo (Executivo, Legislativo, Oposição…) a partir de "${inst}".`)
    if (!c[C.prova!]) erros.push(`${where('prova', 'Evidência de inclusão')}: vazio (vira a biografia do perfil).`)
    const src: { label: string; url: string }[] = []
    const principal = C.link ? c[C.link] : ''
    if (principal) { if (httpOk(principal)) src.push({ label: 'Fonte principal', url: principal }); else erros.push(`${where('link', 'Link da fonte principal')}: "${principal.slice(0, 50)}" não é um link http(s).`) }
    for (const id of (c[C.fontes!] ?? '').split(/[,;\s]+/).filter(Boolean)) {
      const f = fontes.get(id)
      if (!f) erros.push(`${where('fontes', 'Fontes')}: ${id} não existe na Base_Consolidada_de_Fontes.csv.`)
      else if (f.url && f.url !== principal) src.push(f)
    }
    if (erros.length) { out.errors.push(...erros.map(e => `${nome}: ${e}`)); continue }
    const dataFonte = C.data ? c[C.data] : ''
    const credito = fotos.get(norm(nome))
    const a = toActor({
      name: nome, role: `${inst}${c[C.status!] ? ' · ' + c[C.status!] : ''}`, group, status: 'Em verificação', // nunca presume "Confirmado"
      bio: c[C.prova!], relevance: c[C.status!] ?? '', date: `Corte editorial 27/11/2026${dataFonte ? ` · fonte principal de ${dataFonte}` : ''}`,
      photoCredit: credito ? credito + ' (foto não importada)' : '', sourceDetails: src,
    }, r.n, allow, out.errors, 'Aba Selecionados, linha')
    if (a) out.actors.push(a)
  }
  if (out.actors.length) out.warnings.push('Status: todos entram como "Em verificação"; confira e mude para "Confirmado" depois de revisar. Fotos não foram importadas (estão embutidas na planilha): cole a URL de cada foto no perfil.')
  return out
}
