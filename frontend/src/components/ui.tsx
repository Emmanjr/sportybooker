import { useState, type ReactNode } from 'react'
import type { JobProgress } from '../lib/api'
import type { StoredForm } from '../lib/forms'
import { POPULAR_LEAGUES, useOptions } from '../lib/options'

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
  if (typeof p === 'string')
    return <div className="panel progress"><Spinner />{p}</div>
  return (
    <div className="panel progress">
      <Spinner />
      <b>{p.title}</b>
      <span className="sub"> · {Math.round(p.elapsed)}s</span>
      <ol>{p.log.map((l, i) => <li key={i}>{l}</li>)}</ol>
    </div>
  )
}

export function FormLetters({ form }: { form?: string }) {
  if (!form) return <>–</>
  return <>{[...form].map((ch, i) => <b key={i} className={ch}>{ch}</b>)}</>
}

export function CopyButton({ text, label, className }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      className={className}
      title="Copy"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setDone(true)
        } catch { /* clipboard blocked: nothing to do */ }
      }}
    >
      {done ? 'Copied' : (label ?? text)}
    </button>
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
