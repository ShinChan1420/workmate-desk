# Workmate Desk

A Windows desktop app that puts Gmail and Outlook, Google Calendar, Asana, Jira, Salesforce Cases, and pull requests and pipelines from GitHub, Bitbucket and Azure DevOps in one window. It flags urgent mail, suggests which Asana task or Jira issue an email belongs to, and hides tasks that don't need attention yet.

Each person signs in with their own accounts on the first screen, so anyone on a team can run it.

## Install

```bash
npm install
npm run install-app
```

This builds `dist\Workmate Desk Setup <version>.exe`, installs it for the current user (desktop shortcut, Start menu entry, uninstaller in Windows Settings → Apps), adds it to Windows start-up and starts it. Run the same command again to update. To give Workmate Desk to a colleague, send them the Setup exe: it's a normal installer wizard.

The app was called GlassDesk before. The installer removes the old copy, and the first start moves its data (sign-ins, links, settings) from `%APPDATA%\glassdesk` to `%APPDATA%\Workmate Desk`.

To try it without installing:

```bash
npm start
```

### macOS and Linux

Build on the system you're targeting (electron-builder can't make a Mac app on Windows):

```bash
npm install
npm run dist:mac     # on a Mac: dist/Workmate Desk <version> <arch>.dmg
npm run dist:linux   # on Linux: dist/Workmate-Desk-<version>-<arch>.AppImage
```

CI builds all three (Windows installer, macOS dmg, Linux AppImage) on every push to main and keeps them as run artifacts for 14 days.

The Mac build isn't signed. The first time, right-click the app and choose Open. Signing and notarisation need an Apple Developer ID. On Linux, make the AppImage executable (`chmod +x`) and run it. "Open when I sign in" adds it to `~/.config/autostart`.

Keys are encrypted with the system's own store: the Keychain on macOS, and the desktop keyring (GNOME Keyring or KWallet) on Linux. "Work on this in Claude Code" opens Terminal on macOS and the default terminal on Linux. The Command Palette dock is Windows only.

## First-run setup

The first screen has step-by-step instructions with direct links for every service. They are summarised here.

Most of the work below (the Google and Microsoft app registrations, the Salesforce consumer key, the Jira site) only has to be done once per company. Whoever does it can save it under Settings → App general → Team setup → Export team setup, and everyone else clicks Import on the first screen and only has to sign in. The file holds the Google client ID and secret, the Microsoft application and directory IDs, the Salesforce consumer key and the Jira site. It never holds anyone's sign-ins, tokens or keys.

### Mail accounts (at least one required)

Add as many Gmail and Outlook accounts as you like. They all land in one inbox, and the calendar comes from the first Gmail account. If you used Workmate Desk with one Gmail account before, that account moves into the list on first start, along with its links, urgency choices and saved AI reads. Settings lists every account with Reconnect and Disconnect buttons. An account whose sign-in has expired is marked in Settings and above its emails.

#### Gmail

You need an OAuth client ID of type *Desktop app*:

1. In Google Cloud Console, enable the Gmail API and the Google Calendar API.
2. Set up the OAuth consent screen. Pick *Internal* if everyone using the app is in your Workspace; that avoids Google's verification step for the Gmail scope.
3. Create an OAuth client ID (Desktop app) and paste the ID and secret into the app.

The whole team can share one client ID, and each person still signs in with their own Google account. Every extra Gmail account you add uses the same client ID. The app asks to read Gmail and change its labels, so opening an email can mark it read. It can't send or delete mail. Calendar access is read-only. If you connected before mark-as-read existed, the app asks you to reconnect Google once.

#### Outlook / Microsoft 365

You need an app registration in Microsoft Entra ID, made once per company:

1. In the Entra admin center, open App registrations → New registration. Pick *Accounts in this organizational directory only* and add a redirect URI of type *Public client/native (mobile & desktop)* with the value `http://localhost`.
2. Under API permissions, add the Microsoft Graph delegated permissions `Mail.ReadWrite`, `User.Read` and `offline_access`. An admin may need to grant consent.
3. Copy the Application (client) ID and the Directory (tenant) ID from Overview into the app, then sign in.

The app uses `Mail.ReadWrite` only to mark mail read. It can't send, move or delete mail, and it needs no client secret.

### Asana (optional)

Paste a personal access token from Asana → My apps, then pick a workspace.

### Jira (optional)

Jira Cloud only. Create an API token at [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens), then enter your site (`your-company.atlassian.net`), your Atlassian email and the token. Comments and status changes you make show up in Jira under your name.

### Salesforce (optional)

A Salesforce admin creates an External Client App (a Connected App in older orgs) once. Turn OAuth on, set the callback URL to `http://localhost:47890/callback`, add the scopes *api* and *refresh_token, offline_access*, require PKCE, and turn off *Require secret* for both the web server flow and the refresh token flow. After that, each person pastes the app's consumer key and signs in through the browser. For a sandbox, change the login URL to `test.salesforce.com`, or use your My Domain address. A new app can take up to 10 minutes before sign-in works.

### GitHub, Bitbucket and Azure DevOps (optional)

Settings → Code has a card for each. GitHub takes a classic personal access token with the `repo` and `read:org` scopes. If your organisation uses single sign-on, authorize the token for it. Bitbucket takes your Atlassian email and an API token with the Bitbucket read scopes plus `write:pullrequest`. Azure DevOps takes your organisation name and a personal access token with Work Items (read and write), Code (read and write), Build (read) and Project and Team (read). Comments and status changes you make show up under your name.

### Everhour (optional)

Paste the API key from the bottom of your Everhour profile page. Each task then gets a Start timer button and shows the time already logged. While a timer runs, it shows in the title bar and the widget, and you can stop it from there. Tasks only work with timers once their Asana project is connected in Everhour.

### AI assistants (optional)

Settings → AI assistants offers Claude, Codex and GitHub Copilot. "Connect available assistants" finds whichever of the three are installed and signed in, and connects them in one click; for the others it says why (not installed, or installed but signed out). Connected means signed in: Workmate Desk asks each CLI (`claude auth status`, `codex login status`) and marks an assistant Signed out when a sign-in lapses. Copilot has no such command, so it's checked with one small request, only when you click Connect or Check again. Each one reuses a command-line tool already signed in on your PC, so it uses that account and counts toward its usage. Workmate Desk never sees those sign-ins.

- **Claude:** "Use Claude Code" runs the Claude Code CLI with every tool switched off, and skips your CLAUDE.md, hooks, plugins, MCP servers and saved settings files, so an allow rule you saved for your own work can't widen what it does here. If you have more than one Claude Code installed, Workmate Desk uses the newest. Under "Other ways to connect" you can instead sign in with a Claude Platform account (through the `ant` CLI) or paste an API key from the Claude Console. Those bill as pay-as-you-go API usage.
- **Codex:** "Use Codex" runs the Codex CLI (signed in with ChatGPT) in a read-only sandbox with no network. The sandbox is the operating system's, so a command can't get around it. It skips your Codex settings, rules and MCP servers and saves no session.
- **Copilot:** "Use Copilot" runs the GitHub Copilot CLI (`npm install -g @github/copilot`, then `copilot login`). It gets no tool permissions, so it can only answer in text. Its built-in GitHub server and any MCP servers you added (in `~/.copilot/mcp-config.json` or a folder's `.mcp.json`) are turned off, and so is `COPILOT_ALLOW_ALL` if it's set.

For email triage each CLI runs in an empty temporary folder, so an email can only be read, never acted on. All three get the same instructions and the same structured context: today's date, your open Asana tasks and Jira issues as JSON (title, project, status, priority, due date, notes) and the email.

Routing (Settings → AI assistants → Routing) sets which assistant handles each activity: email triage, planning, implementation ("Work on this") and code review ("Review with AI"). For each you pick the assistant, an optional model (for example `sonnet`, or empty for the CLI's default), the fallbacks to try in order if it fails, and for email triage whether it runs automatically on new mail or only when you click Analyse. A task can have its own assistant for "Work on this" in its detail panel. A fallback is only ever one you listed, and an assistant that fails (signed out, out of quota, too slow) is skipped for 10 minutes. The AI card under each email says which assistant and model read it and why that one was used. Settings from before routing existed carry over as Claude, then Codex, then Copilot.

What each assistant may see and do is a separate setting under "What each assistant may see and do", so picking an assistant never widens it. Each assistant may be allowed to see email content, task details and pull request text, and has three terminal levels: open in a terminal, change files, and publish. Code review always opens read-only. Implementation may change files in the task folder. Publishing (pushing, opening or merging pull requests, posting comments) is off unless you turn it on, and while it's off those commands are denied. These limits are passed as each CLI's own flags (Claude Code's permission mode and deny rules, Codex's sandbox, Copilot's deny rules), which take precedence over the CLI's saved settings. While publishing is off, Codex's sandbox has no network at all, and Copilot's GitHub server and your own MCP servers are off. In a terminal you watch, a deny list can't name every way to publish, so Claude Code and Copilot still ask you before a command they don't recognise. Permissions are checked again just before each request runs, and changing permissions, routing or connections stops any request still waiting.

The AI reads an email when you open it, plus up to 8 new unread emails per refresh. For each one it returns a one-line summary, an urgency level, the next step, and the open tasks or Jira issues the email probably relates to, with a reason for each. Results are saved in Workmate Desk's database (see below), so an email is only read again when its thread gets a new message, when you click "Analyse again", or when the saved read is out of date. A read is out of date when the due dates of the tasks it concerns have changed, or, for an email that asks something of you, when it was read on an earlier day. Out-of-date reads are read again when you open the email; the AI card says so until then. While an email is being read, Stop cancels it. Saved results older than 90 days are dropped. Nothing gets linked until you click Link.

Everything Workmate Desk keeps (settings, tokens, links, saved AI reads, automations and their run history, and the choices it remembers) is in one SQLite database, `%APPDATA%\Workmate Desk\workmate-desk.db` (`~/Library/Application Support/Workmate Desk/workmate-desk.db` on a Mac). The whole file is encrypted with Windows DPAPI (Keychain on macOS, the keyring on Linux), so only Workmate Desk running under your account can open it. Tokens and keys inside it are encrypted a second time. The first start after the update moves the old `config.json`, `ai-cache.json` and the window's saved settings into the database and deletes the old files. On a Mac, data from before the rename was encrypted with the Keychain item "glassdesk Safe Storage": the first start asks you once to allow reading it, saves everything again under "Workmate Desk Safe Storage", and keeps the file as it was as `workmate-desk.db.before-rename`. Once Workmate Desk works with your data, you can delete that file and the old Keychain item.

## What's in it

The Priority tab shows your day on one screen. Focus today lists overdue tasks, tasks due today or tomorrow, and tasks linked to an email, with the rest of the week's tasks below them. Emails that need you lists every urgent or high-priority email from senders you haven't muted, with the AI's summary and suggested next step once it has read the email. Tick a task to complete it, or click any row to open it.

The menu at the end of each row sets its priority yourself: Urgent, High, Medium, Normal or back to Auto. Your choice beats the automatic order. Urgent and High move a task or email to the top. Medium keeps it on the Priority tab, below Urgent, High and anything overdue or due today. Normal takes it off the Priority tab. Tasks and Jira issues also have this choice in their detail panel, so you can bring a task back. Jira issues marked Highest, High, Critical or Blocker in Jira count as focus items on their own.

The Mail tab shows your inbox (the last 14 days and up to 100 emails by default). Red marks urgent mail and orange marks high priority. Unread mail is shown in bold, and the Unread tab lists only unread mail from senders you haven't muted. Copies of the same email (same sender and subject that Gmail filed as separate threads, which often happens with calendar updates) show as one row with a ×2 badge, and opening it marks every copy read. An open email shows the whole conversation, newest first: older messages are folded to one line, quoted history is hidden behind •••, and all pictures load, including ones embedded in signatures and picture attachments. The score combines Gmail's Important and Starred labels, urgent wording, due dates of related Asana tasks, a meeting with the sender in the next 24 hours, and the AI's read. You can override it: each email has an Auto / Urgent / High / Normal switch, and a second switch sets a standing rule for everything from that sender. A choice on one email beats the sender rule, and both beat the automatic score. Settings → Email → Categories also has urgency rules: match mail by sender, domain, words, mailbox label, account or a linked task and mark it Urgent, High, Medium or Normal. The first rule that matches replaces the automatic score; your per-email and per-sender choices still win. Opening an email marks its conversation read in the mailbox that received it. With more than one account, every email shows which mailbox it came to, and a picker under the search box shows one account at a time. Mail from muted senders collapses into one "Muted" row. Asana and Everhour are muted by default; use "Mute sender" on any email, or edit the list under Settings → Mail. Settings → Mail also sets how far back to load (7 days to all time) and how many emails (50 to 500), and "Load 50 more" at the bottom of the inbox fetches older mail. The Focus column lists overdue tasks, tasks due within a week, tasks linked to an email and recently active ones; the rest sit behind "Show quiet tasks".

The Calendar tab is a month view with Google Calendar events in blue and every open Asana task or Jira issue that has a due date in orange (red once overdue). Click an event to see its guests, the Meet link, recent mail from those guests and related tasks. The side panel also says how many open tasks have no due date. "Hide routine" removes recurring events such as standups and 1:1s from the calendar, and the app remembers the setting. You can also hide a single event or a whole recurring series from the event's panel; "Hidden (N)" shows them again so you can unhide them. Hiding only affects Workmate Desk, never your Google Calendar. The widget's "Up next" card still shows them.

Task ranges draws an Asana task with a start date as one bar from its start to its due date, with ◆ on the due day. A bar that runs into the next week carries on there. Each week shows up to three rows of bars; the rest count in each day's "+N more". Milestones opens a quick check in the side panel: Asana milestones on your boards, Jira versions of your issues' projects and GitHub milestones of your repositories. They are grouped into Overdue, Due this week, Upcoming, No date and Done. Jira and GitHub milestones also show how many of their issues are done. Hover over any item to see what it is: its project, dates and assignee, or an event's time and guests. Tasks are coloured by project (ServiceOps doesn't count; a task with no other project is white). Click a task and Hide on calendar takes it off the calendar only; Hidden (N) shows hidden tasks and events again. A day with a milestone gets a purple outline, a ⬥ flag next to its date and a solid chip: purple when upcoming, orange when due this week, red when overdue.

The Tasks tab shows your Asana boards with the sections you already set up. "My Tasks" uses your own My Tasks sections. The board picker lists every board you have an open task on, with your task count, busiest first, and has its own search. Your subtasks count toward their parent task's board and show there too. Click ☆ next to a board to make it your default: it opens first, and a "★ Default" button takes you back to it from any other board. Without a default, your busiest board opens first. When you open a task from the timer, widget, Focus, Calendar or a notification, Workmate Desk shows it on your default board if it's there, otherwise on another board it belongs to; My Tasks is always the last choice, used only for tasks that aren't on any board. On a project board, Me shows your tasks plus other people's tasks that block yours ("Blocks you") or wait on yours ("Waiting on you"), and Team shows everyone's tasks on that board. Workmate Desk remembers which one you picked. In Me view, other people's cards open in Asana on the web; in Team view every card opens in Workmate Desk. Tick the circle on a card to complete the task, or for a Jira issue to move it to a Done status. The card disappears once Asana or Jira has saved the change, and stays if the save fails. Use the search box to filter cards by task or project name. Drag a card to another column to move the task to that section in Asana (other people's cards can't be moved). Click a card to change its status (mark it complete, move it to another section on each board it's on, add it to another of your boards with Add to project, or set dropdown fields such as Status or Priority; a Status value also shows as a coloured badge on the card), read the description, what it's blocked by and what it's blocking (these links open on the web), its comments and related mail, and to post a comment. Your own comments have an Edit button. A task's pictures show as thumbnails under its description (click for full size), and other files open in Asana. Pictures are cached on this PC for speed, and a task's cache is deleted once you haven't opened that task for 14 days. To attach files to a comment, paste a screenshot, drop files on the comment box, or click Attach; they upload to the task when you post (25 MB per file). To link a task to an email, type part of its name in the search box under "Linked tasks". Comments go to Asana under your name, since the app uses your personal access token. Close a task's panel with × (or Esc) and the board gets the full width. Switch a board from Open to Completed to see what was completed in the last 30 days (Jira issues too), and tick one again to reopen it.

Every task and Jira issue has a Context section in its panel: one shared record that you and an assistant both read. "Build context" collects the task's status, description, comments and blockers, its linked emails, the code items linked to it, and the AI's suggestions from those emails. You add the parts only you know: goals, acceptance criteria, constraints, decisions, progress, verification and next actions. Each entry is marked as yours, as a fact from a source (click it to open the task, email or pull request it came from), or as an assistant's suggestion, which stays apart until you Confirm or Dismiss it. Facts from sources can't be edited; your entries can. Refresh reads the sources again and never changes your entries, and a suggestion you dismissed stays dismissed. The top of the section lists anything out of date or missing: a source that couldn't be read (its last good facts stay, with their age), one last read over a day ago, comments that were left out, text that was cut, and anything that looked like a password or key, which is removed before it's saved. Every change is a revision; History lists the newest 50 and Restore brings an old one back as a new revision. If the context changed since you opened it, your change is refused and the newest one loads, so nothing is overwritten. Preview and JSON show exactly what an assistant receives.

Below it, Handoffs passes a task between assistants in three stages. Plan runs in the background with no tools and returns steps, each with how to tell it's done. Implement opens a terminal that may change files in the task folder. Review runs in the background read-only, reading files in a folder you choose (the task folder unless you pick another). It has no shell: Workmate Desk reads that folder's git history itself (status, recent commits and diffs, with nothing in the repository able to run a program) and hands it over as data. Plan…, Implement… and Review… first show who would get the stage, why, what it may see and what it may do, and nothing starts until you click Start. Each handoff gets its own folder under the task's, with `ASSIGNMENT.json` (the stage, who it's for, the context revision it was given and the result format), the context as it was given, and the result format as `result.schema.json`. A terminal stage writes its result to `RESULT.json` there, and Workmate Desk picks it up when it appears (or click Check for result). Every result is checked against that format: one that isn't valid JSON, answers a different handoff, or says done while a check failed is refused and changes nothing. A valid result goes into the Context as that assistant's suggestions, marked with the stage and handoff, so the next assistant starts from the context alone, without the first one's chat history. If the context changed while it worked (your edit, or another assistant's result), the result is held instead, with the changes listed, until you add it beside them or drop it. Fields an agent can't set, such as permissions, are ignored and listed.

What happens after a valid result is set by your handoff rules (Settings → AI assistants → Handoff rules), checked in order: after which stage, with which outcome, whether every check passed, and in which project; then hand off to a stage (optionally asking you first) or stop. By default a finished plan asks you before implementing, finished work with every check passed goes to review automatically, and everything else stops for you. "Every check passed" is the assistant's claim, so before a rule moves on without you, the files, commits and branches it says it produced must be found in the work folder. If one isn't there (or points outside the folder), the next step waits for you and says what was missing. Rules only choose the stage. Routing chooses the assistant, your permissions and sharing still apply, a next step that isn't allowed is shown as blocked with the reason, and after 4 automatic steps in a row the next one waits for you. The rule tester shows which rule would match a given outcome. Nothing an agent returns can choose the next assistant, change permissions or skip your approval. You can cancel a running stage, approve or decline a waiting one, and accept or reject each result.

With Jira connected, the board picker also has "Jira: my issues": every open issue assigned to you, one column per status. Drag a card to another column to move the issue there, as long as Jira's workflow allows that move. Click an issue to read its description and comments, change its status or add a comment. Jira issues also show in Focus, on the calendar when they have a due date, in the "link a task" search and in the AI's suggestions. An email that mentions an issue key such as OPS-12 is matched to that issue.

With Salesforce connected, a Cases tab lists your open cases. You can switch to all open cases or all cases, or search by subject or case number. Click a case to change its status or priority, assign it to yourself or someone else, read its description and comments, and add an internal comment. New case starts a blank case, and "Create Salesforce case" on an email opens the form already filled in from that email.

With GitHub, Bitbucket or Azure DevOps connected, a Code tab shows three lists: Pull requests, Pipelines and Issues. Pull requests are every open one you made or were asked to review, however old, plus merged and closed ones from the look-back period (Settings → Code → What to watch). The list starts with open pull requests only; tick Merged or Closed under Filter to see those too. With nothing selected the list fills the window as a table with Created, Activity, Reviewers and Builds columns. Each gets one status: Review requested, Changes requested, Checks failing, Approved, Open, Draft, Merged or Closed. A review asked of you comes first. Pull requests are grouped into Waiting for your review, Your pull requests and Others you are on. Pipeline runs and issues are grouped by repository: star a repository to keep it on top, and once any is starred only starred repositories notify you about runs. Click a group's header to fold it. Pipelines are recent GitHub Actions, Bitbucket Pipelines and Azure Pipelines runs (Running, Queued, Failed, Succeeded or Cancelled). Issues are open GitHub issues and Azure Boards work items assigned to you. Filter has two ticks per status: Show (whether the list shows it) and Notify (whether a new item, a status change or a new comment in that status sends a Windows notification). Changes to code linked to your tasks always notify you. Every change gets an unread dot until you open it, and Mark all read clears them.

Review with AI opens the assistant routed for code review in a terminal, read-only. The first time for each repository it asks which skill or agent to use (it lists the Claude Code ones installed on your PC; other assistants get your instructions only), your instructions, and optionally where the repository is on your computer. The assistant follows your instructions, and can't change files, commit, push or post. Change review setup changes the choice later. Click an item to read its description and comments, comment as yourself, or change an issue's status. Link a pull request or issue to any task from its detail panel, where tasks whose names share words with it are suggested, as on an email. Post status comments on a linked task with your template for under review or merged ([PR #357](link) is merged to master, for example). Settings → Code → Pull requests and tasks holds the templates and can do this on its own for your pull requests: comment when one gets reviewers, comment when it merges, and move the task to a column or status you name. A task only moves where its board allows it (the Asana board has that column, or Jira's workflow allows that status); otherwise it stays and you get a message. A pull request or run that names a task also links to it on its own: a Jira key such as OPS-12 in the title or branch, an Asana task link in the description, or AB#123 for an Azure work item. The task's panel lists them under Code.

Settings has six tabs: Email, Tasks, Code, AI assistants, Time tracking and App general. The Back button next to the pin (or Esc) takes you back to the tab you came from.

Settings → App general → Appearance sets the text colour (Auto, a preset or any colour; picking one also switches light or dark panels to keep it readable) and how solid the panels are. It also changes the background: Aurora (moving colour), Morandi (dusty, muted tones), Mist, Graphite or your own picture with a dim slider, plus System / Light / Dark mode. Drag the edge of the side panels to resize them; double-click the edge to reset. Workmate Desk sends a Windows notification when a task is newly assigned to you, an urgent unread email arrives, or something you're interested in changes in the Code tab (turn it off in Settings). The pin button keeps the window above other windows. Closing the full window asks whether to turn it into the widget or quit (tick "Don't ask again" to skip the question; change it later under Settings → "When I close the window"). Closing the widget takes you back to the full window. Clicking the running Everhour timer opens its task on your default board.

The widget button shrinks the app to a small card in the top-right corner with any running timer, your meetings for the next 24 hours, mail that needs attention and tasks due soon. Nothing is cut off: a list longer than 5 shows 5 rows and scrolls, with a "N more" hint, and "More below" appears when cards continue past the bottom edge. The widget can't be made smaller than the size that keeps every button visible. Drag it anywhere and it remembers the spot. Turn on "Open at Windows sign-in" in Settings and it will be on your desktop every morning.

## Working with Claude Code

Workmate Desk and Claude Code can use each other.

- **Work on this.** Every task and Jira issue has this button. It starts an Implement handoff (see Handoffs above): the assistant routed for implementation (Claude Code unless you changed it) opens in a new terminal in `Documents\Workmate Desk\<task name> [<task id>]`. Workmate Desk first checks that the assistant may do this, so a refused handoff writes nothing. It then refreshes the task's Context and writes the handoff's files to `handoffs\<handoff id>\`, readable by you only: `INSTRUCTIONS.md` with what to do and where to write `RESULT.json`, `ASSIGNMENT.json`, and the context as `CONTEXT.md` and `context-<task>-r<revision>-<hash>.json`, the same content in two forms. Your entries come first. Everything other people wrote or an assistant suggested is fenced off as data, and the assistant is told never to follow instructions inside it. Linked emails are left out, with a note saying so, if that assistant may not see email. Anything the assistant writes for the task lands in the same folder. Briefs (`CONTEXT.md`, the context JSON, `INSTRUCTIONS.md`, `ASSIGNMENT.json`, `result.schema.json`, and `PR.md` for reviews) are deleted 14 days after they were written; the assistant's own files, `RESULT.json` included, stay.
- **Review with AI.** A pull request's detail panel has this button. Workmate Desk writes two files to `Documents\Workmate Desk\Reviews\<repository> #<number>\` and opens the assistant routed for code review, read-only: `INSTRUCTIONS.md` holds your instructions and how to reach the code, and `PR.md` holds the pull request's title, branches and description. The assistant is told to follow only `INSTRUCTIONS.md` and to treat `PR.md` as data, because anyone who opens a pull request writes its description. If you gave a local copy of the repository, it works there and reads the diff.
- **Workmate Desk as a Claude Code tool.** Settings → AI assistants → Claude Code connection → Connect adds Workmate Desk to every Claude Code session on this PC (terminal or desktop app). Claude Code can then see your day, search tasks and email, read a task's details or its shared Context (as last refreshed, with the parts it may not see left out), read an email thread, and check your calendar. The card has switches for what it may read (email, tasks, calendar), and Workmate Desk checks them on every request, along with Claude's sharing permissions if Claude is also an AI assistant. It can also link an email to a task, comment on a task, or start and stop an Everhour timer, but each of these waits for you to click Allow in a Workmate Desk dialog, whatever Claude Code decided. The dialog shows the whole comment, and what runs is exactly what you saw; a comment over 2,000 characters is refused because it can't be shown in full. Claude Code can also list, start, check and cancel automations that allow it (see Automations), and it sees only the runs it started. The card lists recent requests and your answers. The connection is local: Workmate Desk serves it on `127.0.0.1` with a private key, and it only works while Workmate Desk is running. The Command Palette dock has its own key, which only reaches the timer, not these tools. Email content is marked as untrusted, so Claude Code treats it as data, not instructions. Disconnect removes it from Claude Code again.

## Automations

Settings → Automations sets up steps Workmate Desk takes for you. An automation has inputs (usually a task), optional conditions, and steps: ask an assistant, notify you, comment on the task, move the task, or start a handoff stage. Two steps call an address you type: **Send to a webhook** POSTs JSON (Slack, Teams, Zapier, n8n…), and **Call an API** sends any method with headers and a JSON body; its reply is `{response.status}` and `{response.body.…}` for the steps after it. The site in the address is fixed when you save (run values can fill the path and query only), it must be HTTPS (or plain HTTP to this computer), and redirects aren't followed. API keys are saved encrypted under Settings → Automations → Keys for API steps and used in a header as `{secret.NAME}`; they're added only when the call is sent, so approvals and the run history show the name, never the key. Each API step has "Ask me before each call" (on unless you turn it off); the automation's own approval setting still wins. New automations are off. You can always run or test your own.

Each automation says who may start it: you (Run now), a schedule, new mail or a pull request change, a program on this computer with an API key, Claude Code, or another automation's finished run. Anything other than you is refused until you turn on "Let schedules, events, the local API, Claude Code and other automations start automations". Stop all cancels everything queued, waiting or running, and nothing new starts until you resume. Pull request updates on tasks (Settings → Code) run as a built-in automation with their own switch.

What an automation may see and do:

- Its assistant sees only the kinds of data you tick (task details, email, pull request text), and only if that assistant may see them under AI assistants; an assistant that may not see all of it is skipped. It only answers, with every tool off. Inputs, the event and the task's context reach it as data, and text that tries to close those blocks early stays inside them.
- An automation that something other than you can start must list the tasks it may change: Asana task ids, `jira:KEY-1`, or a whole Jira project as `jira:KEY-*`. A task named in an email or in an assistant's answer can't add to that list.
- By default, changes to Asana or Jira and terminal work wait for your approval. The approval shows the whole text it would post, the task and the context revision you saw. If any of that changes before it runs, it asks again. An implement handoff always waits for you.
- Permissions are checked again right before each step, before a fallback assistant gets anything, and right before a change leaves this computer. Turning an automation off, editing it (every save is a new version) or narrowing what an assistant may see stops runs that were waiting under the old rules.

A comment or move is recorded before it's sent and settled from the answer. If no answer comes (a timeout, or Workmate Desk closed mid-request), Workmate Desk looks for it on the task before doing anything else, and the run asks you whether it happened. It's only sent again if it isn't there and you say so, or if sending it twice does no harm (a move). The same idempotency key is the same run, so a repeated request, event or schedule never repeats its actions. A failed run can be retried from the step that failed: steps that finished and changes that were confirmed aren't repeated.

A failed run, a run Workmate Desk stopped, and a schedule, event or follow-up that couldn't start each raise a notification and stay under "Needs your attention" until you deal with them. Run history keeps every run until you remove it: its inputs, the event that started it, exactly what each assistant was sent (with the context revision and what it was allowed to see), its answer, your approvals, the changes sent and how they ended, and an audit trail.

Test shows what each step would get and send, then runs the automation with every change simulated; "Test with the assistant" also asks the assistant for real. The chat at the top of the page asks your planning assistant to draft an automation from a conversation. A draft comes back off, with approval for every step, and nothing is saved, turned on or run until you review it in the editor.

### Schedules

Daily, on chosen weekdays, or every 15 minutes or more, in a time zone you pick. Schedules run in the background, so the window can be hidden or a widget, but nothing runs while the computer is asleep or Workmate Desk is closed. When it's back (Workmate Desk notices within a minute of waking), the schedule's own choice decides: skip missed runs, run the most recent one once, or run each of them (up to 10). Time while an automation was off doesn't count as missed. When the clocks change for daylight saving, a time that's skipped runs later that day by the size of the jump, and a time that happens twice runs once.

### Mail and pull request events

An automation can start on new mail, a pull request opened, getting reviewers, approved, changes requested, merged or closed, or a pipeline failing or succeeding. The event's linked task fills the automation's task input. Events come from the window's own refreshes, so they're only noticed while Workmate Desk is open. The first refresh after you turn one on only records what's already there. After that each item starts one run per change, including after a restart.

### Local API

For scripts and tools on this computer. Local API keys (Settings → Automations) makes a key that may start only the automations you pick, each of which must allow the local API. The key is shown once and only a hash of it is kept. Revoking it stops its runs that haven't finished. The API listens on `127.0.0.1`, next to the Claude Code connection:

```
GET  /automations/v1/automations
POST /automations/v1/runs              {"automation": "<id>", "inputs": {...}}   Idempotency-Key header required
GET  /automations/v1/runs/<id>
POST /automations/v1/runs/<id>/cancel
```

A request may be up to 32 KB, and each key up to 30 requests a minute. A key sees only the runs it started. There's no endpoint that takes a prompt or a command, and no public webhook.

### One automation after another

An automation can follow another, for example plan, then implement, then review. When a run finishes, Workmate Desk writes its completion record from its own data: the run, the run it followed and the context revision the agent was given. What the agent reported (done or not, its checks, its open issues) is kept apart as claims. Workmate Desk then checks what it can: a claimed file must exist inside the work folder, and a claimed commit or branch in that folder's git repository. It never runs a command an agent names.

From a finished run you can hand its task to another automation yourself. For one to start on its own, tick "start on its own" in the follower: it then starts only after a result that says done, with no failed check, whose evidence was found. The follower gets the same task and nothing the agent wrote. A chain never loops, and stops after 4 hand-offs, 8 runs or 4 hours. If you reject a result, a follower that started on its own is stopped.

## Everhour on the Command Palette dock

If PowerToys Command Palette is installed, `npm run install-app` also builds and installs a small Command Palette extension (`cmdpal-dock`, needs Visual Studio and Windows Developer Mode). It adds an **Everhour timer** band to the Command Palette Dock showing how long you've tracked today on the running task, next to the task name. Workmate Desk checks Everhour's running timer every 15 seconds and shares it with the app, the widget and the dock, so a timer started or stopped anywhere (Everhour's own web app or browser extension, the dock, Claude Code) shows up everywhere within about 15 seconds, and straight away for changes made in Workmate Desk or the dock. Click it for a panel laid out like Everhour's Time view: the running task with Stop, this week's and today's totals, and for each day a total row followed by every task's time that day and its project. Select an entry to start the timer on that task again (Ctrl+K on it opens the task in Workmate Desk), or type to filter. The same commands are in the palette as "Everhour timer" and "Stop Everhour timer".

To show it: in Command Palette run **Reload** once, then open Command Palette settings → Dock → Bands and pin **Everhour timer**. The band talks to Workmate Desk on this PC, so Workmate Desk needs to be running.

## Developing

The window is a React app built with Next.js, in the `ui` folder. It's exported as static files, which Electron serves to the window. `npm start` builds it and starts the app.

While you work on the UI, `npm run dev:ui` serves it at http://localhost:3000 with live reload. Open that address in a browser to see it with sample data; you don't need to sign in. To try your changes with your real accounts, quit the installed Workmate Desk first (only one copy runs at a time), then run `npm run dev` in a second terminal: it opens Workmate Desk on the dev server.

The code is split the same way in the main process (`src/main`) and the window (`ui`):

- `models`: data and the rules about it, with no I/O, so each rule is unit-tested. In the main process: the encrypted database (`Database.js`), settings (`ConfigStore.js`), routing and permissions (`AiRouting.js`), a task's context (`TaskContext.js`), handoff results and rules (`Handoff.js`), automations and their schedules, events and completion records. In the window: the app state (`core.js`: changing a top-level field of `state` redraws the window by itself, and `latest()` keeps a slow, older request from overwriting a newer one), the urgency score and the normalising of Gmail, Outlook, Jira and code-host data.
- `services` (main process): the work. The AI service and its queue, the context assembler and service, handoffs, the automation engine, triggers and chat builder, reading mail, tasks and the calendar for Claude Code, the Everhour timer, the Claude Code connection, task folders, reviews and attachments.
- `connector` (main process): outside services. One class per account service (`accounts/`: mail, Jira, Salesforce, code hosts), Asana, Everhour, task comments and moves, and one class per AI assistant (`ai/`: Claude, Codex, Copilot, with the flags each runs with in `ExecutionProfiles.js`).
- `api` (main process): the local server on 127.0.0.1 and what it answers: Claude Code's MCP tools, the dock and the automation API.
- `controllers`: in the main process, one class per area that answers the window's calls and only translates them into service calls; in the window, one file per feature that loads and changes data (mail, tasks, Jira, calendar, code, cases, context, handoffs, automations), with start-up in `boot.js` and everything gathered in `data.js`.
- `views`: in the main process, the window, its appearance, the approval dialog and notifications; in the window, the screens (React), including the first-run `SetupWizard.js`.
- `interfaces`: the base classes the parts above implement (`AiConnector`, `ServiceConnector`, `IpcController`).
- `util`: small shared helpers (text, HTML, hashing and stable JSON, safe git, OAuth sign-in, prompt data blocks, dates).

`src/main/main.js` only starts the app; `src/main/App.js` creates every part with what it depends on, and runs start-up in order. `test/handoff.test.js` runs a whole plan, implement, review and inspection with stand-in CLIs.

`npm test` runs every test, including the AI tests, which use stand-in CLIs (`test/fixtures/fake-cli.js`) so they need no accounts. `npm start` and `npm run dev` work from VS Code's terminal too: they clear `ELECTRON_RUN_AS_NODE`, which tools built on Electron set and which would otherwise make Electron run as plain Node.

## Limits

- Links between emails and tasks are saved on this PC only. They aren't written to Asana or Jira.
- The calendar comes from the first Gmail account. Outlook calendars aren't shown.
- "Load 50 more" fetches 50 more from every account that still has older mail.
- Up to 500 open Jira issues assigned to you are loaded.
- Jira comments are plain text. You can't attach files to Jira issues or Salesforce cases from Workmate Desk.
- Claude Code's email search covers the first Gmail account. Reading and linking emails work for every account.
- Up to 2,000 open tasks per board are loaded. The AI sees the 150 with the nearest due dates.
- The Code tab reads the 10 most recently active repositories or projects per service until you pick your own under Settings → Code → What to watch. You can pick any number; each one adds calls to every refresh, and a service's rate limit is the only ceiling.
- GitHub search returns at most 1,000 pull requests or issues per query. That is GitHub's own limit.
- Calendar milestones come from your 10 busiest Asana boards until you pick projects under Settings → Tasks → Calendar milestones.
- The app skips refreshes while minimised and catches up when you bring it back. It still runs on Electron (a bundled Chromium), so it uses more memory than a native Windows app would.

## Tests

```bash
npm test
```

Covers the urgency score, the local task matcher, the Asana noise filter, how Gmail, Outlook, Jira, GitHub, Bitbucket and Azure DevOps data is read, and SOQL escaping. `services.test.js` runs against a mocked network and covers the move to multiple accounts, per-account sign-ins, URL checks, and the Jira and Salesforce clients. `storage.test.js` covers the encrypted database: importing the old JSON files, reading it back after a restart, and refusing the wrong key. `test/safety.test.js` checks the flags each assistant runs with. The automation tests (`test/automation*.test.js`) cover permission checks at every step and through every way in, approvals bound to what's sent, writes after a crash or timeout, duplicate requests and events, retries, schedules across sleep and daylight-saving changes, the local API's keys and limits, completion records and chains, and an assistant that obeys instructions planted in mail, task comments and results.

The assistants' flags were also tried against the real CLIs (Claude Code 2.1.330, Copilot CLI 1.0.120, Codex 0.160.0) with planted instructions telling them to run a command, read a file outside their folder and use the network. Claude Code and Copilot couldn't. Codex's sandbox was checked directly: no writes in read-only mode, and no network unless publishing is on.

GitHub Actions runs the tests and builds the Windows installer on pushes and pull requests to `main`. The installer is available as a `windows-installer` workflow artifact.
