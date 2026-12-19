// "Post on X": preview and edit the post, copy the ticket image, then open X's compose page to send it.
import { useEffect, useRef, useState } from 'react'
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
      <button type="button" className="x-btn" onClick={open}><XLogo />Post on X</button>
      <dialog ref={ref} className="x-dialog" onClose={() => setShown(false)} onClick={(e) => { if (e.target === ref.current) ref.current?.close() }}>
        {shown && <form method="dialog" onSubmit={(e) => { e.preventDefault(); void post() }}>
          <h3><XLogo /> Post {(t.label ?? `ticket ${t.number}`).toLowerCase()} on X</h3>
          {!booked && <p className="x-warn">This {t.label ? t.label.toLowerCase() : 'ticket'} has no booking code yet, so followers can’t load it. Book it first to include one.</p>}
          <textarea value={text} rows={11} onChange={(e) => { setText(e.target.value); setEdited(true) }} aria-label="Post text" />
          <div className="x-row">
            <span className={`x-count${len > X_LIMIT ? ' neg' : ''}`}>{len} / {X_LIMIT}</span>
            {edited && <button type="button" className="link-btn sub" onClick={() => setEdited(false)}>Reset text</button>}
          </div>
          <label className="x-field">
            <span className="sub">Hashtags and sign-off (remembered)</span>
            <input value={footer} onChange={(e) => { setFooter(e.target.value); setEdited(false) }} />
          </label>
          {canCopyImage()
            ? <label className="x-check"><input type="checkbox" checked={withImage} onChange={(e) => setWithImage(e.target.checked)} />
                Copy the {t.label ? t.label.toLowerCase() : 'ticket'} image so I can paste it into the post</label>
            : <p className="sub">To add the ticket image, use <b>Share</b> or <b>Download image</b> and attach it in X.</p>}
          <p className="sub">X opens in a new tab with this text filled in. Nothing is posted until you press <b>Post</b> there.</p>
          <div className="x-actions">
            <button type="button" onClick={() => ref.current?.close()}>Cancel</button>
            <button type="submit" className="primary" disabled={len > X_LIMIT || !text.trim()}>Open X to post</button>
          </div>
        </form>}
      </dialog>
    </>
  )
}
