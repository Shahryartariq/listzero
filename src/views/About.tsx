import { useEffect } from "react";
import { Link, useLocation } from "react-router";
import { useAccountConfig } from "../account/config";
import { ABOUT_TITLE, useWholeTitle } from "../state/usePageTitle";

export function About() {
  const { hash } = useLocation();
  useWholeTitle(ABOUT_TITLE);
  // Whether this copy of Listzero offers accounts; the text below says only what is true here.
  const config = useAccountConfig();
  const accounts = config?.accounts === true;
  const support = config?.support;

  // A link such as /about#privacy lands on that section.
  useEffect(() => {
    if (hash.length > 1) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash]);

  return (
    <div className="view prose">
      <h1 className="title">How Listzero works</h1>
      <p className="lede">
        Listzero is a to-do list for minds that get overwhelmed by to-do lists. It asks one thing of each day: get
        Today to zero, by doing a task, moving it, or letting it go.
      </p>

      <h2>Capture first</h2>
      <p>
        Type a task the way you would say it and press Enter. Listzero reads the day, time, list, priority and
        length out of the sentence and shows what it understood as yellow chips. If it guessed wrong, close the chip
        and the words stay in the task name.
      </p>
      <table className="table">
        <tbody>
          <tr>
            <th scope="row">Day</th>
            <td>
              <span className="code">today</span> <span className="code">tomorrow</span>{" "}
              <span className="code">friday</span> <span className="code">next week</span>{" "}
              <span className="code">in 3 days</span> <span className="code">12 dec</span>
            </td>
          </tr>
          <tr>
            <th scope="row">Time</th>
            <td>
              <span className="code">9am</span> <span className="code">5:30pm</span>{" "}
              <span className="code">17:00</span> <span className="code">noon</span>
            </td>
          </tr>
          <tr>
            <th scope="row">Repeat</th>
            <td>
              <span className="code">every day</span> <span className="code">every weekday</span>{" "}
              <span className="code">every monday</span> <span className="code">monthly</span>
            </td>
          </tr>
          <tr>
            <th scope="row">List</th>
            <td>
              <span className="code">#work</span> (a new name creates the list)
            </td>
          </tr>
          <tr>
            <th scope="row">Priority</th>
            <td>
              <span className="code">p1</span> <span className="code">p2</span> <span className="code">p3</span>
            </td>
          </tr>
          <tr>
            <th scope="row">How long it takes</th>
            <td>
              <span className="code">15m</span> <span className="code">1h</span>{" "}
              <span className="code">1h 30m</span>
            </td>
          </tr>
        </tbody>
      </table>
      <p>Paste several lines at once and each line becomes its own task.</p>
      <p>
        Once Listzero is installed, press and hold its icon for <strong>Add a task</strong>, or use{" "}
        <strong>Share</strong> in another app and pick Listzero: the page or text becomes a task in the Inbox.
      </p>
      <p>
        A task with no day and no list waits in the <strong>Inbox</strong>. Give it a day or a list and it moves
        there.
      </p>

      <h2>One day at a time</h2>
      <ul>
        <li>
          <strong>Today</strong> shows a single number: how many tasks are between you and zero.
        </li>
        <li>
          When a day holds more than a full day’s worth, Listzero offers to move the rest to tomorrow. You set what a
          full day is in <Link to="/settings">Settings</Link>.
        </li>
        <li>
          <strong>Reminders</strong>: in <Link to="/settings">Settings</Link>, choose to be reminded at a task’s time
          or a little before. They show while Listzero is open; with an account they also reach a closed app.
        </li>
        <li>
          <strong>Plan my day</strong>, on Today, goes through what is left from earlier days and what waits in the
          Inbox, one task at a time: today, tomorrow, next week, already done, deleted, or not now.
        </li>
        <li>
          On a phone, swipe a task to the right to finish it, or to the left to choose another day.
        </li>
        <li>
          To change several tasks at once, select them: Ctrl-click or Shift-click on a computer, a long press on a
          phone. A bar then gives them a day or a list, finishes them or deletes them.
        </li>
        <li>
          Tasks from earlier days show up as <strong>Carried over</strong>, with one button to move them or drop
          their dates. Nothing turns red.
        </li>
      </ul>

      <h2>Getting started on a task</h2>
      <ul>
        <li>
          Add <strong>steps</strong> to a big task. The row then shows only the next step.
        </li>
        <li>
          <strong>Focus</strong> puts one task on the screen and hides the rest. “Just 2 minutes” starts a short
          timer, because starting is usually the hard part.
        </li>
        <li>
          The <strong>Board</strong> shows tasks as cards in three columns: To do, Doing and Done today. Press
          Start, or drag a card. Keeping only a few in Doing makes them easier to finish.
        </li>
        <li>
          <strong>Display</strong>, at the top of Inbox, Today, Upcoming and every list, changes how that view
          looks: a list, cards, a board, a calendar or a table. It also sorts the tasks and can show only some of
          them, for example only high priority or only quick ones. Filters hide tasks, they never delete them, and
          Reset puts everything back.
        </li>
        <li>
          <strong>Done</strong> keeps what you finished, so a slow day still shows what you did.
        </li>
      </ul>

      {accounts && (
        <>
          <h2 id="sharing">Sharing a list</h2>
          <p>
            With an account, you can share a list with a few people, for example the day’s work with a friend at the
            office. Shared lists sit under <strong>Shared</strong> in the sidebar.
          </p>
          <ul>
            <li>
              <strong>New shared list</strong> makes one. Or press <strong>Share</strong> on one of your own lists to
              move it, with its tasks, to Shared.
            </li>
            <li>
              In <strong>Share</strong>, invite people by email, or turn on <strong>Anyone with the link</strong> and
              send the link. Each person can edit or only view. You can change that, remove someone, or make someone
              else the owner.
            </li>
            <li>
              When someone invites you, the invite shows under <strong>Shared</strong>. Choose <strong>Join list</strong>{" "}
              or <strong>Decline</strong>.
            </li>
            <li>
              Press <strong>Start</strong> on the board and the others see that you are on it. Anyone who can edit
              can still tick it off, and the task shows who did.
            </li>
            <li>
              Shared tasks stay in their list. They never show up in your Today, Upcoming, Board or Focus queue,
              and they are not in your backups. Search finds them.
            </li>
            <li>Changes show for everyone within about ten seconds while the list is open.</li>
          </ul>
        </>
      )}

      <h2>Make it yours</h2>
      <ul>
        <li>
          <strong>Appearance</strong> has six calm colours, each with a light and a dark side, and a larger text
          size. None use pure white or pure black.
        </li>
        <li>
          In <Link to="/settings">Settings</Link> you can show only task names in lists, and turn the small
          animations off.
        </li>
      </ul>

      <h2 id="keys">Keyboard</h2>
      <table className="table">
        <tbody>
          <tr>
            <th scope="row">Add a task</th>
            <td>
              <kbd>Q</kbd> or <kbd>N</kbd>
            </td>
          </tr>
          <tr>
            <th scope="row">Search</th>
            <td>
              <kbd>/</kbd>
            </td>
          </tr>
          <tr>
            <th scope="row">Move between tasks</th>
            <td>
              <kbd>J</kbd> and <kbd>K</kbd>
            </td>
          </tr>
          <tr>
            <th scope="row">Finish the selected task</th>
            <td>
              <kbd>X</kbd>
            </td>
          </tr>
          <tr>
            <th scope="row">Choose a day for the selected task</th>
            <td>
              <kbd>W</kbd>, or right-click it
            </td>
          </tr>
          <tr>
            <th scope="row">Select several tasks</th>
            <td>
              <kbd>Ctrl</kbd> or <kbd>Shift</kbd> with <kbd>Enter</kbd> or a click; <kbd>Esc</kbd> lets go
            </td>
          </tr>
          <tr>
            <th scope="row">Open the selected task</th>
            <td>
              <kbd>Enter</kbd>
            </td>
          </tr>
          <tr>
            <th scope="row">Go to Inbox, Today, Upcoming, Board, Done, Focus, Plan my day, Settings</th>
            <td>
              <kbd>G</kbd> then <kbd>I</kbd> <kbd>T</kbd> <kbd>U</kbd> <kbd>B</kbd> <kbd>D</kbd> <kbd>F</kbd>{" "}
              <kbd>P</kbd> <kbd>S</kbd>
            </td>
          </tr>
          <tr>
            <th scope="row">Collapse or expand the sidebar (wide screens)</th>
            <td>
              <kbd>[</kbd>
            </td>
          </tr>
          <tr>
            <th scope="row">This page</th>
            <td>
              <kbd>?</kbd>
            </td>
          </tr>
        </tbody>
      </table>

      <h2 id="your-data">Your data</h2>
      {accounts ? (
        <>
          <p>
            Listzero is free and works without an account. Without one, your tasks are saved in this browser on this
            device and are never sent to a server. It works offline, and you can install it from your browser’s
            menu.
          </p>
          <p>
            The trade-off without an account: tasks do not sync between devices, and clearing your browser data
            clears them. Save a backup file from <Link to="/settings">Settings</Link> now and then, or sign in.
          </p>
          <p>
            <Link to="/sign-in">Signing in</Link> is optional. With an account, your tasks and lists are also kept on
            Listzero’s server, so they are the same on every device you sign in on. Changes made offline are sent
            when you are back online. Appearance and other settings stay on each device.
          </p>
          <p>
            Guest tasks and each account’s tasks are kept apart, so people who share a browser never see each other’s.
            When you sign in with guest tasks here, Listzero asks once whether to add them to your account. Signing
            out takes your account’s tasks off this browser and shows the guest tasks again.
          </p>
        </>
      ) : (
        <>
          <p>
            Listzero is free and has no accounts. Your tasks are saved in this browser on this device and are never
            sent to a server. It works offline, and you can install it from your browser’s menu.
          </p>
          <p>
            The trade-off: tasks do not sync between devices, and clearing your browser data clears them. Save a
            backup file from <Link to="/settings">Settings</Link> now and then, and load it wherever you need it.
          </p>
        </>
      )}

      <h2 id="privacy">Privacy</h2>
      <p>
        The public site at listzero.vercel.app counts visits with Google Analytics, so its maker can see whether
        anyone uses it. It records which screen was opened (for example “Today” or “a list”) and the usual browser
        details Google collects: rough location, device and browser type. It uses cookies to tell a returning
        visitor from a new one.
      </p>
      <p>
        It never sends your task names, notes, steps, list names or search words. Addresses are replaced with fixed
        ones before anything is sent, so even a list’s name in the page title stays here. Advertising features are
        off.
      </p>
      <p>
        You can turn the counting off in <Link to="/settings">Settings</Link>. It is also off when your browser
        sends “Do Not Track” or “Global Privacy Control”, and it never runs on a copy of Listzero you host yourself.
      </p>

      {accounts && (
        <p>
          If you create an account, the server stores your email, name, username, a scrambled form of your password
          that cannot be read back, your tasks and lists, and when each of your signed-in devices last synced. They
          are used to sign you in and to sync, and for nothing else. The people who run Listzero can see your name,
          email, devices, when you were last here and how many tasks you have, never what your tasks
          say. Emails that confirm your address or reset a password are sent through an outside email service, which
          sees your address and that email. You can delete the account, and everything stored with it, from the
          Account page.
        </p>
      )}
      {accounts && (
        <p>
          With reminders on and an account signed in, the server also keeps where to reach this device (a push
          address from your browser) and its time zone, and sends each reminder, the task’s name and time, through
          your browser’s push service (Google, Apple, Mozilla or Microsoft), encrypted so that service can’t read it.
        </p>
      )}
      {accounts && (
        <p>
          A shared list is stored on the server with its tasks, and everyone in it can see the names and email
          addresses of the others. Deleting your account deletes the shared lists you own, for everyone in them.
        </p>
      )}

      <h2>What it does not do</h2>
      <ul>
        <li>
          {accounts
            ? "No team spaces, comments or chat. Shared lists are for a few people."
            : "No sharing or team features."}
        </li>
        <li>No streaks, points or badges.</li>
      </ul>

      <h2>Who made it</h2>
      <p>
        Listzero is built by <a href="https://github.com/Shahryartariq">Muhammad Shehryar</a>. The code is open on{" "}
        <a href="https://github.com/Shahryartariq/listzero">GitHub</a>.
      </p>
      {support && (
        <p>
          A question, or something not working? Write to <a href={`mailto:${support}`}>{support}</a>.
        </p>
      )}
    </div>
  );
}
