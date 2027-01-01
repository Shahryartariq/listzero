# Changelog

Notable changes to Listzero. Dates are when the change reached the live site.

## Unreleased

- Signing in with a passkey always asks for your fingerprint, face or PIN, not only for a touch of a key.
- For the owner only: Mission Control, a private page at `/manager` that shows AI agents working on Listzero and takes
  the answers they wait for. It is off until it is set up, and nothing the agents make goes live without the owner's yes.

## 1.1.0 (2026-12-25)

Listzero still works with no account and no connection. This release adds an optional account that keeps your tasks
the same on every device, shared lists for a few people, reminders, and quicker ways to plan a day.
Try it at [listzero.vercel.app](https://listzero.vercel.app).

### Accounts and sync, optional

- Sign in with email and password, a username and password, Google, or a passkey.
- Email confirmation, password reset by email, and refusal of passwords known from data leaks.
- Two-factor codes from an authenticator app, with backup codes.
- Tasks and lists sync between devices, including changes made offline.
- Guests and accounts each have their own tasks. Signing in with guest tasks asks once whether to add them to the
  account; signing out takes the account's tasks off the browser and shows the guest tasks again. Two people who
  share a browser never see each other's tasks.
- A front page that says what Listzero is, with a working Today to try, and the ways in: as a guest, with Google,
  or with email. Someone already signed in goes straight to Today.
- The browser is asked to keep Listzero's data (persistent storage) once the first task is saved.
- An Account page (profile, password, two-factor, passkeys, Google, signed-in devices, sign out, delete account)
  and an admin page for managing accounts.
- Without the server settings, nothing changes: no sign-in is shown and tasks stay in the browser.

### Shared lists

- Share a list with a few people. Make a new shared list, or move one of your own lists there with its tasks.
- A Share dialog like Google Drive's: invite people by email, or let anyone with the link join (after signing in).
  Each person can edit or only view. The owner can change roles, remove people, hand the list on, make a new link
  or delete the list for everyone.
- Someone invited chooses to join or decline. Until they join, they see the list's name but none of its tasks.
- Start means "I'm on it": the others see who is on a task, and finished tasks show who finished them. A task
  someone else is on can be taken over.
- Shared tasks stay in their list: never in Today, Upcoming, Board, the Focus queue or backups. Search finds them
  and Focus works on one.
- Changes show for the others within about ten seconds while the list is open, and offline edits go out later.
- Deleting an account deletes the shared lists it owns, and says which first.

### Admin panel

- Admins sign in at their own address. The panel shows the numbers at a glance, who is online now, everyone
  (searchable and filterable), and one person's details: sign-in methods, two-factor, devices, and counts of their
  tasks and lists, never the tasks themselves.
- To anyone who isn't an admin it is a page that doesn't exist, and search engines are told not to index it.
- Only the addresses in `ADMIN_EMAILS` are admins, checked at every sign-in and server start; roles can't be
  changed from the app. With Google sign-in on, the admin signs in with Google only.

### Easier to use

- **Plan my day:** goes through leftover and Inbox tasks one at a time (today, tomorrow, next week, done, delete
  or not now), then shows what Today holds and how long it should take.
- **One day menu everywhere:** Today, Tomorrow, This weekend, Next week, No day or a date, each with its date. On
  a computer, a row opens it from its calendar button, the `W` key or a right-click.
- **Phone gestures:** swipe a task right to finish it, left to choose its day.
- **Select several tasks** (Ctrl- or Shift-click, or a long press on a phone), then give them a day or a list,
  finish them or delete them together, with one Undo.
- **Reminders** at a task's time or a few minutes before: in the app while it is open. For signed-in accounts
  they can also reach a closed app as notifications, on copies whose server is set up to send them.
- **Add from anywhere:** the installed app's icon has "Add a task", and other apps can Share to Listzero.
- A task added to another page says where it went, with a **Show** button.
- The Inbox holds only what isn't planned yet: tasks with no day and no list.
- Change the email address on an account. The old address approves the change, then the new one confirms it.
- A contact address on the front page and in How it works, on copies that have one. Replies to Listzero's emails go
  there too.

### Front page and search engines

- The front page says who Listzero is for, with pictures of Today, Plan my day and Focus.
- The front page and How it works show their text at once, before the app has loaded, and can be read with
  JavaScript off.
- Search results and AI tools get the facts right: `llms.txt` and the structured data now mention accounts, sync,
  shared lists and reminders, descriptions are short enough to show in full, and the sitemap gives the date each
  page really changed.
- Search engines are told not to list the app's own screens before any script runs, not only after.

### Fixes: nothing gets lost

- Tasks are never lost at the limit of 5,000 tasks or 100 lists. Adding past it says so and keeps what was typed;
  a repeating task still moves on without its copy in Done; and a copy over the limit drops its oldest finished
  tasks, never open or new ones. Before, the newest tasks over the limit vanished on the next visit, and from the
  account too.
- A task added in the moment the app finds out you are signed in, or while a sync finishes, is never lost.
- Sharing one of your own lists while still using it loses nothing: a task added, changed, finished or deleted while
  the list moves to Shared goes along. Before, it could vanish.
- Signing in on another device with a large account keeps every task in its list. Before, when the account came
  down in more than one part, tasks could arrive before their list and drop out of it, on every device.
- Steps are saved as you type, like the task's name; before, pressing Escape lost a step's new name. An open task
  shows changes made in another tab or on another device.

### Fixes: sync between devices

- Sync merges a task field by field, like shared lists: a change made offline on one device no longer undoes a
  newer change to another field on another device (renaming a task on a phone kept the laptop's tick, instead
  of bringing the task back). A task deleted on one device stays deleted.
- Two devices changing the same task never undo each other's edits to different fields, also when many changes are
  waiting to be sent or an edit is made while a sync is running.
- Sync no longer gets stuck on tasks with long notes or many steps: changes go up and come down in batches sized
  to fit, for your own tasks and shared lists, and sharing a long list sends its tasks the same way.
- A half-copied emoji or a hidden null character in a task no longer stops the whole account from syncing.
- Opening the app syncs once instead of twice.

### Fixes: shared lists

- Undo in a shared list takes back only what you did. It no longer removes tasks others added meanwhile, or reverts
  their changes.
- Shared lists: the link in an invite email leads to the list after signing in, not to Today; a list opened without a
  connection shows the copy kept on the device, and says when it is out of date or has changes waiting; people who can
  only view have nothing to press in the table and the calendar either; and finished tasks can be found under the
  list ("Show finished"), brought back or cleared.
- Two tabs with the same shared list no longer write over each other's changes, and each shows what the other did.
- A shared list that can't be synced no longer stops the others, and says why.
- Someone made view-only in a shared list while their edits waited to sync now sees the list as it is, instead
  of keeping edits that could never be sent and syncing again and again.
- Signing out says when changes to shared lists have not been sent yet.
- Join links say what is wrong: sign in, already signed in, offline (with Try again), or a link that no longer
  works.
- A shared list keeps to its 10 people and always has exactly one owner, also when two changes come at the same
  moment. The role of someone still invited can be changed in a full list.
- Share invites are limited to 20 an hour per person and aren't sent twice to someone still invited; changing the
  email and deleting the account are limited to 3 tries in 5 minutes.

### Fixes: reminders, dates and accounts

- Reminders reach every device at its own time ("10 minutes before" on the laptop, "at the time" on the phone), and
  one that could not be sent is tried again.
- Reminders stop reaching a device once its session ends, whether it signed out itself, was signed out from
  another device, had its password reset or simply expired. Before, only signing out on that device stopped them.
- Monthly repeats keep their day: Jan 31 → Feb 28 → Mar 31, not Mar 28.
- "every weekday 9am" typed on a Friday afternoon or at the weekend starts on Monday, and "every monday 9am" typed
  on a Monday at 10 starts next Monday instead of being late at once. "29 feb" finds the next leap year.
- A day picked from the calendar in another year shows once in the day list ("3 Jan 2027"), not followed by the
  same date again.
- Signing up with an address that already has an account sends an email with a way in, instead of nothing. An address
  that someone else signed up with and never confirmed can be taken back by its owner the same way.
- Emptying the username on the Account page says that it can't be removed, instead of "Saved."

### Fixes: everyday use

- Faster with a long history: ticking and typing take about half the time with 1,500 tasks, and Search and Done
  show 100 tasks at a time with "Show more".
- The first visit downloads less: the About page and the Share dialog load when they are opened.
- Messages with Undo stay open while the pointer is on them or keyboard focus is in them, and close a moment after
  it leaves, so Undo can't disappear while you reach for it.
- Arrow keys, Home and End choose between options (colours, light or dark, layouts, list colours), and each group is
  one Tab stop. Ctrl+X on a task no longer finishes it.
- A phone's screen stays on during a focus timer also after switching to another app and back.
- Smaller fixes: with no room for more tasks, the calendar keeps what was typed; the Account page says when it is
  loading; the Menu page lines up on a tablet; and a reminder opens its task also when the open tab can't be moved
  to it.
- For developers: the local API, the server tests and the migration step find the migrations on Windows and in
  folders with spaces in their names.

## 1.0.0 (2026-11-16)

The first release.

### The app

- **Quick add** that reads the day, time, repeat, list, priority and length out of a sentence, shows what it
  understood as chips, and turns a pasted list into one task per line.
- **Views:** Inbox, Today (a count down to zero, carried-over tasks, an offer to lighten a full day),
  Upcoming, Board (To do, Doing, Done today), Done, Focus (one task at a time with a timer), Search, and
  your own colour-coded lists.
- **Tasks:** steps, notes, day and time, repeats, priority, colour and length.
- **Display** on every task view: list, cards, board, calendar or table; six sort orders; filters by
  priority, colour, list, in progress and quick tasks; a note that says how many tasks a filter hides.
- **Appearance:** six low-glare palettes in light and dark, soft glass surfaces, larger text, a "name
  only" mode and a no-motion mode.
- **Your data:** saved in the browser, works offline, installs as an app, syncs between tabs, and can be
  saved to and loaded from a backup file. Undo on every change that removes or moves something.

### For this release

- Visit counting with Google Analytics on the public site. It sends the kind of screen only, never task,
  list or search text; it can be turned off in Settings and is off under Do Not Track and Global Privacy
  Control.
- Search engines: structured data, share-card tags, a dated sitemap, `llms.txt`, a real page head for
  `/about`, `noindex` on the app's own screens, and a real 404 for addresses that do not exist.
- Faster first load: the theme script is inline, the service worker registers after load, and rarely used
  screens load on demand.
- Flows fixed: add a task straight onto a calendar day; a clear page for a list that no longer exists; a
  warning with a download when saved data cannot be read; a different warning when storage is full; Undo
  after reopening a task; the Focus timer says when time is up, in the tab too.
- Security: a tighter Content-Security-Policy and more response headers, `SECURITY.md`, `security.txt`,
  CodeQL scanning, and a release workflow.
