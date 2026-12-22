// =========================================================
// Consola SQL: editor, resultados en tabla, tablas de la base,
// historial con favoritos, y exportar/importar .sql
// =========================================================

import { useCallback, useEffect, useRef, useState } from 'react'
import { isAxiosError } from 'axios'
import {
  listSchemas, createSchema, listTables, runSql, sqlHistory, starSql, clearSqlHistory, exportSql, importSql,
  type DBInstance, type SqlResult, type SqlResultSet, type SqlHistoryItem,
} from '../../services/databases'
import { getApiError } from '../../services/api'
import { toast } from '../Toast'

const EXAMPLES: Record<string, { label: string; sql: string }[]> = {
  postgresql: [
    { label: 'Tablas', sql: "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public';" },
    { label: 'Tamaño', sql: 'SELECT pg_size_pretty(pg_database_size(current_database())) AS tamaño;' },
    { label: 'Conexiones', sql: 'SELECT pid, state, query FROM pg_stat_activity WHERE datname = current_database();' },
  ],
  mysql: [
    { label: 'Tablas', sql: 'SHOW TABLES;' },
    { label: 'Tamaño', sql: 'SELECT table_name, round((data_length + index_length) / 1024) AS kb FROM information_schema.tables WHERE table_schema = DATABASE();' },
    { label: 'Conexiones', sql: 'SHOW PROCESSLIST;' },
  ],
}

function toCsv(r: SqlResultSet): string {
  const esc = (v: string | null) => v === null ? '' : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
  return [r.columns.map(esc).join(','), ...r.rows.map(row => row.map(esc).join(','))].join('\n')
}

function quoteIdent(engine: string, name: string): string {
  return name.split('.').map(p => engine === 'postgresql' ? (/^[a-z_][a-z0-9_]*$/.test(p) ? p : `"${p}"`) : `\`${p}\``).join('.')
}

function when(iso: string): string {
  const d = new Date(iso)
  const today = new Date().toDateString() === d.toDateString()
  return today ? d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('es-CL', { day: '2-digit', month: 'short' })
}

function ResultTable({ r, index }: { r: SqlResultSet; index: number }) {
  const has = r.columns.length > 0
  const copy = () => navigator.clipboard?.writeText(toCsv(r)).then(() => toast.success('Copiado como CSV'), () => {})
  const download = () => {
    const url = URL.createObjectURL(new Blob([toCsv(r)], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a'); a.href = url; a.download = `resultado-${index + 1}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  return (
    <div className="sq-result">
      <div className="sq-result-head">
        <span className="sq-cmd">{r.command}</span>
        <span>
          {has ? `${r.rowCount ?? r.rows.length} fila${(r.rowCount ?? r.rows.length) === 1 ? '' : 's'}`
            : r.rowCount !== null ? `${r.rowCount} fila${r.rowCount === 1 ? '' : 's'} afectada${r.rowCount === 1 ? '' : 's'}` : 'Listo'}
          {r.truncated && ` · se muestran las primeras ${r.rows.length}`}
        </span>
        {has && r.rows.length > 0 && (
          <span className="sq-result-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={copy}>Copiar</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={download}>CSV</button>
          </span>
        )}
      </div>
      {has && (
        r.rows.length === 0 ? <p className="sq-empty">Sin filas.</p> : (
          <div className="sq-table-wrap" tabIndex={0} role="region" aria-label={`Resultado ${index + 1}`}>
            <table className="sq-table">
              <thead><tr><th className="sq-n">#</th>{r.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
              <tbody>
                {r.rows.map((row, i) => (
                  <tr key={i}>
                    <td className="sq-n">{i + 1}</td>
                    {row.map((v, j) => <td key={j} className={v === null ? 'is-null' : undefined} title={v && v.length > 60 ? v : undefined}>{v === null ? 'NULL' : v}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  )
}

export default function SqlConsole({ db }: { db: DBInstance }) {
  const online = db.status === 'online'
  const [schemas, setSchemas] = useState<string[]>([])
  const [database, setDatabase] = useState<string | null>(null)
  const [tables, setTables] = useState<{ name: string; columns: string[] }[] | null>(null)
  const [openTable, setOpenTable] = useState<string | null>(null)
  const [sql, setSql] = useState('')
  const [readOnly, setReadOnly] = useState(false)
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<SqlResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<SqlHistoryItem[]>([])
  const [hq, setHq] = useState('')
  const [onlyStar, setOnlyStar] = useState(false)
  const [importing, setImporting] = useState<number | null>(null)
  const [exporting, setExporting] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const loadHistory = useCallback(() => {
    sqlHistory(db.id, hq, onlyStar).then(setHistory).catch(() => {})
  }, [db.id, hq, onlyStar])

  useEffect(() => { const t = setTimeout(loadHistory, 250); return () => clearTimeout(t) }, [loadHistory])

  useEffect(() => {
    if (!online) return
    listSchemas(db.id).then(s => {
      setSchemas(s.databases)
      setDatabase(cur => cur ?? s.default ?? s.databases.find(d => !/^(information_schema|mysql|performance_schema|sys)$/.test(d)) ?? null)
    }).catch(e => toast.error(getApiError(e, 'No se pudieron leer las bases')))
  }, [db.id, online])

  const loadTables = useCallback(() => {
    if (!online) return
    setTables(null)
    listTables(db.id, database).then(setTables).catch(() => setTables([]))
  }, [db.id, database, online])
  useEffect(() => { loadTables() }, [loadTables])

  const run = async (confirm = false) => {
    const text = sql.trim()
    if (!text || running) return
    setRunning(true); setError(null)
    try {
      const r = await runSql(db.id, { sql: text, database, readOnly, confirm })
      setResult(r)
      if (/\b(create|drop|alter)\b/i.test(text)) loadTables()
    } catch (e) {
      if (isAxiosError(e) && e.response?.status === 428) {
        setRunning(false)
        if (window.confirm(`${getApiError(e, '')}\n\nSe ejecutará en «${database ?? 'la base por defecto'}».`)) return run(true)
        return
      }
      setResult(null); setError(getApiError(e, 'La consulta falló'))
    } finally {
      setRunning(false); loadHistory()
    }
  }

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run() }
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault()
      const el = e.currentTarget; const s = el.selectionStart; const end = el.selectionEnd
      const next = sql.slice(0, s) + '  ' + sql.slice(end)
      setSql(next); requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = s + 2 })
    }
  }

  const insert = (text: string) => {
    setSql(text)
    requestAnimationFrame(() => editor.current?.focus())
  }

  const newSchema = async () => {
    const name = window.prompt('Nombre de la base nueva (letras, números y _):')?.trim()
    if (!name) return
    try {
      await createSchema(db.id, name)
      toast.success(`Base «${name}» creada`)
      const s = await listSchemas(db.id); setSchemas(s.databases); setDatabase(name)
    } catch (e) { toast.error(getApiError(e, 'No se pudo crear')) }
  }

  const doExport = async () => {
    setExporting(true)
    try { await exportSql(db.id, database); toast.success('Exportación descargada') }
    catch (e) {
      let msg = 'No se pudo exportar'
      if (isAxiosError(e) && e.response?.data instanceof Blob) {
        try { msg = JSON.parse(await e.response.data.text()).message ?? msg } catch { /* no era JSON */ }
      }
      toast.error(msg)
    } finally { setExporting(false) }
  }

  const doImport = async (file: File | undefined) => {
    if (!file) return
    if (!window.confirm(`¿Importar «${file.name}» en «${database ?? 'la base por defecto'}»? Si el archivo trae DROP/CREATE, reemplaza lo que haya.`)) return
    setImporting(0)
    try { const r = await importSql(db.id, database, file, setImporting); toast.success(r.message); loadTables() }
    catch (e) { toast.error(getApiError(e, 'No se pudo importar')) }
    finally { setImporting(null); if (fileRef.current) fileRef.current.value = '' }
  }

  const toggleStar = async (h: SqlHistoryItem) => {
    await starSql(db.id, h.id, !h.starred).catch(() => {}); loadHistory()
  }

  const clearAll = async () => {
    if (!window.confirm('¿Borrar el historial? Las consultas con ★ se quedan.')) return
    await clearSqlHistory(db.id).catch(() => {}); loadHistory()
  }

  if (!online) {
    return (
      <div className="card sq-off">
        <strong>La base está apagada.</strong>
        <span>Enciéndela para usar la consola, importar o exportar.</span>
      </div>
    )
  }

  const examples = EXAMPLES[db.engine === 'postgresql' ? 'postgresql' : 'mysql']

  return (
    <div className="sq">
      {/* ── Barra ── */}
      <div className="sq-bar">
        <label className="sq-db">
          <span>Base</span>
          <select className="input" value={database ?? ''} onChange={e => setDatabase(e.target.value || null)}>
            {schemas.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={newSchema}>+ Base nueva</button>
        <span className="sq-spacer" />
        <button type="button" className="btn btn-ghost btn-sm" disabled={exporting} onClick={doExport}>
          {exporting ? 'Exportando…' : '⬇ Exportar .sql'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={importing !== null} onClick={() => fileRef.current?.click()}>
          {importing !== null ? `Importando… ${importing < 100 ? `${importing}%` : ''}` : '⬆ Importar .sql'}
        </button>
        <input ref={fileRef} type="file" accept=".sql,.gz,application/sql" hidden onChange={e => doImport(e.target.files?.[0])} />
      </div>

      <div className="sq-main">
        {/* ── Tablas ── */}
        <aside className="sq-side card">
          <div className="sq-side-head">
            <strong>Tablas</strong>
            <button type="button" className="sq-link" onClick={loadTables} aria-label="Recargar tablas">↻</button>
          </div>
          {tables === null ? <div className="skeleton" style={{ height: 80 }} /> : tables.length === 0 ? (
            <p className="sq-hint">Esta base todavía no tiene tablas.</p>
          ) : (
            <ul className="sq-tables">
              {tables.map(t => (
                <li key={t.name}>
                  <div className="sq-tbl">
                    <button type="button" className="sq-tbl-name" aria-expanded={openTable === t.name}
                      onClick={() => setOpenTable(openTable === t.name ? null : t.name)}>
                      <span aria-hidden>{openTable === t.name ? '▾' : '▸'}</span> {t.name}
                    </button>
                    <button type="button" className="sq-link" title="Ver las primeras 100 filas"
                      onClick={() => insert(`SELECT * FROM ${quoteIdent(db.engine, t.name)} LIMIT 100;`)}>ver</button>
                  </div>
                  {openTable === t.name && (
                    <ul className="sq-cols">{t.columns.map(c => <li key={c}>{c}</li>)}</ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </aside>

        {/* ── Editor y resultados ── */}
        <section className="sq-work">
          <div className="sq-editor card">
            <textarea ref={editor} className="sq-input" value={sql} spellCheck={false} aria-label="Consulta SQL"
              placeholder={'Escribe tu consulta…\nCtrl + Enter para ejecutar'}
              onChange={e => setSql(e.target.value)} onKeyDown={onKey} rows={7} />
            <div className="sq-editor-foot">
              <label className="sq-ro" title="Nada se puede modificar: ideal para mirar sin miedo">
                <input type="checkbox" checked={readOnly} onChange={e => setReadOnly(e.target.checked)} /> Solo lectura
              </label>
              <span className="sq-examples">
                {examples.map(x => (
                  <button key={x.label} type="button" className="br-kind" onClick={() => insert(x.sql)} title={x.sql}>
                    {x.label}
                  </button>
                ))}
              </span>
              <button type="button" className="btn btn-primary btn-sm" disabled={running || !sql.trim()} onClick={() => run()}>
                {running ? 'Ejecutando…' : 'Ejecutar'}
              </button>
            </div>
          </div>

          {error && <pre className="sq-error" role="alert">{error}</pre>}
          {result && (
            <div className="sq-results" aria-live="polite">
              <p className="sq-meta">{result.results.length} resultado{result.results.length === 1 ? '' : 's'} · {result.durationMs} ms</p>
              {result.results.map((r, i) => <ResultTable key={i} r={r} index={i} />)}
            </div>
          )}
        </section>
      </div>

      {/* ── Historial ── */}
      <section className="card sq-history">
        <div className="sq-history-head">
          <strong>Historial</strong>
          <input className="input" placeholder="Buscar en el historial…" value={hq} onChange={e => setHq(e.target.value)} />
          <label className="sq-ro"><input type="checkbox" checked={onlyStar} onChange={e => setOnlyStar(e.target.checked)} /> Solo ★</label>
          {history.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={clearAll}>Limpiar</button>}
        </div>
        {history.length === 0 ? <p className="sq-hint">Aquí aparecen las consultas que ejecutes. Marca con ★ las que uses seguido.</p> : (
          <ul className="sq-hist">
            {history.map(h => (
              <li key={h.id} className={h.ok ? '' : 'is-bad'}>
                <button type="button" className={`sq-star${h.starred ? ' on' : ''}`} onClick={() => toggleStar(h)}
                  aria-label={h.starred ? 'Quitar de favoritas' : 'Marcar como favorita'} aria-pressed={h.starred}>★</button>
                <button type="button" className="sq-hist-sql" onClick={() => { insert(h.sql); if (h.database) setDatabase(h.database) }} title="Cargar en el editor">
                  <code>{h.sql.length > 220 ? h.sql.slice(0, 220) + '…' : h.sql}</code>
                  <small>
                    {h.ok ? `✓ ${h.rows ?? 0} filas · ${h.duration_ms ?? 0} ms` : `✗ ${(h.error ?? '').split('\n')[0].slice(0, 90)}`}
                    {h.database ? ` · ${h.database}` : ''} · {h.username ?? '—'} · {when(h.created_at)}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
