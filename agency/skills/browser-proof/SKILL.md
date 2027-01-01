---
name: browser-proof
description: Try Listzero in a real browser and keep pictures as proof.
---

# Trying it in a browser

The site is already built in `dist`. Write a script in `.proof/`, then run it with one command:

```
node TRY .proof/check.mjs
```

It starts the site and its API with an empty in-memory database, opens Chromium, runs your script and stops everything.

```js
export default async function ({ page, shot, log, open, expect }) {
  await page.goto("/today");
  await page.getByRole("textbox", { name: /add/i }).first().fill("Buy milk");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Buy milk")).toBeVisible();
  await shot("milk-added"); // saves .proof/milk-added.png
}
```

- `page` is an ordinary Playwright page, desktop size. `await open({ phone: true })` gives another one, on a phone, with its own storage.
- `page.clock` changes the time, for midnight and due dates.
- `log(text)` prints. `shot(name)` saves a picture of `page`; `shot(name, other)` of another page.
- For an account, call the test helpers the way `tests/e2e/helpers.ts` does. There are only made-up people here.
- Look for names and labels in the code or in `tests/e2e/`, not by trial and error.
- Look at a picture with Read before you rely on it. Keep at most 4, named for what they show, and delete the rest.
- One script can try several things. Fewer, fuller runs are cheaper.
