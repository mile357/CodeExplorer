"""Cross-file symbol, callback, and API route resolution for CodeExplorer."""

from __future__ import annotations

from dataclasses import dataclass, field

from code_explorer.analyzer.backend_parser import BackendEndpoint
from code_explorer.analyzer.js_parser import ApiCallInfo, FunctionInfo, ParsedJsModule
from code_explorer.analyzer.scanner import ScannedProject, resolve_web_asset


@dataclass
class ResolvedProjectLinks:
    # (file_path, local_name) -> (target_file, target_export_name)
    import_targets: dict[tuple[str, str], tuple[str, str]] = field(default_factory=dict)
    # file_path -> set of imported css files
    css_imports: dict[str, set[str]] = field(default_factory=dict)
    # (file_path, fn_name, param_name) -> (target_file, target_fn_name)
    callback_wires: dict[tuple[str, str, str], tuple[str, str]] = field(default_factory=dict)
    # (file_path, fn_name) -> list of (target_file, target_fn_name)
    call_edges: dict[tuple[str, str], list[tuple[str, str]]] = field(default_factory=dict)
    # (file_path, fn_name) -> list of (method, normalized_path, is_mock)
    resolved_apis: dict[tuple[str, str], list[ApiCallInfo]] = field(default_factory=dict)


def build_symbol_links(
    project: ScannedProject,
    js_modules: dict[str, ParsedJsModule],
) -> ResolvedProjectLinks:
    """Resolve ES imports, callback-prop wires, and function call graphs across files."""
    links = ResolvedProjectLinks()

    fn_index: dict[tuple[str, str], FunctionInfo] = {}
    for fp, mod in js_modules.items():
        for fn in mod.functions:
            fn_index[(fp, fn.name)] = fn

    # 1. Resolve imports (stripping `?v=N` query strings via resolve_web_asset)
    for fp, mod in js_modules.items():
        for imp in mod.imports:
            target = resolve_web_asset(project, fp, imp.specifier)
            if not target:
                continue
            if target.endswith(".css"):
                links.css_imports.setdefault(fp, set()).add(target)
                continue
            if target not in js_modules:
                continue
            target_mod = js_modules[target]
            for local_name, orig_name in imp.names.items():
                if orig_name == "default" and target_mod.functions:
                    # Pick default/first exported function or component
                    chosen = next(
                        (f.name for f in target_mod.functions if f.is_exported),
                        target_mod.functions[0].name,
                    )
                    links.import_targets[(fp, local_name)] = (target, chosen)
                elif orig_name == "*":
                    links.import_targets[(fp, local_name)] = (target, "*")
                else:
                    links.import_targets[(fp, local_name)] = (target, orig_name)

    # 2. Resolve top-level callback wiring (`const renderList = mountTaskList(); mountTaskForm(renderList);`)
    for fp, mod in js_modules.items():
        var_source: dict[str, tuple[str, str]] = {}
        for callee, args, assigned_var, _ in mod.top_level_calls:
            target = _resolve_callee(fp, callee, js_modules, links.import_targets)
            if assigned_var and target:
                var_source[assigned_var] = target
            if target and target in fn_index:
                target_fn = fn_index[target]
                for idx, arg_name in enumerate(args):
                    if idx >= len(target_fn.params):
                        break
                    param_name = target_fn.params[idx]
                    arg_target = var_source.get(arg_name) or _resolve_callee(
                        fp, arg_name, js_modules, links.import_targets
                    )
                    if arg_target:
                        links.callback_wires[(target[0], target[1], param_name)] = arg_target

    # 3. Resolve function-to-function calls (direct, imported, and callback params)
    for fp, mod in js_modules.items():
        for fn in mod.functions:
            src_key = (fp, fn.name)
            edges: list[tuple[str, str]] = []
            seen: set[tuple[str, str]] = set()
            for callee in fn.calls:
                target = links.callback_wires.get((fp, fn.name, callee)) or _resolve_callee(
                    fp, callee, js_modules, links.import_targets
                )
                if target and target != src_key and target not in seen:
                    seen.add(target)
                    edges.append(target)
            links.call_edges[src_key] = edges
            if fn.api_calls:
                links.resolved_apis[src_key] = list(fn.api_calls)

    return links


def _resolve_callee(
    from_file: str,
    name: str,
    js_modules: dict[str, ParsedJsModule],
    import_targets: dict[tuple[str, str], tuple[str, str]],
) -> tuple[str, str] | None:
    if (from_file, name) in import_targets:
        tgt_file, tgt_name = import_targets[(from_file, name)]
        if tgt_name != "*":
            return (tgt_file, tgt_name)
    mod = js_modules.get(from_file)
    if mod:
        for fn in mod.functions:
            if fn.name == name:
                return (from_file, fn.name)
    return None


def match_backend_endpoint(
    api_call: ApiCallInfo,
    endpoints: list[BackendEndpoint],
) -> BackendEndpoint | None:
    """Match a frontend fetch/apiFetch call against a parsed backend endpoint."""
    norm_path = api_call.path.rstrip("/") or "/"
    grouped = collapse_api_group(norm_path)
    best: BackendEndpoint | None = None
    for ep in endpoints:
        ep_path = ep.path.rstrip("/") or "/"
        if ep_path == norm_path:
            if ep.method == api_call.method:
                return ep
            best = ep
        elif ep_path.endswith("/:id") and norm_path.startswith(ep_path[:-3]):
            if ep.method == api_call.method:
                return ep
            best = ep
        elif best is None and collapse_api_group(ep_path) == grouped:
            best = ep
    return best


def collapse_api_group(path: str) -> str:
    """Group verbose REST paths like `/api/auth/challenge` -> `/api/auth/*` when needed."""
    parts = [p for p in path.split("/") if p]
    if len(parts) >= 3 and parts[0] == "api":
        return f"/api/{parts[1]}/*"
    return path
