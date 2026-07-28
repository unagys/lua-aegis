# - builds the readiness sqlite database and runs the dashboard queries against it - \\

import json
import os
import sqlite3

__here      = os.path.dirname(os.path.abspath(__file__))
__db_path   = os.path.join(__here, "release_readiness.db")
__sql_path  = os.path.join(__here, "release_readiness_dataset.sql")
__out_path  = os.path.join(__here, "release_readiness_datasets.json")

__queries = {
    "headline": """
select
  (select sum(assertions_passed) from selftest_suite)                        as assertions_passed,
  (select sum(assertions_failed) from selftest_suite)                        as assertions_failed,
  (select count(*) from selftest_suite)                                      as suites_run,
  (select value from measurement where metric = 'typescript_errors')         as typescript_errors,
  (select count(*) from blocker where status = 'Resolved')                   as blockers_resolved,
  (select count(*) from blocker)                                             as blockers_total,
  (select count(*) from blocker where status = 'Partly closed')              as blockers_partly_closed,
  (select count(*) from blocker where status = 'Open')                       as blockers_open,
  (select value from measurement where metric = 'systems_deployed')          as systems_deployed,
  (select value from measurement where metric = 'systems_total')             as systems_total,
  (select value from measurement where metric = 'store_orders_completed')    as store_orders_completed
""",
    "selftest_results": """
select
  suite,
  system,
  script,
  assertions_passed,
  assertions_failed,
  round(assertions_passed * 1.0 / (assertions_passed + assertions_failed), 4) as pass_rate,
  scenarios_covered
from selftest_suite
order by assertions_passed desc, suite
""",
    "gate_summary": """
select
  state,
  count(*)                                                            as gates,
  round(count(*) * 1.0 / (select count(*) from release_gate), 4)      as share,
  max(state_rank)                                                     as state_rank
from release_gate
group by state
order by gates desc, state
""",
    "blocker_status_mix": """
select
  area.area                                                as area,
  status.status                                            as status,
  count(blocker.blocker)                                   as blockers
from (select distinct area from blocker) as area
cross join (select distinct status from blocker) as status
left join blocker
  on blocker.area = area.area and blocker.status = status.status
group by area.area, status.status
order by area.area, status.status
""",
    "release_gates": """
select gate, system, state, state_rank, evidence
from release_gate
order by state_rank desc, gate
""",
    "blocker_register": """
select blocker, title, area, status, severity_rank, blocks_release, next_action
from blocker
order by severity_rank desc, blocker
""",
}


def build_database():
    """
    @description Recreates the readiness sqlite database from the checked-in sql file.
    @returns sqlite3.Connection open connection to the rebuilt database
    """

    if os.path.exists(__db_path):
        os.remove(__db_path)

    connection = sqlite3.connect(__db_path)
    with open(__sql_path, "r", encoding="utf-8") as handle:
        connection.executescript(handle.read())
    connection.commit()

    return connection


def run_queries(connection):
    """
    @description Runs every dashboard query and returns the rows keyed by dataset id.
    @param connection open sqlite connection to the readiness database
    @returns dict mapping dataset id to a list of row dicts
    """

    connection.row_factory = sqlite3.Row
    datasets = {}
    for dataset_id, sql in __queries.items():
        rows = connection.execute(sql).fetchall()
        datasets[dataset_id] = [dict(row) for row in rows]

    return datasets


def main():
    """
    @description Builds the database, runs the queries, and writes the dataset json.
    @returns None
    """

    connection = build_database()
    datasets   = run_queries(connection)
    connection.close()

    with open(__out_path, "w", encoding="utf-8") as handle:
        json.dump({"queries": __queries, "datasets": datasets}, handle, indent=2)

    print("[ - READINESS DATASET - ] wrote " + __out_path)


if __name__ == "__main__":
    main()
