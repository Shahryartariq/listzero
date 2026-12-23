import { useEffect } from "react";
import { useLocation } from "react-router";

let arrived = true;

/** For a page whose text was there before the app started: someone may have scrolled down already. */
export function keepPlaceOnArrival() {
  arrived = false;
}

/** Each view starts at the top. A link to a section, like /about#privacy, is left for that page to scroll to. */
export function useTopOfPage() {
  const { pathname, hash } = useLocation();
  const toSection = hash.length > 1;
  useEffect(() => {
    if (!arrived) {
      arrived = true;
      return;
    }
    if (!toSection) window.scrollTo(0, 0);
  }, [pathname, toSection]);
}
