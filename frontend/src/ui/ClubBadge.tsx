// One badge for every club, everywhere. Real crest when there is one, booker's shape-and-letter when there
// is not. Never a broken image.
import { useState } from 'react'
import { clipPath, clubInitial, shapeFor } from './shapes'

/** Crests are keyed on the Sportradar competitor id the API already returns as homeId / awayId. */
export function crestUrl(teamId: string | null | undefined, size: 'big' | 'medium' | 'small' = 'medium'): string | null {
  const id = String(teamId ?? '').trim().replace(/^sr:competitor:/, '')
  return /^\d+$/.test(id) ? `https://img.sportradar.com/ls/crest/${size}/${id}.png` : null
}

const TONES = ['#0A3B24', '#0B7A43', '#17563A', '#4A2C00', '#7A1712', '#43544B']

function tone(key: string): string {
  let h = 0
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0
  return TONES[h % TONES.length]
}

export function ClubBadge({ name, teamId, size = 44, className = '', roll }: {
  name: string
  teamId?: string | null
  size?: number
  className?: string
  /** Match pages roll the two crests in from their own side. */
  roll?: 'left' | 'right'
}) {
  const src = crestUrl(teamId, size > 64 ? 'big' : 'medium')
  // An unknown id answers 200 with a 43-byte blank rather than 404, so onError never fires: check the size.
  const [failed, setFailed] = useState(false)
  const shape = shapeFor(name || String(teamId ?? ''))
  const style: React.CSSProperties = {
    width: size,
    height: size,
    animation: roll ? `bk-roll-${roll} .7s var(--ease-spring) backwards` : undefined,
  }

  if (src && !failed) {
    return (
      <span className={`inline-grid place-items-center shrink-0 ${className}`} style={style}>
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          className="w-full h-full object-contain"
          onError={() => setFailed(true)}
          onLoad={(e) => { if (e.currentTarget.naturalWidth <= 1) setFailed(true) }}
        />
      </span>
    )
  }
  return (
    <span
      className={`inline-grid place-items-center shrink-0 font-extrabold leading-none text-white ${className}`}
      style={{ ...style, background: tone(name), clipPath: clipPath(shape), fontSize: Math.round(size * 0.4) }}
      aria-hidden="true"
    >
      {clubInitial(name)}
    </span>
  )
}
