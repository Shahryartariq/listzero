import { useEffect } from "react";

/** The title search engines and first-time visitors see. Keep in step with index.html. */
export const SITE_TITLE = "Listzero: a free to-do list for busy minds";

/** The title of "How it works", the other page in search results. Keep in step with scripts/pages.mjs. */
export const ABOUT_TITLE = "How Listzero works: a to-do list for busy minds";

/** Names the tab after the view. Pass null to keep the site's own title. */
export function usePageTitle(title: string | null) {
  useWholeTitle(title === null ? SITE_TITLE : `${title} | Listzero`);
}

/** For a page whose title is the same before and after the app starts, so search engines see one title. */
export function useWholeTitle(title: string) {
  useEffect(() => {
    document.title = title;
  }, [title]);
}
