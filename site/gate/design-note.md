# Patchline design notes (one section per page)

Gate: WDI-010 via web-design-intelligence/00_Design_Gate; full rationale in ../../DESIGN-NOTE.md. Single brand.

## index.html

Page: index.html

```text
Site type: software-product
Audience: people shipping apps with AI coding tools (Claude Code, Cursor, Codex, Hermes); not security experts; VCA hackathon judges
Primary action: Stack Watch: paste a manifest and see what affects you (secondary: subscribe to the 6 a.m. brief)
Tone: cinematic, calm, precise; a night security desk, never fear-selling
Selected composition: interactive-demo, led by a cinematic cold open: a pinned scroll story in three numbered chapters (01 Exposure, 02 Triage, 03 Defense), then the working Stack Watch tool, the live desk (lead + hardening check), the ruled advisory index, and a numbered spine for how the agent runs
Why this composition fits: The product's argument is a change of state: from finding out late to waking up to the fix. One scrubbed story carries that argument in three beats, then hands off to the real tool, so the proof follows the promise directly. Everything below the hero is live data, not illustration.
Style atlas match: AI Product
Reference/pattern moves borrowed (max 3): Cinematic Cold Open (pinned scroll story, one scrub per view); Technical Documentation Density Transplanted to Marketing (ruled index, mono metadata); numbered-spine
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a (the desk and the form are bordered panels holding live content, not a card set)
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (left-aligned chapter copy over full-bleed footage, then a two-column tool); fake dashboard screenshot / invented product UI (the hero footage shows only out-of-focus monitor bokeh, with no fake UI; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one tool split, then full-width sections); unearned gradient blob background (flat navy; one soft blue wash behind the signup band only); giant testimonial card row (none)
Product imagery provenance: none (no product imagery). The hero stills and frames are generated photographic footage of a person at a desk (Comfy Cloud, 2026-11-29), classified data-wdi-media-role="editorial-photography" with data-wdi-provenance on each img: WDI-014 has no separate role for generated non-product imagery, so this is the closest truthful class (corpus gap reported)
Visitor-facing product proof: runnable program/DOM slice @ ASV-Labs/patchline site/public/app.js component:stack-watch
Static product screenshots in visitor-facing content: none
Motion behavior: one scroll-linked story: a 340vh section pins a 100svh stage; scroll scrubs a 96-frame (desktop) or 72-frame (phone) image sequence through two double-buffered img elements with holds on the three keyframes; chapter copy cross-fades by opacity/transform only; a 2px progress rail fills red to slate to blue. No scroll-jacking, wheel trapping or snap; anchors and keyboard work. Elsewhere only hover/focus colour changes.
Responsive behavior (mobile composed, not squeezed): the phone gets its own 9:16 footage with the subject in the lower 55% and copy in the dark upper band; nav drops to Today, Library and the CTA; the tool, desk and signup stack to one column; index tables become labelled stacked rows
Accessibility fallback (reduced-motion, keyboard, no-JS): with prefers-reduced-motion or without JS the hero renders as three static full-height chapters, each with its own keyframe image and alt text; all chapter text is real DOM in reading order; a focused CTA forces its chapter visible; skip link, visible focus ring, labelled inputs, aria-live results; text pairs >= 4.5:1 (body #E7ECF3 on #090D14 is 16.6:1)
Performance risk: medium, managed: the first frame is a 26 KB WebP poster with fetchpriority high; frames load after it in two waves (every 4th frame first), about 2.5 MB desktop and 1.9 MB phone; at most 12 decoded bitmaps kept (iOS memory), canvas DPR capped at 1.5; work pauses off-screen; two self-hosted variable fonts (130 KB), swap
```

## library.html

Page: library.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: filter and open an advisory
Tone: calm, precise night security desk
Selected composition: curated-index: one dataset with designed filter views (layer tabs with counts, severity, search) over a ruled metadata index
Why this composition fits: The library is a genuine collection of comparable records; switchable designed views beat a flat grid.
Style atlas match: none for directory (pending in design-gate.json); closest: dark technical record desk (AI Product palette carried from the home page)
Reference/pattern moves borrowed (max 3): masthead with mono dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (flat navy surface); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all text pairs >= 4.5:1 (#E7ECF3 on #090D14 16.6:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; two self-hosted variable fonts (130 KB, swap), no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## today.html

Page: today.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: read the day's brief
Tone: calm, precise night security desk
Selected composition: editorial longform brief: headline verdict, new items as an index, most serious item, the hardening check with its prompt; honesty-band on quiet days
Why this composition fits: A brief is read top to bottom once a day; an editorial column with one verdict headline is the fastest read.
Style atlas match: none for directory (pending in design-gate.json); closest: dark technical record desk (AI Product palette carried from the home page)
Reference/pattern moves borrowed (max 3): masthead with mono dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (flat navy surface); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all text pairs >= 4.5:1 (#E7ECF3 on #090D14 16.6:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; two self-hosted variable fonts (130 KB, swap), no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## advisory.html

Page: advisory.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: copy the fix prompt
Tone: calm, precise night security desk
Selected composition: editorial record page: verdict headline, urgency, plain-English lede, who is exposed, the data-only fix prompt, facts table, source summary and references
Why this composition fits: Each advisory is one record that people act on; record layout (verdict, action, facts, source) matches how a bulletin is used.
Style atlas match: none for directory (pending in design-gate.json); closest: dark technical record desk (AI Product palette carried from the home page)
Reference/pattern moves borrowed (max 3): masthead with mono dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (flat navy surface); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all text pairs >= 4.5:1 (#E7ECF3 on #090D14 16.6:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; two self-hosted variable fonts (130 KB, swap), no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## about.html

Page: about.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: understand who runs it and how
Tone: calm, precise night security desk
Selected composition: numbered-spine: the five questions (who, what the agent does, data, first $100, what a person does) as numbered entries with real answers
Why this composition fits: The about page is a sequence of answers; a numbered spine is the corpus replacement for a card wall on sequence content.
Style atlas match: none for directory (pending in design-gate.json); closest: dark technical record desk (AI Product palette carried from the home page)
Reference/pattern moves borrowed (max 3): masthead with mono dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (flat navy surface); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all text pairs >= 4.5:1 (#E7ECF3 on #090D14 16.6:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; two self-hosted variable fonts (130 KB, swap), no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## sponsor.html

Page: sponsor.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: book a sponsor slot
Tone: calm, precise night security desk
Selected composition: trust path: live audience table with sources, honesty-band, numbered spine of the booking steps, one payment action
Why this composition fits: Sponsors need real numbers and the process before paying; facts then steps then one action.
Style atlas match: none for directory (pending in design-gate.json); closest: dark technical record desk (AI Product palette carried from the home page)
Reference/pattern moves borrowed (max 3): masthead with mono dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (flat navy surface); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all text pairs >= 4.5:1 (#E7ECF3 on #090D14 16.6:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; two self-hosted variable fonts (130 KB, swap), no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## log.html

Page: log.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: check what the agent did
Tone: calm, precise night security desk
Selected composition: curated-index: run records as a ruled table, every figure linked to its run record and commit; honesty-band on what the log does and doesn't prove
Why this composition fits: The log is evidence; a dense, linked table is the honest form.
Style atlas match: none for directory (pending in design-gate.json); closest: dark technical record desk (AI Product palette carried from the home page)
Reference/pattern moves borrowed (max 3): masthead with mono dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (flat navy surface); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all text pairs >= 4.5:1 (#E7ECF3 on #090D14 16.6:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; two self-hosted variable fonts (130 KB, swap), no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## stack-watch.html

Page: stack-watch.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: check my stack
Tone: calm, precise night security desk
Selected composition: interactive demo (the tool itself): explanation beside a single input, results in an aria-live region below
Why this composition fits: The page exists to run the tool; nothing else competes with it.
Style atlas match: none for directory (pending in design-gate.json); closest: dark technical record desk (AI Product palette carried from the home page)
Reference/pattern moves borrowed (max 3): masthead with mono dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (flat navy surface); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: runnable program/DOM slice @ ASV-Labs/patchline site/public/app.js component:stack-watch
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all text pairs >= 4.5:1 (#E7ECF3 on #090D14 16.6:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; two self-hosted variable fonts (130 KB, swap), no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```
