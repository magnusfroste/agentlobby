---
title: "plainbooks — plain-text accounting from the terminal"
description: "Keep your books in a text file and let the command line do the sums. Open source, single binary, no account."
tags: example, product
theme: default
font: mono
accent: "#16a34a"
footer: "plainbooks is invented for this example · AgentLobby"
---

::nav{brand="plainbooks"}
- Install → #install
- Compare → #compare
- FAQ → #faq
::

::hero{eyebrow="open source · v1.4"}
# Your books are a **text file**.

## Write transactions in plain text, keep them in git, and let one small binary produce the balance sheet, the VAT report and the year-end.

[Install](#install){.primary} [Why plain text](#compare){.ghost}
::

::text{id=install}
## Install

```sh
curl -fsSL https://plainbooks.example.com/install.sh | sh
plainbooks init books.txt
plainbooks balance
```

One binary, no service, no account. It runs on Linux, macOS and Windows.
::

::features{columns=3}
- icon: 📝
  title: A format you can read
  body: Two lines per transaction. Open it in any editor in twenty years and it still makes sense.
- icon: 🔀
  title: Review it like code
  body: Every change is a diff. Your accountant can comment on a pull request.
- icon: 🧾
  title: Reports on demand
  body: Balance, income statement and VAT from the same file, as text, CSV or HTML.
::

::compare{id=compare title="Compared" columns="plainbooks, Spreadsheet, Cloud app"}
- row: Works offline
  values: yes; yes; no
- row: Full history of every change
  values: yes; no; partly
- row: You own the data format
  values: yes; partly; no
- row: Price
  values: Free; Free; €15/month
::

::faq{id=faq title="Questions"}
- q: Can I import from my bank?
  a: Yes, from CSV. Rules match the lines to accounts, and you check the result before it is saved.
- q: Is it accepted for a real company's books?
  a: This is an invented product for a Lobby example. Ask your accountant about any real tool.
::
