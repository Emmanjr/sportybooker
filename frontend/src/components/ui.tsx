import { useEffect, useState, type ReactNode } from 'react'
import type { JobProgress } from '../lib/api'
import type { StoredForm } from '../lib/forms'
import { POPULAR_LEAGUES, useOptions } from '../lib/options'
import { useToast } from '../lib/toast'
import { Skeleton } from './fx'

export function Stat({ k, v, s, vClass = '' }: { k: ReactNode; v: ReactNode; s?: ReactNode; vClass?: string }) {
  return (
    <div className="panel stat">
      <div className="k">{k}</div>
      <div className={`v ${vClass}`}>{v}</div>
      {s != null && <div className="s">{s}</div>}
    </div>
  )
}

export type MsgTone = 'warn' | 'err' | 'note' | 'ok'
export const Msg = ({ tone, children }: { tone: MsgTone; children: ReactNode }) => <div className={`msg ${tone}`}>{children}</div>

export const Empty = ({ title, children }: { title?: string; children?: ReactNode }) => (
  <div className="panel empty">
    {title && <h2>{title}</h2>}
    {children}
  </div>
)

export const Spinner = () => <span className="spinner" />

export function Progress({ p }: { p: JobProgress | string }) {
  // The server reports elapsed time on each poll; tick locally in between so the clock never looks stuck.
  const base = typeof p === 'string' ? 0 : p.elapsed
  const [extra, setExtra] = useState(0)
  useEffect(() => {
    setExtra(0)
    const t = setInterval(() => setExtra((x) => x + 1), 1000)
    return () => clearInterval(t)
  }, [base])
  if (typeof p === 'string')
    return <><div className="panel progress"><div className="progress-h"><Spinner /><b>{p}</b></div></div><Skeleton rows={3} /></>
  const log = p.log
  return (
    <>
    <div className="panel progress">
      <div className="progress-h">
        <Spinner />
        <b>{p.title}</b>
        <span className="elapsed">{Math.round(base + extra)}s</span>
      </div>
      <div className="progress-bar"><i /></div>
      {!!log.length && (
        <ol>{log.map((l, i) => <li key={i} className={i === log.length - 1 ? 'now' : ''}>{l}</li>)}</ol>
      )}
      <p className="hint">This keeps running if you switch tabs.</p>
    </div>
    <Skeleton />
    </>
  )
}

export function FormLetters({ form }: { form?: string }) {
  if (!form) return <>–</>
  return <>{[...form].map((ch, i) => <b key={i} className={ch}>{ch}</b>)}</>
}

export function CopyButton({ text, label, className }: { text: string; label?: string; className?: string }) {
  const toast = useToast()
  return (
    <button
      type="button"
      className={className}
      title="Copy to clipboard"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          toast(<>Copied <b>{text}</b></>)
        } catch {
          toast("Couldn't copy: your browser blocked the clipboard.", 'err')
        }
      }}
    >
      {label ?? text}
    </button>
  )
}

/** Quick-fill buttons for a numeric field (common odds targets). */
export function Presets({ form, name, values, suffix = '' }: { form: StoredForm; name: string; values: string[]; suffix?: string }) {
  return (
    <div className="presets">
      {values.map((v) => (
        <button key={v} type="button" className={`chip${String(form.values[name]) === v ? ' on' : ''}`}
          onClick={() => form.set(name, String(form.values[name]) === v ? '' : v)}>{v}{suffix}</button>
      ))}
    </div>
  )
}

/** Bookmaker's chance as a bar, with the model's chance as a marker on it. */
export function ProbBar({ book, model }: { book: number | null; model: number | null }) {
  if (book == null) return <span className="sub">–</span>
  const up = model != null && model >= book
  return (
    <span className="probbar" title={`Bookmaker ${Math.round(book * 100)}%${model != null ? ` · model ${Math.round(model * 100)}%` : ''}`}>
      <i style={{ width: `${book * 100}%` }} />
      {model != null && <b className={up ? 'up' : 'down'} style={{ left: `${model * 100}%` }} />}
    </span>
  )
}

/** A button that shows a spinner and stays disabled while its async action runs. */
export function AsyncButton({
  onClick, busyLabel, className, children, title, disabled,
}: { onClick: () => Promise<unknown>; busyLabel: string; className?: string; children: ReactNode; title?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className={className}
      title={title}
      disabled={busy || disabled}
      onClick={async () => {
        setBusy(true)
        try { await onClick() } finally { setBusy(false) }
      }}
    >
      {busy ? <><Spinner />{busyLabel}</> : children}
    </button>
  )
}

// ------------------------------------------------------------------ form fields bound to a StoredForm

interface FieldProps {
  form: StoredForm
  name: string
  label: ReactNode
  type?: 'text' | 'number' | 'date'
  placeholder?: string
  step?: string
  min?: string
  max?: string
  required?: boolean
  style?: React.CSSProperties
  inputStyle?: React.CSSProperties
}

export function Field({ form, name, label, type = 'text', style, inputStyle, ...rest }: FieldProps) {
  return (
    <label style={style}>
      {label}{' '}
      <input name={name} type={type} value={String(form.values[name] ?? '')} style={inputStyle}
        onChange={(e) => form.set(name, e.target.value)} {...rest} />
    </label>
  )
}

export function Check({ form, name, label }: { form: StoredForm; name: string; label: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" name={name} checked={!!form.values[name]} onChange={(e) => form.set(name, e.target.checked)} />
      {' '}{label}
    </label>
  )
}

export function Select({ form, name, label, options, style }: {
  form: StoredForm; name: string; label: ReactNode; options: [string, string][]; style?: React.CSSProperties
}) {
  return (
    <label style={style}>
      {label}{' '}
      <select name={name} value={String(form.values[name] ?? '')} onChange={(e) => form.set(name, e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  )
}

const cap = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase())

export function SportSelect({ form }: { form: StoredForm }) {
  const { options } = useOptions()
  return <Select form={form} name="sport" label="Sport" options={(options?.sports ?? [{ id: '', name: 'football' }]).map((s) => [s.name, cap(s.name)])} />
}

export function RegionSelect({ form, style }: { form: StoredForm; style?: React.CSSProperties }) {
  const { options } = useOptions()
  return <Select form={form} name="region" label="Country site" style={style} options={(options?.regions ?? ['ng']).map((r) => [r, r.toUpperCase()])} />
}

export function TierSelect({ form, blank = 'default' }: { form: StoredForm; blank?: string }) {
  const { options } = useOptions()
  return <Select form={form} name="tier" label="Tier" options={[['', blank], ...(options?.tiers ?? []).map((t): [string, string] => [t, t])]} />
}

export function StrategySelect({ form }: { form: StoredForm }) {
  const { options } = useOptions()
  return <Select form={form} name="strategy" label="Strategy" options={[['', 'default'], ...(options?.strategies ?? []).map((t): [string, string] => [t, t])]} />
}

/** Quick-add chips for popular leagues. `replace` sets the field instead of appending (Tables tab). */
export function LeagueChips({ form, replace = false }: { form: StoredForm; replace?: boolean }) {
  const { options } = useOptions()
  const popular = POPULAR_LEAGUES.filter((a) => options?.leagueAliases.includes(a))
  return (
    <div className="chips">
      {popular.map((a) => (
        <button key={a} type="button" className="chip" onClick={() => form.set('league', replace ? a : addLeague(String(form.values.league ?? ''), a))}>
          {a}
        </button>
      ))}
    </div>
  )
}

export function addLeague(current: string, league: string): string {
  const cur = current.split(',').map((s) => s.trim()).filter(Boolean)
  const v = league.toLowerCase()
  if (!cur.includes(v)) cur.push(v)
  return cur.join(', ')
}
