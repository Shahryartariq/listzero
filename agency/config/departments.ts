/** The seven departments, in the order work moves through them. */
export const DEPARTMENTS = [
  { id: "define", name: "Define", purpose: "Decides what is worth doing and what done means." },
  { id: "design", name: "Design", purpose: "Makes it clear, calm and easy to use." },
  { id: "plan", name: "Plan", purpose: "Picks the approach and splits the work." },
  { id: "build", name: "Build", purpose: "Writes the code." },
  { id: "prove", name: "Prove", purpose: "Finds problems and tests every fix in a real browser." },
  { id: "ship", name: "Ship", purpose: "Prepares releases and puts them live after your yes." },
  { id: "improve", name: "Improve", purpose: "Watches the live site and learns from each round." },
] as const;

export type DepartmentId = (typeof DEPARTMENTS)[number]["id"];
