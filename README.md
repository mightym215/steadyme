# SteadyMe

[![tests](https://github.com/mightym215/steadyme/actions/workflows/test.yml/badge.svg)](https://github.com/mightym215/steadyme/actions/workflows/test.yml)

**A planner for college students that fixes your week when plans change.**

[Try it](https://mightym215.github.io/steadyme/). No account, no install. It opens with a sample week you can mess with.

![A week with a new Wednesday shift. One study session moves and sixteen stay put.](images/week.jpg)

Lots of planners can make a schedule. The hard part is Wednesday, when you pick up a shift and the whole thing falls apart.

Type what happened, the way you'd text it to a friend:

> I picked up a shift Thursday 5 to 9
>
> the history paper needs 3 more hours
>
> I'm sick tomorrow

SteadyMe shows what would move, where it would go, and why. Nothing changes until you say so.

## What it does

- **Moves as little as it can.** One new shift usually moves a session or two, not your whole week.
- **Tells you when it won't fit.** You get the exact number, like "2 hours short", and fixes it has already checked.
- **Puts hard work where you're sharp.** You set when you focus best. Problem sets go there, readings fill the rest.
- **Says what to do first, and why.** The order comes from how much room each thing has left, not just its date.
- **Learns your pace.** If papers take you longer than you guess, the next one gets more time.
- **Reads Canvas and your calendar.** Import the .ics file from Canvas, Google, Apple or Outlook.
- **Keeps your life private.** Everything stays in your browser. There's no server, and the page isn't allowed to make outside connections.

## Does the planner work?

I ran it on 500 simulated students, each hit with a surprise 4 hour shift:

| | SteadyMe | Compared to |
| --- | --- | --- |
| Sessions left exactly where they were | **95%** | 16% when planning over from scratch |
| Hard work placed in high focus hours | **84%** | 39% when going by earliest due date |
| Work that no longer fits | 217.5 hours | 217.5 hours, so staying put costs nothing |

A plan takes about 15 ms on my test machine. Run it yourself with `npm run bench`.

These are made up weeks. They show the planner does its job, **not that it helps real students**. That takes a pilot, and it's the next step.

## How it works

The week is cut into half hours. Planning takes three steps:

1. **Count what fits.** For every deadline, compare the work due by then with the open time before it. That gives an exact answer, and the tests check it against trying every possible plan.
2. **Hit every deadline that can be hit**, earliest due first.
3. **Improve it.** Trade half hours around to match your focus, spread out heavy days, avoid last minute finishes, and stay close to the plan you had. It only makes trades that keep every deadline.

That order matters. The plan can get nicer, but never at the cost of a deadline.

**Why isn't there a chatbot?** I kept a language model out on purpose. Whether your week fits is math, and a model that's right most of the time isn't good enough for a deadline. The text box is a small grammar that answers right away, runs offline, and asks when it isn't sure.

| File | What's in it |
| --- | --- |
| [`src/planner.js`](src/planner.js) | The three steps, and the fixes when work doesn't fit |
| [`src/language.js`](src/language.js) | Turns a sentence into a change |
| [`src/ics.js`](src/ics.js) | Reads and writes calendar files |
| [`src/explain.js`](src/explain.js) | What moved and why, and what to do first |
| [`src/model.js`](src/model.js) | Tasks, plans, and your pace |

Plain JavaScript with no dependencies and no build step.

```bash
npm start        # then open http://localhost:8000
npm test         # 56 tests, including 600 random weeks checked end to end
```

## Where it came from

SteadyMe started as a team startup project in a Penn State entrepreneurship class. We interviewed four students, and what they said shaped this version:

- They wanted **everything in one place**, so it reads Canvas and calendar files.
- One struggled with **what to do first**, so the list gives its reasons.
- One **didn't want anything moved automatically**, so every change waits for a yes.
- One worried about **school account data**, so there's no login at all.

My teammates gave me the okay to take it forward on my own. I built this version with Claude as my coding partner.

## Not there yet

- Calendar files are a snapshot. When Canvas changes, you import again. It updates due dates and keeps your progress.
- Your week lives in one browser. You can download a backup, but nothing syncs between devices.
- It only reads English.
- Monthly repeating events only count once.

MIT licensed. The typeface is [Albert Sans](fonts/LICENSE-albert.txt).
