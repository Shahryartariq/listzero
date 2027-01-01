/** The seven departments, in the order work moves through them. The lead is the first to look at stuck work. */
export const DEPARTMENTS = [
  { id: "define", lead: "head-of-product", name: "Define", purpose: "Decides what is worth doing and what done means." },
  { id: "design", lead: "head-of-design", name: "Design", purpose: "Makes it clear, calm and easy to use." },
  { id: "plan", lead: "chief-architect", name: "Plan", purpose: "Picks the approach and splits the work." },
  { id: "build", lead: "head-of-engineering", name: "Build", purpose: "Writes the code." },
  { id: "prove", lead: "head-of-qa", name: "Prove", purpose: "Finds problems and tests every fix in a real browser." },
  { id: "ship", lead: "release-manager", name: "Ship", purpose: "Prepares releases and puts them live after your yes." },
  { id: "improve", lead: "head-of-operations", name: "Improve", purpose: "Watches the live site and learns from each round." },
] as const;

export type DepartmentId = (typeof DEPARTMENTS)[number]["id"];
