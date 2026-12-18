# booker — new features — entire project

This project’s pages, files, and uploads as this browser tab had them at export.
Anything left out is listed below.

## Contents

### Booking slip

- `Main.dc.html` — Booking slip · desktop
- `Sidebar.dc.html` — Component · Sidebar (extended)
- `BookingSlip.dc.html` — Booking slip · states & saved slips
- `SlipCard.dc.html` — Component · Slip card
- `MainDark.dc.html` — Booking slip · desktop · dark

### Safety & account

- `PlaySafe.dc.html` — Play safe · responsible-gambling controls
- `Onboarding.dc.html` — Onboarding · age check, reading a pick, leagues, budget, alerts
- `Settings.dc.html` — Settings · defaults, display, notifications, sharing
- `Alerts.dc.html` — Alert centre
- `PlaySafeDark.dc.html` — Play safe · dark

### Pricing & record

- `OddsMovement.dc.html` — Price movement & bookmaker comparison
- `ClosingLine.dc.html` — Track record · beating the closing price
- `MyBets.dc.html` — My bets · personal tracker

### Discover & internal

- `Team.dc.html` — Team page, search & watchlist
- `HowItWorks.dc.html` — Public page · How booker works
- `Ops.dc.html` — Internal · ops console

### Phone

- `PhoneSlip.dc.html` — Phone · Booking slip sheet
- `PhoneSlipDark.dc.html` — Phone · Booking slip sheet · dark

### Other files

- `canvas.json` — the canvas: its pages, where each artboard sits, its notes and shapes
- `assets/` — files uploaded to the design (images, fonts, media)
- `_runtime/` — what runs the pages in a browser; not part of the design

## Uploaded files

Images, fonts and media uploaded to the design are written once each under
`assets/` — 1 in this export — and the exported files refer to them there. A
reference a script puts together while the page runs (for example
`"/_blob/" + id`) is not rewritten and does not load from this folder.

A page in a subfolder may not show an upload that reaches it through a script, a data
file or an imported component, because those files link to `assets/` from a different folder.

## Viewing

To view a page, start a local web server in this folder (for example `python3 -I -m http.server`), then open an artboard’s `.dc.html` file through it. Opening the file directly may not work, because some browsers block its scripts.

## Left out of this export

The export never includes hidden files (files whose names start with a dot) or
files the editor keeps for its own use.
