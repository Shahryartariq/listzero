-- Who may do what. agency_web is the dashboard, agency_runner is the runner.
-- The runner can't add a command, so it can't approve or resume its own work.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM agency_web, agency_runner;
GRANT USAGE ON SCHEMA public TO agency_web, agency_runner;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO agency_web, agency_runner;

GRANT SELECT ON ALL TABLES IN SCHEMA public TO agency_web;
GRANT INSERT (kind, task_id, approval_id, "commit", reason) ON command TO agency_web;
GRANT INSERT, UPDATE ON stream_use TO agency_web;

GRANT SELECT ON ALL TABLES IN SCHEMA public TO agency_runner;
GRANT INSERT, UPDATE ON department, agent, problem, task, task_dependency, run, approval, runner, release, memory TO agency_runner;
GRANT INSERT ON event, evidence TO agency_runner;
GRANT UPDATE (handled_at) ON command TO agency_runner;
