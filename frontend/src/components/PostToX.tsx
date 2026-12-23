// "Post on X": preview and edit the post, copy the ticket image, then open X's compose page to send it.
import { useEffect, useRef, useState } from 'react'
import { btn } from '../ui/parts'
import { ticketCanvas, toBlob } from '../lib/ticketImage'
import { DEFAULT_FOOTER, OLD_FOOTER, X_LIMIT, canCopyImage, copyImage, ticketPost, xIntentUrl, xLength } from '../lib/social'
import { useToast } from '../lib/toast'
import type { Ticket } from '../lib/types'

const FOOTER_KEY = 'booker.x.footer'

export function XLogo() {
  return <svg className="x-logo" viewBox="0 0 24 24" width="14" height="14" aria-hidden>
    <path fill="currentColor" d="M18.9 1.2h3.7l-8 9.2 9.4 12.4h-7.4l-5.8-7.6-6.6 7.6H.5l8.6-9.8L.1 1.2h7.6l5.2 6.9 6-6.9Zm-1.3 19.4h2L6.5 3.3H4.3l13.3 17.3Z" />
  </svg>
}

export function PostToX({ t }: { t: Ticket }) {
  const ref = useRef<HTMLDialogElement>(null)
  const toast = useToast()
  const [footer, setFooter] = useState(() => { const f = localStorage.getItem(FOOTER_KEY); return f == null || f === OLD_FOOTER ? DEFAULT_FOOTER : f })
  const [text, setText] = useState('')
  const [edited, setEdited] = useState(false)
  const [withImage, setWithImage] = useState(canCopyImage())
  const booked = !!t.booking?.shareCode

  useEffect(() => { if (!edited) setText(ticketPost(t, footer)) }, [t, footer, edited])

  // The dialog's contents exist only while it's open, so a page with ten tickets doesn't carry ten hidden forms.
  const [shown, setShown] = useState(false)
  const open = () => { setEdited(false); setText(ticketPost(t, footer)); setShown(true) }
  useEffect(() => { if (shown && ref.current && !ref.current.open) ref.current.showModal() }, [shown])
  const len = xLength(text)

  async function post() {
    localStorage.setItem(FOOTER_KEY, footer)
    if (withImage) {
      try {
        await copyImage(ticketCanvas(t).then(toBlob))
        toast('Ticket image copied. In X, paste it into the post with ⌘V / Ctrl+V.', 'note')
      } catch {
        toast('Couldn’t copy the image. Use Download image and attach it in X instead.', 'err')
      }
    }
    window.open(xIntentUrl(text), '_blank', 'noopener')
    ref.current?.close()
  }

  return (
    <>
      <button type="button" onClick={open} className={btn('secondary', 'md')}><XLogo />Post on X</button>
      <dialog data-bk ref={ref} onClose={() => setShown(false)}
        onClick={(e) => { if (e.target === ref.current) ref.current?.close() }}
        className="w-full max-w-[520px] rounded-feature border-0 bg-panel p-7 text-ink shadow-lift backdrop:bg-[var(--color-scrim)]">
        {shown && (
          <form method="dialog" className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void post() }}>
            <h2 className="flex items-center gap-2 text-[28px] font-black tracking-[-0.03em]">
              <XLogo /> Post this on X
            </h2>
            {!booked && (
              <p className="rounded-panel bg-amber px-4 py-3 font-semibold text-amber-ink">
                This ticket has no booking code yet, so followers can't load it. Get a code first to include one.
              </p>
            )}
            <textarea value={text} rows={10} aria-label="Post text"
              onChange={(e) => { setText(e.target.value); setEdited(true) }}
              className="w-full rounded-[22px] border-2 border-line-strong bg-panel p-4 font-medium" />
            <div className="flex items-center justify-between gap-3 font-semibold">
              <span className={len > X_LIMIT ? 'text-delete' : 'text-ink-soft'}>{len} of {X_LIMIT}</span>
              {edited && (
                <button type="button" onClick={() => setEdited(false)} className="underline">Reset text</button>
              )}
            </div>
            <label className="flex flex-col gap-1 font-bold">Hashtags and sign-off
              <input value={footer} onChange={(e) => { setFooter(e.target.value); setEdited(false) }}
                className="h-[46px] rounded-pill border-2 border-line-strong bg-panel px-4 font-semibold" />
            </label>
            {canCopyImage() ? (
              <label className="flex items-center gap-2.5 font-semibold">
                <input type="checkbox" checked={withImage} onChange={(e) => setWithImage(e.target.checked)}
                  className="h-5 w-5 accent-[var(--color-green)]" />
                Copy the ticket image so I can paste it in
              </label>
            ) : (
              <p className="font-medium text-ink-soft">
                To add the ticket image, use Save image and attach it in X.
              </p>
            )}
            <p className="font-medium text-ink-soft">
              X opens in a new tab with this text filled in. Nothing is posted until you press Post there.
            </p>
            <div className="mt-1 flex flex-wrap gap-2">
              <button type="submit" disabled={len > X_LIMIT || !text.trim()} className={btn('primary', 'lg')}>
                Open X to post
              </button>
              <button type="button" onClick={() => ref.current?.close()} className={btn('secondary', 'lg')}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  )
}
