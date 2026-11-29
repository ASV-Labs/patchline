# Patchline: the security desk for apps built with AI (2-minute demo)

## 1. Hook (ON CAMERA)
SAY: If you build apps with AI, your app runs on hundreds of packages you never picked. When one of them gets a security hole, nobody tells you. So I built a business where an AI agent does. It's called Patchline.
DO: Look at the lens. Hold the laptop up on "hundreds of packages." Cut on "Patchline."

## 2. Cut to Stack Watch (TRANSITION)
DO: Before you record, open three tabs in this order: patchline.asv-labs.com/stack-watch, patchline.asv-labs.com/log, and patchline.asv-labs.com/sponsor. Put Claude Code in a window next to the browser. Copy the demo package.json from section 3 onto your clipboard. Then cut to the Stack Watch tab.
SHOW: patchline.asv-labs.com/stack-watch, empty box, nothing pasted yet.

## 3. Stack Watch (SCREEN)
SAY: This is Stack Watch. I paste the package.json from a Next.js app and click Check my stack. It checks every package against the live advisory database. Three of these are marked Patch now. Each one is a critical bug that, on some setups, lets an attacker run code on the server.
DO: Paste this exact package.json: {"dependencies": {"next": "15.4.0", "react": "19.1.0", "react-dom": "19.1.0"}}. Click "Check my stack." Run the cursor down the three red "Patch now" lines on "Three of these."
SHOW: The result for next 15.4.0 with three "Patch now" lines at the top of its list.

## 4. The fix prompt (SCREEN)
SAY: Every advisory gets a plain-English page and a fix prompt for your coding agent. A script builds that prompt from the advisory data. The AI never writes it, because a security site shouldn't let a model invent the fix. I copy it, paste it into Claude Code, and it starts the upgrade.
DO: Click the first "Patch now" headline. Scroll to the fix prompt. Click "Copy prompt." Switch to Claude Code, paste, and press Enter on "starts the upgrade."
SHOW: The advisory page, then the fix prompt pasted into Claude Code with the upgrade starting.

## 5. The agent runs the business (SCREEN)
SAY: Here's the autonomous part. Four times a day, a Hermes agent on a Mac mini pulls new advisories for two hundred packages. It writes the plain-English version, and a validator checks its work. It rejects links, commands, and any version number that isn't in the data. Then the agent publishes everything as a public commit. Every run is right here, with what it wrote and what it rejected.
DO: Switch to the run log tab. Scroll slowly down the Written and Rejected columns. On "public commit," click the "patchline-data" link in the first paragraph to show the commit history on GitHub, then come back to the log on "right here."
SHOW: patchline.asv-labs.com/log, then the commit history at github.com/ASV-Labs/patchline-data.

## 6. The brief and the money (SCREEN)
SAY: Every morning at six, it emails a short brief. On quiet days it says so and gives you one hardening check instead. It makes money from sponsor slots, twenty-nine dollars for a week, paid through Stripe. I approve each sponsor line, post the social drafts, and review the agent's code. The rest runs without me.
DO: Open patchline.asv-labs.com/today and hold on the headline. Switch to the sponsor tab on "sponsor slots" and point at "Book a 7-day slot, $29."
SHOW: patchline.asv-labs.com/today, then patchline.asv-labs.com/sponsor.

## 7. Close (ON CAMERA)
SAY: That's Patchline. One agent, real data, and every run on the public record. Go to patchline dot asv-labs dot com, paste your package.json, and see what it finds.
DO: Look back at the lens. Hold one beat after "finds," then cut.
