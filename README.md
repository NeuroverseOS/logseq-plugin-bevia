# Bevia for Logseq

Your graph, connected for you.

Bevia reads your pages and journals and finds how they connect: what
agrees, what changed, what builds on what, and where each idea came from,
who said it and when. Your pages stay exactly as you wrote them.

Then use it as private AI memory: ask your graph a question in Logseq's
right-hand panel, or let your AI apps ask it, with every answer giving its
source and date. It runs on your computer, with the AI you choose.

**Everything stays on your computer.** We never see your notes or anything
Bevia reads. Only the AI you choose sees it.

The Bevia app sends us one small usage report a day: counts such as "the
app started" or "a job failed", a random install id, the version and the
platform. Never your notes, names, paths, questions or answers. Every
field it can send is listed at https://bevia.co/privacy. This plugin sends
us nothing.

![Coach in the Bevia panel: asked what the writing argues most and leaves unfinished, it answers from the notes, offers next steps, and lists each source with who wrote it and when](https://raw.githubusercontent.com/NeuroverseOS/logseq-plugin-bevia/main/screenshots/coach.png)

![After a pick, Coach suggests a direction and shows the passages it drew on, each with its source and date](https://raw.githubusercontent.com/NeuroverseOS/logseq-plugin-bevia/main/screenshots/coach-reply.png)

## What you need

- **The free Bevia app** on the same computer (Mac or Windows). Bevia Home
  in the plugin has the download button.
- **An AI you choose,** picked once in the app when you first open it:
  a model on your own computer, or your own key from an AI service, which
  that service bills you for. Bevia doesn't sell or include an AI.

## What it does

- **Bevia Home: three steps.** Get the free Bevia app, connect this graph
  with one button, and press **Read this graph**. The app reads the
  graph's folder where it is, every page and journal, and keeps reading
  as you write. Reading is one-way: nothing ever changes your pages.
- **Ask and Coach** in a panel on the right. Ask answers from what Bevia
  has read, and lists what the answer rests on with each source and date;
  anything said from general knowledge is marked as such. Coach helps you
  think something through, one question at a time, with an optional goal.
- **Check this block.** Shows what your World holds near the block ("In
  your World near this") and any disagreements your World already holds,
  each with its source and date. Bevia shows them; it doesn't judge
  whether they agree with the block.
- **Keep this block in Bevia.** Keeps the block in your World once you say
  who wrote it: you, you with an AI, or a person you name.
- **Ask about this page.** Opens the chat with the page you are on as the
  starting point. The whole World is still searched.

The three commands are in the slash menu (type `/Bevia`), in the block's
right-click menu, and "Ask about this page" is also in the page menu and
the command palette. The toolbar button opens and closes the panel.

## Install

1. In Logseq, open Plugins → Marketplace, find **Bevia** and install it.
   (Or download the zip from the latest release, unzip it, and use
   Plugins → Load unpacked plugin with Developer mode on.)
2. Press the Bevia button in the toolbar. Bevia Home walks through the
   three steps: get the free app, connect this graph, read this graph.

Nothing to type: the Bevia app leaves its port number for this plugin in
the plugin's own Logseq storage (`~/.logseq/storages/<plugin id>/engine-port`),
and the plugin reads it there. With a Bevia app too old to do that, Bevia
Home offers a box to type the port instead.

## Free

The plugin is free and its code is open (MIT). The Bevia app it pairs with
is **free to use**, proprietary and not open source, under the Type 5 Free
Application License, for your own World, including for your work. Read
every source you like. There is nothing to unlock, no trial, and no
per-source limit.

## Disclosures: network use, files, account and payment

Please read before installing.

- **Network use.** This plugin makes **no internet requests.** Every call
  goes to the Bevia app on **your own computer** (`http://127.0.0.1:<port>`),
  for three things: connecting, asking the app to read this graph, and
  the chat and block commands. The address is fixed in code
  (`src/engine.ts`); a typed address on any other host is refused. No
  telemetry, no analytics, no ads. The one outside link, the download
  button, opens bevia.co in your browser; the plugin itself never calls it.
- **Files.** The plugin never edits, creates or deletes a page, journal or
  block. To show the Bevia app which graph this is, it writes one small
  one-time value into its own storage folder inside the graph
  (`assets/storages/<plugin id>/.bevia-pair-proof`), which is removed
  straight after. It keeps its own settings (the port and this plugin's
  key for the Bevia app) in Logseq's plugin settings on this computer,
  outside the graph. It reads nothing outside Logseq. The Bevia app, when
  Logseq is on the computer, writes one small file into this plugin's
  storage in Logseq's own folder (`engine-port`, the port number alone) so
  the plugin can find it.
- **What the Bevia app reads.** When you press Read this graph, the app
  reads the files in this graph's folder where they are: pages, journals
  and any other notes. It leaves Logseq's own files unread: old copies of
  pages (`logseq/bak`), saved versions (`logseq/version-files`), the
  recycle bin, and the settings files directly inside `logseq/`. The
  plugin sends the folder's path, never any note text.
- **Companion app, not open source.** The plugin needs the Bevia app
  running on your computer. Without it, the plugin shows how to get it
  and does nothing else; no request leaves the computer either way.
- **Desktop only.** It works in Logseq's desktop app, with graphs kept as
  files in a folder. A graph kept in a database can use Ask, Check and
  Keep, but has no pages on disk for Bevia to read.
- **No account.** There is no sign-in and nothing to register. Connecting
  is one press in Logseq against the Bevia app on your own computer.
  Remove the connection any time in the Bevia app under Settings → Out of
  Bevia → Keys.
- **Payment.** There is none. Nothing is sold inside this plugin.

## Calls made, and what leaves the graph

All calls go to the Bevia app on your computer:

| Call | When | What is sent |
|---|---|---|
| `/health` | The panel opens | Nothing. Asks whether Bevia is open |
| `/pair/local` | You press Connect this graph | The graph's name, its folder path and the one-time value; the app answers with this plugin's own key |
| `/whoami` | The panel opens | Only this plugin's key |
| `/vault/read` | You press Read this graph | The graph's folder path and a one-time value. The app then reads the folder; the plugin sends no note text |
| `/mcp` | You use Ask, Coach, Check, Keep, or open the panel | Opening the panel asks only whether Bevia is open and which World. Ask and Coach send your message, the chat so far, Coach's goal, and for "Ask about this page" the page's title and its first 600 characters; each of your messages, and Bevia's or Coach's general words, is kept as a turn of that chat in your World. Check sends the block's text (not kept). Keep sends the block's text and who you said wrote it |

## Development

```bash
npm install
npm run build   # type-checks, then bundles into dist/
```

Load the folder in Logseq with Plugins → Load unpacked plugin.
`release-workflow.yml` is the release workflow for the public repo, and
`marketplace/manifest.json` is the file for the Logseq marketplace.
