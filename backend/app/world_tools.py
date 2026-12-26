"""Optional AppWorld connector for isolated, interactive sessions."""

import hashlib
import importlib.util
import json
import multiprocessing as mp
import os
import re
from functools import lru_cache
from pathlib import Path

from .bridge import ROOT, Worker, runtime_config
from .local_tools import sensitive

MANUAL = """apps: list available applications.
First use {"action":"apis","app":"lowercase_app_name"} to list available APIs for the target app. Never call list_apis. Avoid guessing API names or assuming network failures. For questions about ranking or counting across libraries you MUST use collect as the next action after apis, never fetch libraries page by page. You have a limited number of steps.
schema: supply app and api to get the parameters. Do this before a call.
collect: preferred for ranking/filtering across one or more entire libraries. One read-only action fetches all pages of the sources, unions IDs (key or its plural), loads each detail using api, filters by equality ignoring case, sorts and limits. No need to call each source separately. Supply app and api (one GET detail API), params={"sources":["list_collection","list_groups"],"key":"item_id","where":{"category":"value"},"sort":"-score","limit":5,"fields":["title","score"]}. Replace all example names with actual API and field names. Only sources and key are mandatory. Use - for descending. Example to rank tracks by rating: {"action":"collect","app":"spotify","api":"show_song","params":{"sources":["show_song_library","show_album_library","show_playlist_library"],"key":"song_id","sort":"-rating","limit":3,"fields":["title","rating"]}}. For most played use -play_count. To restrict a genre include "where":{"genre":"rock"} inside params. Always adapt the fields, filters, sources and limit to the actual task. Use returned evidence to answer exactly as requested.
call: supply app, api, params (a JSON object). Authentication is automatic. Do not send credentials. Writes need explicit confirmation. Read back the state after writing. Supervisor access is restricted to internal sign-in."""


@lru_cache
def discover():
    proc = Worker("appworld", discover=True)
    try:
        return proc.receive(55)["instructions"]
    finally:
        proc.close()


def environments(native_only=False):
    if not native_only and "appworld" in runtime_config():
        try:
            return list(discover())
        except (RuntimeError, OSError, ValueError):
            return []
    if (
        os.getenv("GAIT_APPWORLD") != "1"
        or not os.getenv("APPWORLD_ROOT")
        or not importlib.util.find_spec("appworld")
    ):
        return []
    path = Path(os.environ["APPWORLD_ROOT"]) / "data/datasets/dev.txt"
    if not path.is_file():
        return []
    return [
        line
        for line in path.read_text().split()
        if re.fullmatch("[a-zA-Z0-9_-]+", line)
    ]


def read_instruction(task):
    """Read only the public prompt for a task from the local dev list."""
    if not re.fullmatch("[a-zA-Z0-9_-]+", task):
        return ""
    path = Path(os.environ["APPWORLD_ROOT"]) / "data/tasks" / task / "specs.json"
    try:
        specs = json.loads(path.read_text(encoding="utf8"))
    except (OSError, ValueError):
        return ""
    text = specs.get("instruction") if isinstance(specs, dict) else None
    return text.strip() if isinstance(text, str) and len(text) <= 6000 else ""


def task_catalog(task=None):
    """Use only allowlisted dev instructions, without starting an app or model."""
    tasks = environments()
    if task is not None:
        tasks = [task] if task in tasks else []
    if not tasks:
        return {}
    path = ROOT / "outputs" / "appworld.zh.json"
    try:
        translations = json.loads(path.read_text(encoding="utf8"))
    except (OSError, ValueError):
        translations = {}
    remote = discover() if "appworld" in runtime_config() else None
    catalog = {}
    for key in tasks:
        source = remote[key] if remote is not None else read_instruction(key)
        catalog[key] = {}
        if not isinstance(source, str) or not source or sensitive(source):
            continue
        catalog[key]["en"] = source
        # A translation belongs to one exact source, even across dataset versions.
        fingerprint = hashlib.sha256(source.encode()).hexdigest()
        zh = translations.get(fingerprint) if isinstance(translations, dict) else None
        if isinstance(zh, str) and zh.strip() and len(zh) <= 6000 and not sensitive(zh):
            catalog[key]["zh"] = zh.strip()
    return catalog


def task_preview(task):
    return task_catalog(task).get(task)


def clean(data):
    if isinstance(data, dict):
        return {
            k: clean(v)
            for k, v in data.items()
            if not re.search(
                "token|password|credential|secret|api[_-]?key|authorization|cookie",
                str(k),
                re.IGNORECASE,
            )
        }
    if isinstance(data, list):
        return [clean(v) for v in data[:50]]
    return data


class ToolIssue(ValueError):
    """Controlled tool feedback that is safe to return to the planner."""


def valid_api(name):
    return (
        isinstance(name, str)
        and re.fullmatch("[a-z][a-z_0-9]*", name)
        and not re.search("login|password|token|logout|credential", name)
    )


class AppSession:
    """A single virtual environment. All sign-in data stays in its worker."""

    def __init__(self, requester):
        self._send = requester.request
        self._sessions = {}
        self._schemas = {}
        self.coverage = None

    def schema(self, app, api):
        pair = (app, api)
        if pair not in self._schemas:
            self._schemas[pair] = self._send(
                "api_docs", "show_api_doc", app_name=app, api_name=api
            )
        return self._schemas[pair]

    def _sign_in(self, app):
        if app not in self._sessions:
            profile = self._send("supervisor", "show_profile")
            accounts = self._send("supervisor", "show_account_passwords")
            matches = [a for a in accounts if a.get("account_name") == app]
            if len(matches) != 1:
                raise ToolIssue("No linked virtual account for this app.")
            fields = {"password": matches[0]["password"]}
            for field in self.schema(app, "login")["parameters"]:
                name = field["name"]
                if name in fields:
                    continue
                label = name + " " + str(field.get("description", "")).lower()
                if "email" in label:
                    fields[name] = profile["email"]
                elif "phone" in label:
                    fields[name] = profile["phone_number"]
                elif field.get("required"):
                    raise ToolIssue("Unsupported virtual account type.")
            token = self._send(app, "login", **fields).get("access_token")
            if not token:
                raise ToolIssue("Virtual account sign-in failed.")
            self._sessions[app] = token
        return self._sessions[app]

    def request(self, app, api, **params):
        if app == "api_docs" and api == "show_api_descriptions":
            return self._send(app, api, **params)
        if app in {"supervisor", "api_docs"} or not valid_api(api):
            raise ToolIssue("Unsupported action.")
        fields = self.schema(app, api)["parameters"]
        if any(field["name"] == "access_token" for field in fields):
            params["access_token"] = self._sign_in(app)
        return self._send(app, api, **params)

    def fetch_all(self, app, api, max_pages):
        rows = []
        for index in range(max_pages):
            raw = self.request(app, api, page_index=index)
            page = raw
            if isinstance(page, dict):
                arrays = [
                    values for values in page.values() if isinstance(values, list)
                ]
                if len(arrays) == 1:
                    page = arrays[0]
            if not isinstance(page, list) or not all(isinstance(x, dict) for x in page):
                raise ToolIssue("Expected a single list of items.")
            if not page:
                return rows
            # Ask once, at the first non-empty paginated read of a collection.
            # Only documented GET sources can reach this path.
            if index == 0 and self.coverage is not None:
                check, self.coverage = self.coverage, None
                if (
                    check(api, len(page))
                    and self.request(app, api, page_index=index) != raw
                ):
                    raise ToolIssue(
                        "The collection changed during verification. Read it again."
                    )
            rows.extend(page)
        raise ToolIssue("Source exceeded the page cap. Narrow the request.")


def collect(f, app, api, doc, params):
    """Read a union of ID collections using only documented, bounded GETs."""
    key = params.get("key")
    sources = params.get("sources")
    fields = params.get("fields", [])
    where = params.get("where", {})
    sort = params.get("sort", "")
    limit = params.get("limit", 20)
    if (
        set(params) - {"key", "sources", "fields", "where", "sort", "limit"}
        or not isinstance(key, str)
        or not re.fullmatch("[a-z_]+_id", key)
        or not isinstance(sources, list)
        or not 1 <= len(sources) <= 4
        or not all(valid_api(s) for s in sources)
        or not isinstance(where, dict)
        or not isinstance(sort, str)
        or not isinstance(fields, list)
        or not all(isinstance(k, str) for k in fields)
        or type(limit) is not int
        or not 1 <= limit <= 30
    ):
        raise ToolIssue(
            "collect needs sources (1-4 API names), key (an _id field), optional where object, sort string, fields array and limit (1-30)."
        )
    if doc.get("method") != "GET" or key not in {p["name"] for p in doc["parameters"]}:
        raise ToolIssue("Use a GET detail API accepting key as its ID parameter.")
    schemas = {name: f.schema(app, name) for name in sources}
    for schema in schemas.values():
        if schema.get("method") != "GET" or "page_index" not in {
            p["name"] for p in schema["parameters"]
        }:
            raise ToolIssue("Every source must be a paginated GET API.")
    counts, ids = {}, set()
    for name in schemas:
        rows = f.fetch_all(app, name, max_pages=12)
        counts[name] = len(rows)
        for row in rows:
            group = [row[key]] if key in row else row.get(key + "s")
            if not isinstance(group, list) or any(type(i) is not int for i in group):
                raise ToolIssue(
                    "A source did not contain key or its plural. Check source schemas."
                )
            ids.update(group)
    if len(ids) > 150:
        raise ToolIssue("More than 150 unique IDs. Narrow the sources.")
    items = []
    column = sort.lstrip("+-")
    for ident in sorted(ids):
        item = clean(f.request(app, api, **{key: ident}))
        if not isinstance(item, dict) or item.get(key) != ident:
            raise ToolIssue("Unexpected detail response. Check the ID key.")
        if (set(fields) | set(where) | ({column} if column else set())) - item.keys():
            raise ToolIssue("Unknown result field. Check the detail API schema.")
        if all(str(item[k]).casefold() == str(v).casefold() for k, v in where.items()):
            items.append(item)
    if column:
        items.sort(key=lambda row: row[column], reverse=sort.startswith("-"))
    selected = [{k: row[k] for k in fields} if fields else row for row in items[:limit]]
    result = {
        "source_counts": counts,
        "unique": len(ids),
        "matched": len(items),
        "items": selected,
    }
    if len(json.dumps(result, ensure_ascii=False)) > 4900:
        raise ToolIssue("Result too large. Use fewer fields or a smaller limit.")
    return result


def next_page(doc, params, result):
    """Only offer another read for a documented, full, untruncated GET page."""
    if doc.get("method", "").upper() != "GET":
        return None
    fields = {p["name"]: p for p in doc.get("parameters", [])}
    index = params.get("page_index", fields.get("page_index", {}).get("default", 0))
    if "page_index" not in fields or type(index) is not int or not 0 <= index < 49:
        return None
    if isinstance(result, dict):
        arrays = [v for v in result.values() if isinstance(v, list)]
        result = arrays[0] if len(arrays) == 1 else None
    if not isinstance(result, list) or not result or len(result) > 50:
        return None
    for key in ("page_limit", "page_size", "per_page", "limit"):
        if key in fields:
            try:
                size = int(params.get(key, fields[key].get("default")))
            except (TypeError, ValueError):
                continue
            if size == len(result):
                return {
                    "complete": False,
                    "page_index": index,
                    "next": index + 1,
                    "count": size,
                }
    return None


def invoke(f, apps, a, approved, *, info=None):
    app = a.get("app")
    api = a.get("api")
    kind = a["action"]
    if kind == "apps":
        return apps
    if app not in apps or app in ("api_docs", "supervisor"):
        raise ToolIssue(
            "Unknown app. Use apps and the exact lowercase name, then apis."
        )
    if kind == "apis":
        docs = f.request("api_docs", "show_api_descriptions", app_name=app)
        return {
            "available": ", ".join(d["name"] for d in docs if valid_api(d["name"])),
            "batch": "For multi-library ranking or filtering use action=collect immediately. The detail API is the api, sources are the library API names in params. No separate schema calls required for collect.",
        }
    if not valid_api(api):
        raise ToolIssue("Invalid API. Use apis for the exact lowercase name.")
    try:
        doc = f.schema(app, api)
    except Exception:  # noqa: BLE001 - AppWorld raises generic errors for unknown endpoints
        raise ToolIssue(
            "Schema unavailable. Use apis to verify the API name."
        ) from None
    if kind == "schema":
        # The worker signs in to the virtual app without exposing credentials to the model.
        return {
            **doc,
            "parameters": [
                p for p in doc.get("parameters", []) if p.get("name") != "access_token"
            ],
        }
    if kind not in ("call", "collect"):
        raise ValueError
    params = a.get("params", {})
    if (
        not isinstance(params, dict)
        or clean(params) != params
        or any(
            k.startswith("_") or k in ("client", "raise_on_failure", "track", "show")
            for k in params
        )
    ):
        raise ValueError
    if kind == "collect":
        return collect(f, app, api, doc, params)
    if "parameters" in doc:
        fields = {
            p["name"]: p for p in doc["parameters"] if p["name"] != "access_token"
        }
        if set(params) - set(fields) or any(
            p.get("required") and name not in params for name, p in fields.items()
        ):
            raise ValueError
    if doc.get("method", "").upper() != "GET" and not approved:
        return None
    result = f.request(app, api, **params)
    if info is not None and not approved:
        info["page"] = next_page(doc, params, result)
    return {"result": result}


def worker(pipe, task, key):
    for k in list(os.environ):
        if k.endswith("_API_KEY") or k in (
            "GAIT_DATABASE_URL",
            "GAIT_STUDIO_DATABASE_URL",
        ):
            os.environ.pop(k, None)
    from appworld import AppWorld

    world = AppWorld(
        task,
        experiment_name="interactive_" + key,
        ground_truth_mode="minimal",
        random_seed=42,
    )
    try:

        def coverage(api, count):
            pipe.send(
                {
                    "coverage": {
                        "source": api,
                        "count": count,
                        "page_index": 0,
                        "complete": False,
                    }
                }
            )
            if not pipe.poll(240):
                raise ToolIssue("Timed out waiting for a coverage decision.")
            answer = pipe.recv()
            if type(answer) is not bool:
                raise ToolIssue("Coverage check cancelled.")
            return answer

        session = AppSession(world.requester)
        apps = {
            key: val
            for key, val in world.task.app_descriptions.items()
            if key not in ("api_docs", "supervisor")
        }
        while pipe.poll(1800):
            item = pipe.recv()
            if item is None:
                break
            try:
                info = {}
                session.coverage = (
                    coverage if item[0].get("action") == "collect" else None
                )
                result = invoke(session, apps, *item, info=info)
                if result is None:
                    pipe.send(None)
                else:
                    text = json.dumps(clean(result), ensure_ascii=False, default=str)
                    if info.get("page") and len(text) <= 5000:
                        pipe.send({"text": text, "page": info["page"]})
                    else:
                        pipe.send(text[:5000])
            except ToolIssue as exc:
                pipe.send({"issue": str(exc)})
            except Exception:  # noqa: BLE001 - do not expose native responses
                pipe.send(False)
    finally:
        world.close()
        pipe.close()


class World:
    def __init__(self, task, key):
        self.remote = None
        if "appworld" in runtime_config():
            self.remote = Worker("appworld", task=task, key=key)
            return
        ctx = mp.get_context("spawn")
        self.pipe, child = ctx.Pipe()
        self.process = ctx.Process(target=worker, args=(child, task, key))
        self.process.start()
        child.close()

    def alive(self):
        return (
            self.remote.process.poll() is None
            if self.remote
            else self.process.is_alive()
        )

    def _receive(self):
        if self.remote:
            return self.remote.receive()
        if not self.pipe.poll(90):
            self.process.terminate()
            raise TimeoutError
        return self.pipe.recv()

    def run(self, action, approve=False, *, coverage=None):
        self.page = None
        channel = self.remote or self.pipe
        channel.send((action, approve))
        result = self._receive()
        if isinstance(result, dict) and "coverage" in result:
            try:
                verify = (
                    action["action"] == "collect"
                    and coverage is not None
                    and coverage(result["coverage"])
                )
            except Exception:
                channel.send(None)
                self._receive()
                raise
            channel.send(bool(verify))
            result = self._receive()
        if isinstance(result, dict) and "page" in result:
            self.page = result["page"]
            result = result["text"]
        if isinstance(result, dict) and "issue" in result:
            raise ValueError(result["issue"])
        if result is False:
            raise ValueError("AppWorld rejected the action. Check its schema.")
        return result

    def close(self):
        if self.remote:
            self.remote.close()
            return
        if self.process.is_alive():
            self.pipe.send(None)
            self.process.join(3)
            if self.process.is_alive():
                self.process.terminate()
        self.pipe.close()
