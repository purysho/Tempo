# Tempo launch copy

**Tagline:** Less clock-watching. More teaching.

**One-liner:** A calm classroom timer and lesson sequencer with a private teacher screen and a read-only projector — works offline, keeps everything on your computer.

**Links:** Web app https://purysho.github.io/Tempo/ · Source https://github.com/purysho/Tempo · Downloads on the latest release page.

> Before posting, check the release is actually published and the README badges are live. Do not post download links while the release is still pending.

---

## Short post (X / Bluesky / Threads)

New: **Tempo** — a calm classroom timer & lesson sequencer. ⏱️

• Quick timers + timed lesson stages you can edit
• Huge read-only projector window for the class
• Private teacher notes that never reach the projector
• Works offline. No accounts, no tracking, ever.

Free & open source (MIT). Web + Windows/macOS/Linux.
https://purysho.github.io/Tempo/

---

## Staff-room / LinkedIn post (medium)

Teachers lose minutes of every lesson to clock-watching: finding a timer, resetting it, moving slides, reminding the class how long is left.

I built **Tempo** to make that side of teaching quiet. It runs a quick 5-minute timer or a whole lesson made of timed stages (warm-up, vocabulary, pair speaking, review…) with the current stage, instructions and time left on a clean projector screen the class can read from the back row. On the teacher's own screen there is a private note — prompts and reminders that the projector never sees.

A few things I cared about:

- **It waits for you.** Stages end calmly and wait. Auto-advance is optional, fires once, and never while the tab is hidden or the projector is disconnected.
- **It is honest about time.** Sleep, tab switching and clock changes are detected; Tempo rolls back to the last checkpoint and asks you to resume. Reloading never loses your place.
- **It is private.** No account, no analytics, no server. Lessons and history live on your computer. Backups are yours to export.
- **It works for everyone.** English and Simplified Chinese, light/dark/high-contrast themes, keyboard shortcuts and screen-reader friendly.
- **It works offline**, on the web, Windows, macOS and Linux.

Try it in your browser: https://purysho.github.io/Tempo/

Free and open source. Feedback very welcome.

---

## Long post / blog outline

**Title:** Less clock-watching. More teaching — introducing Tempo

1. The problem: timers break the flow of a lesson; shared screens show things you meant to keep private; classroom software often wants an account and an internet connection.
2. The idea: one calm screen with a big clock, a read-only projector for the class, and a private side for the teacher.
3. What it does: quick timers; lesson sequences; the two included demo lessons (a 40-minute oral English lesson and a 15-minute revision session); projector; undo while paused; sound cues off by default.
4. How it handles real classroom life: interruptions, sleep, reload, single active run, no cascade auto-advance.
5. Privacy: local storage, no network, no tracking; private notes never in projector messages, printouts or CSV.
6. Accessibility and languages: WCAG 2.2 AA target, keyboard, contrast, high-contrast projector, en-GB and zh-Hans.
7. Getting it: web link; Windows installer, macOS Apple silicon/Intel DMGs, Linux AppImage and .deb from the release page; note on unsigned first-run steps.
8. Under the hood: React + TypeScript, pure anchor-based reducer, independent validator, tests; MIT licence; contributions welcome.
9. What's next: invitations for feedback and ideas.

---

## GitHub Release blurb (short version, the workflow generates the full notes automatically)

Tempo 1.0.0 is the first public release: a calm classroom timer and lesson sequencer for the web, Windows, macOS and Linux. Private notes stay on the teacher screen; all data stays on your computer; nothing needs an internet connection.

**Assets:** Tempo-Windows-x64-Setup.exe · Tempo-macOS-arm64.dmg · Tempo-macOS-x64.dmg · Tempo-Linux-x64.AppImage · Tempo-Linux-x64.deb · SHA256SUMS.txt

Installers are unsigned: on Windows choose **More info → Run anyway** if prompted; on macOS right-click **Open** the first time; on Linux make the AppImage executable or install the .deb with your package manager. Verify downloads with SHA256SUMS.txt.

---

## Alt text and image notes

- `marketing/hero.png` (1600×900): dark ink clock card reading 05:42, stage "Pair speaking", instructions "Ask and answer.", progress bar, "Next up: Class challenge", headline "Less clock-watching. More teaching."
- Suggested alt text: "Tempo promotional image: the words 'Less clock-watching. More teaching.' beside a dark projector card showing a 05:42 clock for a Pair speaking stage."

## Hashtags / communities (optional)

#edtech #teachers #classroommanagement #opensource #React #accessibility
