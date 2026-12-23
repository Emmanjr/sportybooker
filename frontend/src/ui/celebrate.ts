// A burst of booker's colours when something lands. Fire and forget, DOM only, and it does nothing at all
// when the device or Settings asks for less movement.
const COLORS = ['#D6F74C', '#0B7A43', '#C4F2D2', '#FFE3B0', '#17563A', '#2EA568']

const reduced = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.reduceMotion === 'true')

export function celebrate(x = window.innerWidth / 2, y = window.innerHeight / 3) {
  if (reduced()) return
  const box = document.createElement('div')
  box.className = 'bk-confetti'
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i')
    const angle = Math.random() * Math.PI * 2
    const dist = 120 + Math.random() * 220
    p.style.left = `${x}px`
    p.style.top = `${y}px`
    p.style.background = COLORS[i % COLORS.length]
    p.style.setProperty('--dx', `${Math.cos(angle) * dist}px`)
    p.style.setProperty('--dy', `${Math.sin(angle) * dist - 120}px`)
    p.style.setProperty('--r', `${Math.random() * 720 - 360}deg`)
    p.style.animationDelay = `${Math.random() * 80}ms`
    box.appendChild(p)
  }
  document.body.appendChild(box)
  setTimeout(() => box.remove(), 1600)
}
