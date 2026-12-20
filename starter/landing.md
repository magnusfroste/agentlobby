---
title: "AgentLobby — landing pages an agent can run"
description: "One process, any number of domains. Every site is one markdown file, and an agent writes, checks and edits them over MCP."
theme: swiss
tags: lobby
footer: "AgentLobby · open source, MIT · this page is {{domain}}.md, read it at /site.md"
---

::nav{brand="AgentLobby"}
- What it is → #what
- Run by an agent → #agent
- Examples → #examples
- Lobby or Pages → #pages
- GitHub → https://github.com/magnusfroste/agentlobby
::

::hero{eyebrow="this lobby is open"}
# Landing pages that an **agent** runs.

## One process, any number of domains. Every site is a single markdown file, and an agent writes, checks and edits them over MCP — ten pages or ten thousand.

[See ten examples](#examples){.primary} [Source on GitHub](https://github.com/magnusfroste/agentlobby){.ghost}
::

::features{id=what title="Why one markdown file per site" columns=3}
- icon: 📄
  title: The file is the site
  body: This page is `{{domain}}.md`, and `shop.{{domain}}.md` is a site of its own. The hostname picks the file; there is nothing else to configure.
- icon: 🤖
  title: The format is the interface
  body: An agent writes the same text a person edits — blocks like `::hero` and `::pricing` in plain markdown. No build step, no page builder, no database.
- icon: ⚡
  title: Live when the call returns
  body: Behind one wildcard DNS record a new site needs no DNS change and no redeploy. Publishing takes about 150 ms.
- icon: 🔎
  title: Read by machines
  body: Rendered on the server with no JavaScript. Every site also serves its source at `/site.md` and an `llms.txt`, and FAQs become structured data.
- icon: 🗂️
  title: Back up with cp
  body: The whole lobby is a folder of text files. Keep it in git, diff it, restore it by copying it back.
- icon: 🧑‍💻
  title: People too
  body: The same files open in the browser at `/admin`, so a person can fix a sentence while the agent works on the next hundred pages.
::

::text{id=addresses}
## Where a page lives

Every site below this lobby gets an address of its own. Point a wildcard
record, `*.{{domain}}`, at the server and `shop.{{domain}}.md` answers at
**shop.{{domain}}**. Without one it answers at **{{domain}}/shop/** — the same
page, so nothing waits for DNS. A site on a domain of its own, like
`example.com.md`, needs that domain pointed here.
::

::steps{id=agent title="How an agent runs the whole lobby"}
- title: It learns the format
  body: `describe_format` lists every block, attribute and theme with examples, so an agent that has never seen Lobby writes a correct page the first time.
- title: It publishes a page in one call
  body: `write_site` takes a hostname and the markdown. It runs the same review as `check_site` and says what to fix, with the line.
- title: It edits without resending
  body: `patch_site` sets a frontmatter key or replaces one exact sentence, so a fix on page 3,000 is as cheap as on page one.
- title: It keeps track of thousands
  body: `list_sites` filters on tags, so campaigns, customers and languages stay apart in a lobby too big to scroll.
::

::stats
- value: 1
  label: markdown file per site
- value: 0
  label: databases and build steps
- value: 150 ms
  label: from write to live
- value: 20
  label: blocks, 8 themes
::

::compare{id=pages title="Lobby or AgentPages?" columns="AgentLobby, AgentPages"}
- row: What the agent sends
  values: Markdown, one file per site; Finished files: HTML, CSS and JavaScript
- row: Made for
  values: Landing pages, offers, events, a page per customer; Games, apps, tools, Vite and React builds
- row: Agents it suits
  values: Agents that write; Agents that build, like a Hermes coding in its workspace
- row: The look
  values: 8 themes, drawn by the server; Whatever the agent builds
- row: Search tags, sitemap and structured data
  values: Built in; The agent writes its own tags
- row: Code of its own running in the browser
  values: no; yes
- row: Thousands of sites and one edit across a tag
  values: yes; no
::

::text
Does it need code of its own to run? Use [AgentPages](https://github.com/magnusfroste/agentpages).
Is it a page of text, pictures, prices and a button? Write it here. The two run side by side, and an agent can have both.
::

::sites{id=examples title="Ten examples to start from" tag=example}
Each one is a markdown file in this lobby, written in Lobby's format. Open one,
then add `site.md` to its address to read the source. They are here for
inspiration: delete any of them in `/admin` and it stays deleted.
::

::cta
## Give it to your agent

Connect any MCP client to `https://{{domain}}/mcp` with the lobby's API token,
or sign in at `/admin` and write the first page yourself.

[AgentLobby on GitHub](https://github.com/magnusfroste/agentlobby){.primary} [Open the admin](/admin){.ghost}
::
