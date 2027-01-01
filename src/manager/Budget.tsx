/** What was spent, on whom and on what. */
import { useFresh } from "./live";
import { money, PROBLEM, problemName } from "./say";
import type { Money, Snapshot } from "./types";

const short = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString([], { day: "numeric", month: "short" });

export function Budget({ snapshot }: { snapshot: Snapshot }) {
  const { data, lost } = useFresh<Money>("money", snapshot.events[0]?.id ?? 0);
  const { money: now } = snapshot;
  return (
    <main className="page">
      <h2>Budget</h2>
      {lost && <p role="alert">The numbers can't be loaded right now.</p>}
      {!now && <p className="nothing">Nothing is spent until the runner is on.</p>}
      {now && (
        <section className="pots" aria-label="What is left">
          <Pot name="Today" spent={now.today} limit={now.dailyLimit} />
          <Pot name="This month" spent={now.month} limit={now.monthlyLimit} />
        </section>
      )}
      {data && now && (
        <>
          <Days days={data.days} limit={now.dailyLimit} />
          <section>
            <h3>By agent, this month</h3>
            {data.agents.length === 0 && <p>No one has worked yet.</p>}
            {data.agents.length > 0 && (
              <Table
                heads={["Agent", "Runs", "Today", "This month"]}
                rows={data.agents.map((a) => ({ key: a.name, cells: [a.name, String(a.runs), money(a.today), money(a.month)] }))}
              />
            )}
          </section>
          {data.work.length > 0 && (
            <section>
              <h3>By problem</h3>
              <Table heads={["Problem", "Status", "Cost"]} rows={data.work.map((w) => ({ key: String(w.problemId), cells: [`${problemName(w.problemId)} ${w.title}`, PROBLEM[w.status as keyof typeof PROBLEM], money(w.usd)] }))} />
            </section>
          )}
          <p className="small">
            Worked out from list prices, so the bill can differ a little. One agent may spend {money(data.limits?.agent ?? 0)} a day, and one fix {money(data.limits?.task ?? 0)}. The limits are in <code>agency/config/limits.ts</code>.
          </p>
        </>
      )}
    </main>
  );
}

function Pot({ name, spent, limit }: { name: string; spent: number; limit: number }) {
  return (
    <div className="pot">
      <h3>{name}</h3>
      <p>
        <strong>{money(spent)}</strong> of {money(limit)}
      </p>
      <meter min={0} max={limit} value={Math.min(spent, limit)} aria-label={`Spent ${name.toLowerCase()}`} />
      <small>{spent >= limit ? "All used. The agents rest." : `${money(limit - spent)} left`}</small>
    </div>
  );
}

/** One bar for each day. The same numbers are in a table for whoever can't see the bars. */
function Days({ days, limit }: { days: Money["days"]; limit: number }) {
  const top = Math.max(limit, ...days.map((d) => d.usd));
  const most = days.reduce((a, b) => (b.usd > a.usd ? b : a));
  const width = 700 / days.length;
  const height = (usd: number) => (usd / top) * 140;
  return (
    <section aria-labelledby="days">
      <h3 id="days">The last 14 days</h3>
      <svg className="days" viewBox="0 0 700 190" aria-hidden="true">
        <line x1="0" x2="700" y1={160 - height(limit)} y2={160 - height(limit)} className="days__limit" />
        <text x="0" y={152 - height(limit)}>
          {money(limit)} a day
        </text>
        {days.map((d, i) => {
          const h = d.usd > 0 ? Math.max(3, height(d.usd)) : 0;
          const x = i * width + width / 2;
          const r = Math.min(4, h);
          return (
            <g key={d.day}>
              <path className="days__bar" d={`M${x - 11} 160v${-(h - r)}q0 ${-r} ${r} ${-r}h${22 - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`} />
              {/* Wider than the bar, so it is easy to point at. */}
              <rect x={i * width} y="0" width={width} height="160" fill="transparent">
                <title>{`${short(d.day)}: ${money(d.usd)}`}</title>
              </rect>
              {(i === days.length - 1 || i === 0 || (d === most && d.usd > 0)) && (
                <text x={x} y="182" textAnchor={i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"} dx={i === 0 ? -11 : i === days.length - 1 ? 11 : 0}>
                  {short(d.day)}
                </text>
              )}
              {d.usd > 0 && (d === most || i === days.length - 1) && (
                <text x={x} y={152 - h} textAnchor="middle" className="days__value">
                  {money(d.usd)}
                </text>
              )}
            </g>
          );
        })}
        <line x1="0" x2="700" y1="160" y2="160" className="days__floor" />
      </svg>
      <details className="all">
        <summary>As a table</summary>
        <Table heads={["Day", "Spent"]} rows={days.map((d) => ({ key: d.day, cells: [short(d.day), money(d.usd)] }))} />
      </details>
    </section>
  );
}

function Table({ heads, rows }: { heads: string[]; rows: { key: string; cells: string[] }[] }) {
  return (
    <table>
      <thead>
        <tr>
          {heads.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key}>
            {r.cells.map((c, i) => (i === 0 ? <th key={i} scope="row">{c}</th> : <td key={i}>{c}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
