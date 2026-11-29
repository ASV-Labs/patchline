# Patchline design notes (one section per page)

Gate: WDI-010 via web-design-intelligence/00_Design_Gate; full rationale in ../../DESIGN-NOTE.md. Single brand.

## index.html

Page: index.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: Stack Watch: paste a manifest and see what affects you
Tone: calm, precise newsroom bulletin
Selected composition: curated-index (tiered): editorial lead + today's check, the working tool, then the latest 14 advisories as a ruled metadata index; numbered-spine for how the agent runs; honesty-band for the quiet-week truth
Why this composition fits: The page's job is a daily desk: what matters now, then a tool, then the record. A tiered index puts the one important item first and keeps the rest scannable as records, not tiles.
Style atlas match: none for directory (pending in design-gate.json); closest: editorial bulletin / newspaper dispatch
Reference/pattern moves borrowed (max 3): newspaper masthead with dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (two flat colours); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: runnable program/DOM slice @ ASV-Labs/patchline site/public/app.js component:stack-watch
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all colour pairs >= 4.5:1 (ink/paper 16.1:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; no web fonts, no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## library.html

Page: library.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: filter and open an advisory
Tone: calm, precise newsroom bulletin
Selected composition: curated-index: one dataset with designed filter views (layer tabs with counts, severity, search) over a ruled metadata index
Why this composition fits: The library is a genuine collection of comparable records; switchable designed views beat a flat grid.
Style atlas match: none for directory (pending in design-gate.json); closest: editorial bulletin / newspaper dispatch
Reference/pattern moves borrowed (max 3): newspaper masthead with dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (two flat colours); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all colour pairs >= 4.5:1 (ink/paper 16.1:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; no web fonts, no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## today.html

Page: today.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: read the day's brief
Tone: calm, precise newsroom bulletin
Selected composition: editorial longform brief: headline verdict, new items as an index, most serious item, the hardening check with its prompt; honesty-band on quiet days
Why this composition fits: A brief is read top to bottom once a day; an editorial column with one verdict headline is the fastest read.
Style atlas match: none for directory (pending in design-gate.json); closest: editorial bulletin / newspaper dispatch
Reference/pattern moves borrowed (max 3): newspaper masthead with dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (two flat colours); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all colour pairs >= 4.5:1 (ink/paper 16.1:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; no web fonts, no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## advisory.html

Page: advisory.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: copy the fix prompt
Tone: calm, precise newsroom bulletin
Selected composition: editorial record page: verdict headline, urgency, plain-English lede, who is exposed, the data-only fix prompt, facts table, source summary and references
Why this composition fits: Each advisory is one record that people act on; record layout (verdict, action, facts, source) matches how a bulletin is used.
Style atlas match: none for directory (pending in design-gate.json); closest: editorial bulletin / newspaper dispatch
Reference/pattern moves borrowed (max 3): newspaper masthead with dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (two flat colours); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all colour pairs >= 4.5:1 (ink/paper 16.1:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; no web fonts, no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## about.html

Page: about.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: understand who runs it and how
Tone: calm, precise newsroom bulletin
Selected composition: numbered-spine: the five questions (who, what the agent does, data, first $100, what a person does) as numbered entries with real answers
Why this composition fits: The about page is a sequence of answers; a numbered spine is the corpus replacement for a card wall on sequence content.
Style atlas match: none for directory (pending in design-gate.json); closest: editorial bulletin / newspaper dispatch
Reference/pattern moves borrowed (max 3): newspaper masthead with dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (two flat colours); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all colour pairs >= 4.5:1 (ink/paper 16.1:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; no web fonts, no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## sponsor.html

Page: sponsor.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: book a sponsor slot
Tone: calm, precise newsroom bulletin
Selected composition: trust path: live audience table with sources, honesty-band, numbered spine of the booking steps, one payment action
Why this composition fits: Sponsors need real numbers and the process before paying; facts then steps then one action.
Style atlas match: none for directory (pending in design-gate.json); closest: editorial bulletin / newspaper dispatch
Reference/pattern moves borrowed (max 3): newspaper masthead with dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (two flat colours); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all colour pairs >= 4.5:1 (ink/paper 16.1:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; no web fonts, no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## log.html

Page: log.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: check what the agent did
Tone: calm, precise newsroom bulletin
Selected composition: curated-index: run records as a ruled table, every figure linked to its run record and commit; honesty-band on what the log does and doesn't prove
Why this composition fits: The log is evidence; a dense, linked table is the honest form.
Style atlas match: none for directory (pending in design-gate.json); closest: editorial bulletin / newspaper dispatch
Reference/pattern moves borrowed (max 3): newspaper masthead with dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (two flat colours); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: none — honest text/provenance only
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all colour pairs >= 4.5:1 (ink/paper 16.1:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; no web fonts, no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```

## stack-watch.html

Page: stack-watch.html

```text
Site type: directory
Audience: people shipping apps with AI coding tools; not security experts
Primary action: check my stack
Tone: calm, precise newsroom bulletin
Selected composition: interactive demo (the tool itself): explanation beside a single input, results in an aria-live region below
Why this composition fits: The page exists to run the tool; nothing else competes with it.
Style atlas match: none for directory (pending in design-gate.json); closest: editorial bulletin / newspaper dispatch
Reference/pattern moves borrowed (max 3): newspaper masthead with dateline; security-bulletin record layout (facts table above narrative); monospace only for versions and ids
Card budget for this site type / cards used / justification if > 0: 1 / 0 / n/a
Forbidden defaults rejected (from the list of 8): equal-height card wall (ruled index instead); three columns under a centered hero (masthead plus a lead/aside split); fake dashboard screenshot / invented product UI (no screenshots; the live tool is the proof); pointless KPI strip (every figure is linked to its source record); stock-icon feature grid (numbered spine with live evidence); repeated two-column zig-zag sections (one split, then full-width sections); unearned gradient blob background (two flat colours); giant testimonial card row (none)
Product imagery provenance: none
Visitor-facing product proof: runnable program/DOM slice @ ASV-Labs/patchline site/public/app.js component:stack-watch
Static product screenshots in visitor-facing content: none
Motion behavior: none beyond hover/focus colour changes; prefers-reduced-motion disables transitions
Responsive behavior (mobile composed, not squeezed): single column under 760px; index tables become labelled stacked rows; the spine keeps its numbers at a smaller size
Accessibility fallback (reduced-motion, keyboard, no-JS): skip link, visible focus ring, labelled inputs, aria-live results, all colour pairs >= 4.5:1 (ink/paper 16.1:1); without JS the library and advisory pages work fully and Stack Watch points to the library
Performance risk: low; no web fonts, no images, one 7 KB script; pages cached at the edge and data read at immutable commit SHAs
```
