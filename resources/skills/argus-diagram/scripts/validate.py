#!/usr/bin/env python3
"""Standalone validator for Argus architecture YAML files.

Mirrors the structural, uniqueness, reference, enum, and document.defaults
checks in Argus's src/client/parse.ts so diagrams can be validated from any workspace.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

ID_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
ID_PREFIXES: dict[str, str] = {
    "perspective": "persp-",
    "group": "grp-",
    "component": "cmp-",
    "connection": "conn-",
    "flow": "flow-",
    "source": "src-",
    "artifact": "art-",
}
SUPPORTED_VERSIONS = {"1.0", "2.0"}
INTERACTIONS = {"sync", "async"}
STYLES = {"request-response", "event", "command", "batch", "stream"}
CONFIDENCES = {"verified", "documented", "inferred", "unknown"}
LIFECYCLES = {"proposed", "current", "deprecated", "historical"}
LAYOUT_ALGORITHMS = ("stress", "grid", "layered-down", "layered-right", "mrtree", "radial")
LAYOUT_KINDS = {
    *(f"{outer}+{inner}" for outer in LAYOUT_ALGORITHMS for inner in LAYOUT_ALGORITHMS),
    # Unified layered layouts, bare shorthands, and legacy aliases normalized by Argus
    *LAYOUT_ALGORITHMS,
    "force",
}
LEGACY_CONNECTION_TYPES = {"synchronous", "asynchronous", "event", "batch"}
RETIRED_CONNECTION_TYPES = {"publish-subscribe", "database-access"}
DOCUMENT_DEFAULTS_KEYS = {"layout", "perspective", "flow", "focus", "toolbar"}
TOOLBAR_DEFAULTS_KEYS = {
    "visible",
    "autoHide",
    "brand",
    "search",
    "layout",
    "perspective",
    "flow",
    "open",
    "paste",
    "download",
    "theme",
    "github",
}


def load_yaml_docs(path: Path) -> tuple[list[Any] | None, str | None]:
    """Parse all YAML documents in `path` using Node `yaml` (YAML 1.2), PyYAML, or Ruby Psych."""
    text = path.read_text(encoding="utf-8")
    if not text.strip():
        return [], None

    # 1. Prefer Node's `yaml` package (YAML 1.2, identical to Argus's src/client/parse.ts).
    archx_yaml_pkg = Path(__file__).resolve().parents[4] / "node_modules" / "yaml"
    node_script = (
        "const fs = require('fs'); "
        "const path = require('path'); "
        "let pkg; "
        "try { pkg = require('yaml'); } catch { "
        "  const fallback = process.argv[2]; "
        "  if (fallback && fs.existsSync(fallback)) pkg = require(fallback); "
        "} "
        "if (!pkg) process.exit(42); "
        "const docs = pkg.parseAllDocuments(fs.readFileSync(process.argv[1], 'utf8')); "
        "const errs = docs.flatMap(d => d.errors || []); "
        "if (errs.length > 0) { "
        "  for (const e of errs) console.error(e.message.split('\\n')[0]); "
        "  process.exit(2); "
        "} "
        "console.log(JSON.stringify(docs.map(d => d.toJS()))); "
    )
    try:
        proc = subprocess.run(
            ["node", "-e", node_script, str(path), str(archx_yaml_pkg)],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0:
            return json.loads(proc.stdout), None
        if proc.returncode == 2:
            err = (proc.stderr or proc.stdout).strip().splitlines()[0] if (proc.stderr or proc.stdout).strip() else "unknown error"
            return None, f"YAML syntax error: {err}"
    except (FileNotFoundError, json.JSONDecodeError):
        pass

    # 2. Fall back to PyYAML if installed.
    try:
        import yaml  # type: ignore

        try:
            docs = list(yaml.safe_load_all(text))
            return docs, None
        except yaml.YAMLError as exc:
            return None, f"YAML syntax error: {exc}"
    except ModuleNotFoundError:
        pass

    # 3. Fall back to Ruby Psych (built into macOS stdlib).
    ruby_script = (
        "require 'yaml'; require 'json'; "
        "src = File.read(ARGV[0], encoding: 'UTF-8'); "
        "docs = []; "
        "loader = Psych.respond_to?(:unsafe_load_stream) ? :unsafe_load_stream : :load_stream; "
        "Psych.public_send(loader, src, filename: ARGV[0]) { |d| docs << d }; "
        "puts JSON.generate(docs)"
    )
    try:
        proc = subprocess.run(
            ["ruby", "-e", ruby_script, str(path)],
            capture_output=True,
            text=True,
            check=False,
        )
    except FileNotFoundError:
        return None, "UNAVAILABLE: Neither Node yaml, PyYAML, nor Ruby is available for YAML parsing."

    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout).strip().splitlines()[0] if (proc.stderr or proc.stdout).strip() else "unknown error"
        return None, f"YAML syntax error: {err}"

    try:
        return json.loads(proc.stdout), None
    except json.JSONDecodeError as exc:
        return None, f"Failed to decode parsed YAML JSON: {exc}"


class Diagnostics:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.infos: list[str] = []

    def add(self, severity: str, msg: str) -> None:
        if severity == "error":
            self.errors.append(msg)
        elif severity == "warning":
            self.warnings.append(msg)
        else:
            self.infos.append(msg)


def is_nonempty_str(val: Any) -> bool:
    return isinstance(val, str) and len(val) > 0


def is_str_list(val: Any) -> bool:
    return isinstance(val, list) and all(isinstance(x, str) for x in val)


def validate_file(path: Path) -> Diagnostics:
    diag = Diagnostics()
    docs, load_err = load_yaml_docs(path)
    if load_err is not None:
        diag.add("error", load_err)
        return diag
    if not docs:
        diag.add("error", "The file is empty.")
        return diag
    if len(docs) > 1:
        diag.add("error", "The file contains more than one YAML document; only the first is used.")

    data = docs[0]
    if not isinstance(data, dict):
        diag.add("error", "The top level of the file must be a mapping.")
        return diag

    version = data.get("schemaVersion")
    if not isinstance(version, str) or version not in SUPPORTED_VERSIONS:
        if version is None:
            diag.add("error", 'schemaVersion is missing; expected "2.0" (or "1.0").')
        else:
            diag.add("error", f'Unsupported schemaVersion {json.dumps(version)}; expected "2.0" (quoted string).')

    doc_meta = data.get("document")
    if not isinstance(doc_meta, dict) or not is_nonempty_str(doc_meta.get("id")) or not is_nonempty_str(doc_meta.get("name")):
        diag.add("error", "document must have a non-empty id and name.")

    entity_kinds: dict[str, str] = {}
    perspectives: dict[str, dict[str, Any]] = {}
    groups: dict[str, dict[str, Any]] = {}
    components: dict[str, dict[str, Any]] = {}
    connections: dict[str, dict[str, Any]] = {}
    flows: dict[str, dict[str, Any]] = {}
    sources: dict[str, dict[str, Any]] = {}
    artifacts: dict[str, dict[str, Any]] = {}

    def check_id_format(kind: str, eid: str) -> None:
        prefix = ID_PREFIXES[kind]
        label = "Perspective ID" if kind == "perspective" else "Flow ID" if kind == "flow" else "ID"
        if not ID_RE.match(eid):
            diag.add("warning", f'{label} "{eid}" does not match recommended kebab-case (^[a-z0-9]+(?:-[a-z0-9]+)*$).')
        elif not eid.startswith(prefix):
            diag.add("warning", f'{label} "{eid}" does not use the recommended "{prefix}" prefix for {kind}s.')

    def register_unique_id(kind: str, eid: str) -> bool:
        existing = entity_kinds.get(eid)
        if existing == kind:
            diag.add("error", f'Duplicate {kind} "{eid}"; the first definition is used.')
            return False
        if existing is not None:
            diag.add("error", f'ID "{eid}" is already used by a {existing}; this {kind} is ignored.')
            return False
        entity_kinds[eid] = kind
        check_id_format(kind, eid)
        return True

    def parse_groups(section: Any, perspective_id: str, parent_id: str | None, path_label: str) -> list[str]:
        if section is None:
            return []
        if not isinstance(section, list):
            diag.add("error", f'"{path_label}" must be a list.')
            return []
        ids: list[str] = []
        for idx, raw in enumerate(section):
            label = f"{path_label}[{idx}]"
            if not isinstance(raw, dict):
                diag.add("error", f"{label} must be a mapping.")
                continue
            gid = raw.get("id")
            if not is_nonempty_str(gid):
                diag.add("error", f"{label}: id must be a non-empty string.")
                continue
            if not register_unique_id("group", gid):
                continue
            members = raw.get("members") or []
            if raw.get("members") is not None and not is_str_list(raw.get("members")):
                diag.add("error", f"{label} ({gid}): members must be a list of strings.")
                members = []
            group_rec = {
                "raw": raw,
                "id": gid,
                "perspectiveId": perspective_id,
                "parentId": parent_id,
                "members": list(members),
            }
            groups[gid] = group_rec
            parse_groups(raw.get("groups"), perspective_id, gid, f"{label}.groups")
            ids.append(gid)
        return ids

    raw_perspectives = data.get("perspectives")
    if raw_perspectives is not None:
        if not isinstance(raw_perspectives, list):
            diag.add("error", '"perspectives" must be a list.')
        else:
            for idx, raw in enumerate(raw_perspectives):
                label = f"perspectives[{idx}]"
                if not isinstance(raw, dict):
                    diag.add("error", f"{label} must be a mapping.")
                    continue
                pid = raw.get("id")
                if not is_nonempty_str(pid):
                    diag.add("error", f"{label}: id must be a non-empty string.")
                    continue
                if pid in perspectives:
                    diag.add("error", f'Duplicate perspective "{pid}"; the first definition is used.')
                    continue
                check_id_format("perspective", pid)
                root_group_ids = parse_groups(raw.get("groups"), pid, None, f"{label}.groups")
                perspectives[pid] = {
                    "raw": raw,
                    "id": pid,
                    "default": bool(raw.get("default")) if raw.get("default") is not None else False,
                    "allowMultiple": bool(raw.get("allowMultiple")) if raw.get("allowMultiple") is not None else False,
                    "includeUngrouped": True if raw.get("includeUngrouped") is None else bool(raw.get("includeUngrouped")),
                    "rootGroupIds": root_group_ids,
                }

    raw_containers = data.get("containers")
    if raw_containers is not None:
        if version == "2.0":
            diag.add("info", '"containers" is deprecated in schemaVersion "2.0"; use "perspectives" instead.')
        if not isinstance(raw_containers, list):
            diag.add("error", '"containers" must be a list.')
        else:
            pid = "logical"
            if pid not in perspectives:
                perspectives[pid] = {
                    "raw": {"id": pid, "name": "Logical"},
                    "id": pid,
                    "default": len(perspectives) == 0,
                    "allowMultiple": False,
                    "includeUngrouped": True,
                    "rootGroupIds": [],
                }
            for idx, raw in enumerate(raw_containers):
                label = f"containers[{idx}]"
                if not isinstance(raw, dict):
                    diag.add("error", f"{label} must be a mapping.")
                    continue
                cid = raw.get("id")
                if not is_nonempty_str(cid):
                    diag.add("error", f"{label}: id must be a non-empty string.")
                    continue
                if not register_unique_id("group", cid):
                    continue
                groups[cid] = {
                    "raw": raw,
                    "id": cid,
                    "perspectiveId": pid,
                    "parentId": None,
                    "members": [],
                }
                perspectives[pid]["rootGroupIds"].append(cid)

    section_stores = [
        ("components", "component", components),
        ("connections", "connection", connections),
        ("sources", "source", sources),
        ("artifacts", "artifact", artifacts),
    ]
    for key, kind, store in section_stores:
        sec = data.get(key)
        if sec is None:
            continue
        if not isinstance(sec, list):
            diag.add("error", f'"{key}" must be a list.')
            continue
        for idx, raw in enumerate(sec):
            label = f"{key}[{idx}]"
            if not isinstance(raw, dict):
                diag.add("error", f"{label} must be a mapping.")
                continue
            eid = raw.get("id")
            if not is_nonempty_str(eid):
                diag.add("error", f"{label}: id must be a non-empty string.")
                continue
            if not register_unique_id(kind, eid):
                continue
            store[eid] = raw

    def check_enum(owner: str, field: str, val: Any, allowed: set[str]) -> str | None:
        if val is None:
            return None
        if not isinstance(val, str) or val not in allowed:
            diag.add("warning", f'"{owner}" has unknown {field} "{val}" (expected one of: {", ".join(sorted(allowed))}).')
            return None
        return val

    def resolve_ref(owner: str, field: str, target: Any, allowed: set[str]) -> str | None:
        if target is None or target == "":
            return None
        if not isinstance(target, str):
            diag.add("error", f'{owner}: {field} must be a string ID.')
            return None
        kind = entity_kinds.get(target)
        if kind is None:
            diag.add("warning", f'{owner}: {field} "{target}" does not exist.')
            return None
        if kind not in allowed:
            diag.add("error", f'{owner}: {field} "{target}" is a {kind}, expected {" or ".join(sorted(allowed))}.')
            return None
        return target

    def check_ref_list(owner: str, field: str, ids: Any, kind: str) -> None:
        if ids is None:
            return
        if not is_str_list(ids):
            diag.add("error", f"{owner}: {field}s must be a list of string IDs.")
            return
        for ref_id in ids:
            resolve_ref(owner, field, ref_id, {kind})

    def check_perspectives_list(owner: str, ids: Any) -> list[str] | None:
        if ids is None:
            return None
        if not is_str_list(ids):
            diag.add("error", f"{owner}: perspectives must be a list of perspective IDs.")
            return None
        valid: list[str] = []
        for pid in ids:
            if pid in perspectives:
                valid.append(pid)
            else:
                diag.add("warning", f'{owner}: perspective "{pid}" does not exist.')
        return valid

    def check_extension_bindings(owner: str, raw: Any) -> None:
        if raw is None:
            return
        if version != "2.0":
            diag.add("warning", f'"{owner}": extensions require schemaVersion "2.0"; they are ignored.')
            return
        if not isinstance(raw, dict):
            diag.add("warning", f'"{owner}": extensions must be a mapping; they are ignored.')
            return
        for extension_name, binding in raw.items():
            if not isinstance(extension_name, str) or not extension_name.strip() or not isinstance(binding, dict):
                diag.add(
                    "warning",
                    f'"{owner}": extension "{extension_name}" must be a non-empty name with a mapping value; it is ignored.',
                )

    for pid, p in perspectives.items():
        raw = p["raw"]
        check_ref_list(pid, "source", raw.get("sources"), "source")
        check_ref_list(pid, "artifact", raw.get("artifacts"), "artifact")
        if not raw.get("name"):
            diag.add("info", f'Perspective "{pid}" has no name.')

    seen_members_by_persp: dict[str, set[str]] = {}
    for gid, g in groups.items():
        raw = g["raw"]
        check_ref_list(gid, "source", raw.get("sources"), "source")
        check_ref_list(gid, "artifact", raw.get("artifacts"), "artifact")
        check_enum(gid, "confidence", raw.get("confidence"), CONFIDENCES)
        check_enum(gid, "lifecycle", raw.get("lifecycle"), LIFECYCLES)
        if not raw.get("name"):
            diag.add("info", f'Group "{gid}" has no name.')

        pid = g["perspectiveId"]
        p = perspectives.get(pid)
        seen = seen_members_by_persp.setdefault(pid, set())
        valid_members: list[str] = []
        for mid in g["members"]:
            if resolve_ref(gid, "member", mid, {"component"}) is None:
                continue
            if p and not p["allowMultiple"] and mid in seen:
                diag.add(
                    "warning",
                    f'Group "{gid}": component "{mid}" is already in another group of perspective "{pid}" (set allowMultiple: true to allow this).',
                )
                continue
            seen.add(mid)
            valid_members.append(mid)
        g["members"] = valid_members

    for cid, c in components.items():
        check_extension_bindings(cid, c.get("extensions"))
        check_ref_list(cid, "source", c.get("sources"), "source")
        check_ref_list(cid, "artifact", c.get("artifacts"), "artifact")
        c["_valid_perspectives"] = check_perspectives_list(cid, c.get("perspectives"))
        container_id = resolve_ref(cid, "container", c.get("container"), {"group"})
        if container_id and container_id in groups:
            g = groups[container_id]
            pid = g["perspectiveId"]
            p = perspectives.get(pid)
            seen = seen_members_by_persp.setdefault(pid, set())
            if cid not in seen or (p and p["allowMultiple"]):
                if cid not in g["members"]:
                    g["members"].append(cid)
                seen.add(cid)
        check_enum(cid, "confidence", c.get("confidence"), CONFIDENCES)
        check_enum(cid, "lifecycle", c.get("lifecycle"), LIFECYCLES)
        if not c.get("name"):
            diag.add("info", f'Component "{cid}" has no name.')

    for conn_id, c in connections.items():
        check_extension_bindings(conn_id, c.get("extensions"))
        check_ref_list(conn_id, "source", c.get("sources"), "source")
        check_ref_list(conn_id, "artifact", c.get("artifacts"), "artifact")
        check_enum(conn_id, "confidence", c.get("confidence"), CONFIDENCES)
        check_enum(conn_id, "lifecycle", c.get("lifecycle"), LIFECYCLES)
        had_from = c.get("from")
        had_to = c.get("to")
        from_id = resolve_ref(conn_id, "from", had_from, {"component", "group"})
        to_id = resolve_ref(conn_id, "to", had_to, {"component", "group"})
        from_group = resolve_ref(conn_id, "fromGroup", c.get("fromGroup"), {"group"})
        to_group = resolve_ref(conn_id, "toGroup", c.get("toGroup"), {"group"})
        c["_resolved"] = (from_id, to_id, from_group, to_group)
        if not had_from:
            diag.add("warning", f'Connection "{conn_id}" has no "from" endpoint and is not drawn.')
        if not had_to:
            diag.add("warning", f'Connection "{conn_id}" has no "to" endpoint and is not drawn.')
        if from_id and from_id == to_id and (not from_group or from_group == to_group):
            diag.add("warning", f'Connection "{conn_id}" connects "{from_id}" to itself and is not drawn.')
        check_enum(conn_id, "interaction", c.get("interaction"), INTERACTIONS)
        check_enum(conn_id, "style", c.get("style"), STYLES)
        legacy_type = c.get("type")
        if legacy_type is not None:
            if legacy_type in RETIRED_CONNECTION_TYPES:
                diag.add("warning", f'Connection "{conn_id}" uses retired type "{legacy_type}"; use interaction and style instead.')
            elif legacy_type in LEGACY_CONNECTION_TYPES:
                diag.add("info", f'Connection "{conn_id}" uses deprecated type "{legacy_type}"; use interaction and style instead.')
            else:
                diag.add("warning", f'Connection "{conn_id}" has unknown type "{legacy_type}" (use interaction and style instead).')

    for aid, a in artifacts.items():
        if a.get("uri") is None and a.get("content") is None:
            diag.add("warning", f'Artifact "{aid}" has neither a uri nor content.')

    raw_flows = data.get("flows")
    if raw_flows is not None:
        if not isinstance(raw_flows, list):
            diag.add("error", '"flows" must be a list.')
        else:
            for idx, raw in enumerate(raw_flows):
                label = f"flows[{idx}]"
                if not isinstance(raw, dict):
                    diag.add("error", f"{label} must be a mapping.")
                    continue
                fid = raw.get("id")
                if not is_nonempty_str(fid):
                    diag.add("error", f"{label}: id must be a non-empty string.")
                    continue
                if fid in flows:
                    diag.add("error", f'Duplicate flow "{fid}"; the first definition is used.')
                    continue
                check_id_format("flow", fid)
                check_ref_list(fid, "source", raw.get("sources"), "source")
                check_ref_list(fid, "artifact", raw.get("artifacts"), "artifact")
                valid_persp = check_perspectives_list(fid, raw.get("perspectives"))
                check_enum(fid, "confidence", raw.get("confidence"), CONFIDENCES)
                check_enum(fid, "lifecycle", raw.get("lifecycle"), LIFECYCLES)
                raw_steps = raw.get("steps") or []
                valid_steps: list[dict[str, Any]] = []
                if not isinstance(raw_steps, list):
                    diag.add("error", f'Flow "{fid}": steps must be a list.')
                else:
                    for s_idx, step in enumerate(raw_steps):
                        if not isinstance(step, dict) or not is_nonempty_str(step.get("connection")):
                            diag.add("error", f'Flow "{fid}" steps[{s_idx}]: connection must be a non-empty string.')
                            continue
                        conn_ref = step["connection"]
                        if conn_ref not in connections:
                            diag.add("warning", f'Flow "{fid}": connection "{conn_ref}" does not exist.')
                            continue
                        valid_steps.append(step)
                flows[fid] = {
                    "id": fid,
                    "perspectives": valid_persp,
                    "steps": valid_steps,
                }

    # document.defaults checks
    if isinstance(doc_meta, dict) and doc_meta.get("defaults") is not None:
        raw_def = doc_meta["defaults"]
        if not isinstance(raw_def, dict):
            diag.add("warning", "document.defaults must be a mapping; it is ignored.")
        else:
            for key in raw_def:
                if key not in DOCUMENT_DEFAULTS_KEYS:
                    diag.add("warning", f'document.defaults has unknown property "{key}".')
            def_persp = None
            def_flow = None
            if raw_def.get("layout") is not None:
                if not isinstance(raw_def["layout"], str):
                    diag.add("warning", "document.defaults.layout must be a string.")
                elif raw_def["layout"] not in LAYOUT_KINDS:
                    diag.add("warning", f'document.defaults has unknown layout "{raw_def["layout"]}".')
            if raw_def.get("perspective") is not None:
                if not isinstance(raw_def["perspective"], str):
                    diag.add("warning", "document.defaults.perspective must be a string.")
                elif raw_def["perspective"] in perspectives:
                    def_persp = raw_def["perspective"]
                else:
                    diag.add("warning", f'document.defaults: perspective "{raw_def["perspective"]}" does not exist.')
            if raw_def.get("flow") is not None:
                if not isinstance(raw_def["flow"], str):
                    diag.add("warning", "document.defaults.flow must be a string.")
                elif raw_def["flow"] in flows:
                    def_flow = raw_def["flow"]
                else:
                    diag.add("warning", f'document.defaults: flow "{raw_def["flow"]}" does not exist.')

            default_flow_obj = flows.get(def_flow) if def_flow else None
            if def_persp and default_flow_obj and default_flow_obj.get("perspectives"):
                if def_persp not in default_flow_obj["perspectives"]:
                    diag.add(
                        "warning",
                        f'document.defaults: flow "{def_flow}" is restricted to perspectives {default_flow_obj["perspectives"]}, which does not include "{def_persp}".',
                    )

            base_pid = next((pid for pid, p in perspectives.items() if p["default"]), next(iter(perspectives), None))
            candidate_pid = def_persp or base_pid
            if default_flow_obj and default_flow_obj.get("perspectives") and (
                not candidate_pid or candidate_pid not in default_flow_obj["perspectives"]
            ):
                eff_pid = default_flow_obj["perspectives"][0]
            else:
                eff_pid = candidate_pid
            eff_persp = perspectives.get(eff_pid) if eff_pid else None

            flow_entities: set[str] | None = None
            if default_flow_obj:
                used: set[str] = set()
                for step in default_flow_obj["steps"]:
                    conn = connections.get(step["connection"])
                    if not conn:
                        continue
                    f_id, t_id, fg, tg = conn["_resolved"]
                    if not f_id or not t_id:
                        continue
                    used.add(f_id)
                    used.add(t_id)
                    if fg:
                        used.add(fg)
                    if tg:
                        used.add(tg)
                flow_entities = {cid for cid in components if cid in used}
                for gid, g in groups.items():
                    if gid in used or any(m in flow_entities for m in g["members"]):
                        cur: str | None = gid
                        while cur:
                            flow_entities.add(cur)
                            cur = groups[cur]["parentId"] if cur in groups else None

            grouped_in_eff: set[str] = set()
            if eff_persp:
                for g in groups.values():
                    if g["perspectiveId"] == eff_persp["id"]:
                        grouped_in_eff.update(g["members"])

            raw_focus = raw_def.get("focus")
            if raw_focus is not None:
                if not isinstance(raw_focus, list):
                    diag.add("warning", "document.defaults.focus must be a list of component or group IDs.")
                else:
                    for item in raw_focus:
                        if not is_nonempty_str(item):
                            diag.add("warning", "document.defaults.focus entries must be non-empty strings.")
                            continue
                        kind = entity_kinds.get(item)
                        if not kind:
                            diag.add("warning", f'document.defaults: focus "{item}" does not exist.')
                            continue
                        if kind not in {"component", "group"}:
                            diag.add("warning", f'document.defaults: focus "{item}" is a {kind}, expected component or group.')
                            continue
                        if eff_persp:
                            if kind == "group" and groups[item]["perspectiveId"] != eff_persp["id"]:
                                diag.add(
                                    "warning",
                                    f'document.defaults: focus group "{item}" belongs to "{groups[item]["perspectiveId"]}", not initial perspective "{eff_persp["id"]}".',
                                )
                                continue
                            if kind == "component":
                                comp_persps = components[item].get("_valid_perspectives")
                                if comp_persps is not None and eff_persp["id"] not in comp_persps:
                                    diag.add(
                                        "warning",
                                        f'document.defaults: focus component "{item}" is hidden in initial perspective "{eff_persp["id"]}".',
                                    )
                                    continue
                                if not eff_persp["includeUngrouped"] and item not in grouped_in_eff:
                                    diag.add(
                                        "warning",
                                        f'document.defaults: focus component "{item}" is ungrouped and hidden in initial perspective "{eff_persp["id"]}".',
                                    )
                                    continue
                        if flow_entities is not None and item not in flow_entities:
                            diag.add("warning", f'document.defaults: focus "{item}" is not part of default flow "{def_flow}".')

            if raw_def.get("toolbar") is not None:
                raw_tb = raw_def["toolbar"]
                if not isinstance(raw_tb, dict):
                    diag.add("warning", "document.defaults.toolbar must be a mapping; it is ignored.")
                else:
                    for key, val in raw_tb.items():
                        if key not in TOOLBAR_DEFAULTS_KEYS:
                            diag.add("warning", f'document.defaults.toolbar has unknown property "{key}".')
                        elif val is not None and not isinstance(val, bool):
                            diag.add("warning", f"document.defaults.toolbar.{key} must be a boolean; it is ignored.")

    return diag


def main(argv: list[str]) -> int:
    if len(argv) != 2 or argv[1] in {"-h", "--help"}:
        print("Usage: validate.py <path/to/diagram.yaml>", file=sys.stderr)
        return 2
    target = Path(argv[1])
    if not target.is_file():
        print(f"ERROR: File not found: {target}", file=sys.stderr)
        return 1

    diag = validate_file(target)
    for msg in diag.errors:
        print(f"ERROR: {msg}")
    for msg in diag.warnings:
        print(f"WARNING: {msg}")
    for msg in diag.infos:
        print(f"INFO: {msg}")
    print(f"Summary: {len(diag.errors)} error(s), {len(diag.warnings)} warning(s), {len(diag.infos)} info(s)")
    return 1 if diag.errors else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
