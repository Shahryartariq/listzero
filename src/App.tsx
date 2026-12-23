import { Suspense, useLayoutEffect } from "react";
import { BrowserRouter, Route, Routes } from "react-router";
import { useAccountConfig } from "./account/config";
import { Shell } from "./components/Shell";
import { Solo } from "./components/Solo";
import { Toasts } from "./components/Toasts";
import { lazyView, preloadableView } from "./lib/lazyView";
import { StoreProvider } from "./state/StoreProvider";
import { Landing } from "./views/Landing";
import { Inbox, ListView, Upcoming } from "./views/Lists";
import { Menu, NotFound } from "./views/Menu";
import { ShareTarget } from "./views/ShareTarget";
import { Today } from "./views/Today";

// The views most visits never open are loaded when asked for (and fetched ahead in idle time,
// see main.tsx), so the first screen downloads and parses less. "How it works" arrives with its text
// already in the HTML, so main.tsx fetches its code before the app takes over.
const Board = lazyView(() => import("./views/Board").then((m) => m.Board));
export const About = preloadableView(() => import("./views/About").then((m) => m.About));
const Done = lazyView(() => import("./views/Done").then((m) => m.Done));
const Focus = lazyView(() => import("./views/Focus").then((m) => m.Focus));
const Plan = lazyView(() => import("./views/Plan").then((m) => m.Plan));
const Search = lazyView(() => import("./views/Search").then((m) => m.Search));
const Settings = lazyView(() => import("./views/Settings").then((m) => m.Settings));

// Accounts are optional, so nothing about them is in the main download.
const auth = () => import("./views/account/Auth");
const SignIn = lazyView(() => auth().then((m) => m.SignIn));
const SignUp = lazyView(() => auth().then((m) => m.SignUp));
const VerifyEmail = lazyView(() => auth().then((m) => m.VerifyEmail));
const ForgotPassword = lazyView(() => auth().then((m) => m.ForgotPassword));
const ResetPassword = lazyView(() => auth().then((m) => m.ResetPassword));
const TwoFactor = lazyView(() => auth().then((m) => m.TwoFactor));
const AdminSignIn = lazyView(() => auth().then((m) => m.AdminSignIn));
const Account = lazyView(() => import("./views/account/Account").then((m) => m.Account));
const SyncRunner = lazyView(() => import("./account/parts").then((m) => m.SyncRunner));
// In the same chunk as SyncRunner: loaded together, so going offline right after a page load can't
// leave one of them unable to load.
const SharedRunner = lazyView(() => import("./account/parts").then((m) => m.SharedRunner));
const PushRunner = lazyView(() => import("./account/parts").then((m) => m.PushRunner));
const SharedListView = lazyView(() => import("./views/Shared").then((m) => m.SharedListView));
const Join = lazyView(() => import("./views/Join").then((m) => m.Join));
const Admin = lazyView(() => import("./views/account/Admin").then((m) => m.Admin));

/** Who is signed in decides whose tasks are shown, on every page. Only loaded where accounts exist. */
function AccountRuntime() {
  if (useAccountConfig()?.accounts !== true) return null;
  return (
    <Suspense fallback={null}>
      <SyncRunner />
      <SharedRunner />
      <PushRunner />
    </Suspense>
  );
}

/** Every address and its screen. The build also uses this to write the public pages' text (src/pages.tsx). */
export function Screens() {
  return (
    <Routes>
      {/* The front page and the ways into an account: no sidebar, one way onward. */}
      <Route element={<Solo />}>
        <Route index element={<Landing />} />
        <Route path="sign-in" element={<SignIn />} />
        <Route path="sign-up" element={<SignUp />} />
        <Route path="verify-email" element={<VerifyEmail />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="reset-password" element={<ResetPassword />} />
        <Route path="two-factor" element={<TwoFactor />} />
        {/* Not linked from anywhere; see src/views/account/Admin.tsx. */}
        <Route path="admin/login" element={<AdminSignIn />} />
      </Route>
      <Route element={<Shell />}>
        <Route path="today" element={<Today />} />
        <Route path="inbox" element={<Inbox />} />
        <Route path="upcoming" element={<Upcoming />} />
        <Route path="board" element={<Board />} />
        <Route path="list/:listId" element={<ListView />} />
        <Route path="shared/:sharedId" element={<SharedListView />} />
        <Route path="join/:token" element={<Join />} />
        <Route path="done" element={<Done />} />
        <Route path="focus" element={<Focus />} />
        <Route path="plan" element={<Plan />} />
        <Route path="search" element={<Search />} />
        <Route path="settings" element={<Settings />} />
        <Route path="about" element={<About />} />
        <Route path="menu" element={<Menu />} />
        <Route path="share" element={<ShareTarget />} />
        <Route path="account" element={<Account />} />
        <Route path="admin" element={<Admin />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}

export function App() {
  // The app is on screen: show it to people whose page was kept blank until now (public/theme.js).
  useLayoutEffect(() => {
    delete document.documentElement.dataset.returning;
  }, []);
  return (
    <StoreProvider>
      <BrowserRouter>
        <Screens />
        <AccountRuntime />
        <Toasts />
      </BrowserRouter>
    </StoreProvider>
  );
}
