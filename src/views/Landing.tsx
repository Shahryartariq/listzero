/**
 * The front page: what Listzero is, and the two ways in (as a guest, or with an account).
 * Someone already signed in here goes straight to Today.
 */
import { useState } from "react";
import { Link, Navigate } from "react-router";
import { useAccountConfig } from "../account/config";
import focusShot from "../assets/front/focus.webp";
import planShot from "../assets/front/plan-my-day.webp";
import todayShot from "../assets/front/today.webp";
import { Zero } from "../components/TaskRow";
import { useInBrowser } from "../state/useInBrowser";
import { usePageTitle } from "../state/usePageTitle";
import { useStore } from "../state/store-context";

const DEMO = ["Reply to Sara about Friday", "Pay the electricity bill", "20 minutes on the report"];
const longDay = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" });

/** A small working Today: tick the three tasks and watch the count reach zero. Nothing is saved. */
function Demo() {
  const [done, setDone] = useState<boolean[]>(() => DEMO.map(() => false));
  const left = done.filter((d) => !d).length;
  // The build writes this page too, on some other day: the date waits for the browser.
  const inBrowser = useInBrowser();
  return (
    <section className="demo" aria-label="Try it: tick off today's tasks">
      <header className="zero-head demo__head">
        <p className="zero-head__count" data-zero={left === 0} aria-hidden="true">
          {left}
        </p>
        <div className="zero-head__text">
          <p className="title">Today</p>
          <p className="subtitle">{inBrowser ? longDay.format(new Date()) : "\u00a0"}</p>
          <p className="demo__left" role="status">
            {left === 0 ? "Today is at zero." : `${left} to zero.`}
          </p>
        </div>
      </header>
      <ul className="rows demo__list">
        {DEMO.map((title, i) => (
          <li key={title} className="row" data-done={done[i]}>
            <Zero
              checked={done[i] ?? false}
              label={done[i] ? `Mark “${title}” as not done` : `Mark “${title}” as done`}
              onToggle={() => setDone((all) => all.map((d, j) => (j === i ? !d : d)))}
            />
            <span className="row__body demo__body">
              <span className="row__title">{title}</span>
            </span>
          </li>
        ))}
      </ul>
      {left === 0 && (
        <button type="button" className="link demo__again" onClick={() => setDone(DEMO.map(() => false))}>
          Start the demo again
        </button>
      )}
    </section>
  );
}

function GoogleStart() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <>
      <button
        type="button"
        className="btn btn--quiet"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          // The account code loads only for people who use it.
          const [{ authClient }, { authMessage }] = await Promise.all([import("../account/client"), import("../account/messages")]);
          const { error: failed } = await authClient.signIn.social({
            provider: "google",
            callbackURL: "/verify-email?next=%2Ftoday",
            errorCallbackURL: "/sign-in",
          });
          if (failed) {
            setError(authMessage(failed));
            setBusy(false);
          }
        }}
      >
        <svg className="google-mark" viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
          <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z" />
          <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z" />
          <path fill="#FBBC05" d="M3.97 10.72A5.41 5.41 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z" />
          <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z" />
        </svg>
        {busy ? "Opening Google…" : "Continue with Google"}
      </button>
      {error && (
        <p className="form__error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** The three hard moments Listzero is built around, each with the screen that helps. */
const MOMENTS = [
  {
    title: "Write it down before it goes",
    text: "Type one sentence. Listzero reads the day, time, list and priority out of it, and shows what it understood.",
    shot: todayShot,
    height: 936,
    alt: "Today, with “Call the dentist tomorrow 5pm #health p1 15m” typed and read as a list, a priority, a day, a time and a length",
  },
  {
    title: "Face one thing, not a long list",
    text: "Plan my day goes through leftover tasks one at a time. Give each one a day, or let it go.",
    shot: planShot,
    height: 720,
    alt: "Plan my day, asking about one leftover task: today, tomorrow or next week",
  },
  {
    title: "Get started",
    text: "Focus shows one task and its next step. “Just 2 minutes” starts a short timer, because starting is usually the hard part.",
    shot: focusShot,
    height: 888,
    alt: "Focus, with one task on a dark screen, its two steps and a timer that starts at “Just 2 minutes”",
  },
];

function WhoItIsFor() {
  return (
    <section className="moments" aria-labelledby="who-for">
      <h2 id="who-for" className="moments__title">
        Who it is for
      </h2>
      <p className="moments__lead">
        Most to-do apps assume the hard part is organising. For a lot of people, and especially for people with ADHD, the
        hard parts are catching a thought before it is gone, facing a long list, and starting. Listzero is built around
        those three moments.
      </p>
      {MOMENTS.map((moment) => (
        <div key={moment.title} className="moment">
          <div>
            <h3 className="moment__title">{moment.title}</h3>
            <p className="moment__text">{moment.text}</p>
          </div>
          <img className="moment__shot" src={moment.shot} alt={moment.alt} width={1152} height={moment.height} loading="lazy" decoding="async" />
        </div>
      ))}
    </section>
  );
}

export function Landing() {
  usePageTitle(null);
  const store = useStore();
  const config = useAccountConfig();
  const accounts = config?.accounts === true;

  if (store.workspace.kind === "account") return <Navigate to="/today" replace />;

  const open = store.data.tasks.filter((t) => t.completedAt === null).length;
  const returning = store.data.tasks.length > 0 || store.data.lists.length > 0;

  return (
    <div className="landing">
      <div className="landing__hero">
        <div className="landing__pitch">
          <h1 className="landing__title">Get today to zero.</h1>
          <p className="landing__lead">
            A free to-do list for busy minds. Type tasks the way you would say them, see one day at a time, and clear
            it.
          </p>
          <div className="landing__actions">
            <Link className="btn" to="/today">
              {returning ? "Continue as a guest" : "Start as a guest"}
            </Link>
            {accounts && config?.google && <GoogleStart />}
          </div>
          {accounts && (
            <p className="landing__links">
              <Link to="/sign-in">Sign in with email</Link>
              <Link to="/sign-up">Create an account</Link>
            </p>
          )}
          <p className="landing__note">
            {returning
              ? `As a guest you have ${open === 1 ? "1 open task" : `${open} open tasks`} in this browser.`
              : "As a guest, your tasks stay in this browser."}{" "}
            {accounts ? "Sign in to keep them on all your devices." : "Save a backup from Settings to move them."}
          </p>
        </div>
        <Demo />
      </div>

      <ul className="landing__facts">
        <li>
          <strong>Type it the way you would say it.</strong> “Pay rent friday 9am p1” becomes a task due Friday at 9, with high
          priority.
        </li>
        <li>
          <strong>One day at a time.</strong> Today shows what is due and nothing else. The rest waits in Upcoming.
        </li>
        <li>
          <strong>Free and private.</strong> No ads, nothing you write is tracked, and it works offline.
        </li>
      </ul>

      <WhoItIsFor />

      <footer className="landing__foot">
        <Link to="/about">How it works</Link>
        <Link to="/about#privacy">Privacy</Link>
        <a href="https://github.com/Shahryartariq/listzero">Source on GitHub</a>
        {config?.support && <a href={`mailto:${config.support}`}>Contact</a>}
      </footer>
    </div>
  );
}
