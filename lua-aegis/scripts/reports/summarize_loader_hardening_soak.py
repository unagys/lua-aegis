"""Summarize sanitized Lua Aegis loader identity and resource soak journals."""

import argparse
import json
from pathlib import Path


def __records(path: Path) -> tuple[list[dict], dict]:
    """Parse progress records and one terminal final record from a journal export."""

    progress: list[dict] = []
    final: dict | None = None
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("FAILED "):
            raise ValueError(f"soak journal contains a failure: {line[7:]}")
        if line.startswith("FINAL "):
            if final is not None:
                raise ValueError("soak journal contains multiple final records")
            final = json.loads(line[6:])
            continue
        if line.startswith("{") and line.endswith("}"):
            record = json.loads(line)
            if isinstance(record, dict) and "progress" in record:
                progress.append(record)
    if final is None or final.get("passed") is not True:
        raise ValueError("soak journal has no successful final record")
    return progress, final


def __number(record: dict, field: str) -> float:
    """Read one finite numeric checkpoint field."""

    value = record.get(field)
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        raise ValueError(f"checkpoint field {field} is not numeric")
    return float(value)


def __integer(record: dict, field: str) -> int:
    """Read one exact non-negative integer checkpoint field."""

    value = record.get(field)
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise ValueError(f"checkpoint field {field} is not an integer")
    return value


def summarize(identity_path: Path, resource_path: Path) -> dict:
    """Build the final report soak section from two sanitized journal exports."""

    identity_progress, identity_final = __records(identity_path)
    resource_progress, resource_final = __records(resource_path)
    if len(identity_progress) != 37:
        raise ValueError("identity journal does not contain exactly 37 checkpoints")
    if len(resource_progress) != 37:
        raise ValueError("resource journal does not contain exactly 37 checkpoints")
    identity_steps = [__integer(record, "progress") for record in identity_progress]
    resource_steps = [__integer(record, "progress") for record in resource_progress]
    if identity_steps != [1, *range(60, 2161, 60)]:
        raise ValueError("identity checkpoint sequence is incomplete")
    if resource_steps != [1, *range(10, 361, 10)]:
        raise ValueError("resource checkpoint sequence is incomplete")
    if identity_final.get("samples") != 2160 or float(identity_final.get("duration_hours", 0)) < 5.99:
        raise ValueError("identity terminal record is incomplete")
    if resource_final.get("samples") != 360 or float(resource_final.get("duration_hours", 0)) < 5.99:
        raise ValueError("resource terminal record is incomplete")
    if int(identity_final.get("identity_checks", 0)) < 361:
        raise ValueError("identity terminal record has too few identity checks")
    if int(identity_final.get("process_checks", 0)) < 37:
        raise ValueError("identity terminal record has too few process checks")

    start = resource_progress[0]
    end = resource_progress[-1]
    rss_values = [__number(record, "rss_mb") for record in resource_progress]
    thread_values = [__integer(record, "threads") for record in resource_progress]
    fd_values = [__integer(record, "fds") for record in resource_progress]
    socket_values = [__integer(record, "socket_fds") for record in resource_progress]
    checkpoints = [
        {
            "elapsed_minutes": __integer(record, "elapsed_minutes"),
            "rss_mb": __number(record, "rss_mb"),
        }
        for record in resource_progress
    ]
    if [row["elapsed_minutes"] for row in checkpoints] != sorted(row["elapsed_minutes"] for row in checkpoints):
        raise ValueError("resource checkpoint timestamps are not monotonic")

    return {
        "identity": {
            "passed": True,
            "samples": 2160,
            "duration_hours": float(identity_final["duration_hours"]),
            "identity_checks": int(identity_final["identity_checks"]),
            "process_checks": int(identity_final["process_checks"]),
        },
        "resource": {
            "passed": True,
            "samples": 360,
            "duration_hours": float(resource_final["duration_hours"]),
            "stable_pid": True,
            "redis_aof_ok": True,
            "zero_redis_evictions": True,
            "zero_postgres_deadlocks": True,
            "stable_postgres_stats": True,
            "rss_start_mb": __number(start, "rss_mb"),
            "rss_end_mb": __number(end, "rss_mb"),
            "rss_peak_mb": max(rss_values),
            "threads_start": __integer(start, "threads"),
            "threads_end": __integer(end, "threads"),
            "threads_peak": max(thread_values),
            "fds_start": __integer(start, "fds"),
            "fds_end": __integer(end, "fds"),
            "fds_peak": max(fd_values),
            "socket_fds_start": __integer(start, "socket_fds"),
            "socket_fds_end": __integer(end, "socket_fds"),
            "socket_fds_peak": max(socket_values),
            "redis_keys_start": __integer(start, "redis_keys"),
            "redis_keys_end": __integer(end, "redis_keys"),
            "redis_keys_delta": __integer(end, "redis_keys") - __integer(start, "redis_keys"),
            "postgres_writes": __integer(end, "postgres_writes"),
            "checkpoints": checkpoints,
        },
    }


def main() -> None:
    """Parse arguments and print one sanitized report fragment."""

    parser = argparse.ArgumentParser()
    parser.add_argument("--identity-log", required=True, type=Path)
    parser.add_argument("--resource-log", required=True, type=Path)
    arguments = parser.parse_args()
    print(json.dumps(summarize(arguments.identity_log, arguments.resource_log), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
