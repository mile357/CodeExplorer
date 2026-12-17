"""Pure Python JS/TS/JSX/TSX structural AST analyzer for CodeExplorer.

Extracts imports, exports, functions/React components, state stores/hooks,
DOM & JSX UI controls, event listeners, call graphs, API/fetch endpoints,
navigation routes, and Express backend routes with exact line ranges.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from code_explorer.analyzer.js_tokenizer import Token, find_matching_delim, tokenize_js

JS_RESERVED: frozenset[str] = frozenset(
    {
        "if",
        "for",
        "while",
        "switch",
        "catch",
        "return",
        "throw",
        "typeof",
        "await",
        "new",
        "function",
        "const",
        "let",
        "var",
        "else",
        "try",
        "finally",
        "case",
        "default",
        "import",
        "export",
        "from",
        "class",
        "extends",
        "super",
        "this",
        "true",
        "false",
        "null",
        "undefined",
    }
)

JSX_UI_TAGS: frozenset[str] = frozenset(
    {"button", "form", "input", "nav", "a", "select", "textarea", "Link", "NavLink"}
)

JSX_TAG_RE = re.compile(
    r"<(?P<tag>[A-Za-z][A-Za-z0-9._]*)(?P<attrs>(?:\s+[^<>\"'{}]*(?:(?:\"[^\"]*\")|(?:'[^']*')|(?:\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}))?)*)\s*(?P<self>/)?>",
    re.S,
)
JSX_EVENT_RE = re.compile(r"\b(onClick|onSubmit|onChange|onInput)\s*=\s*\{([^}]+)\}")
JSX_STR_ATTR_RE = re.compile(r"""\b(placeholder|to|href|id|type|aria-label|title|data-route|data-tab|path)\s*=\s*["']([^"']+)["']""")
MOCK_ENDPOINT_RE = re.compile(
    r"""endpoint\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE)\s+(/[^"'`$]+(?:\$\{[^}]+\}[^"'`]*)?)["'`]""",
    re.IGNORECASE,
)
EXPRESS_ROUTE_RE = re.compile(
    r"""\b(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*["'](/[^"']+)["']""",
    re.IGNORECASE,
)
MUTATE_METHOD_RE = re.compile(r"\b(push|pop|splice|shift|unshift|set|delete|clear|sort|reverse)\b")


@dataclass
class ImportInfo:
    specifier: str
    names: dict[str, str] = field(default_factory=dict)  # local_name -> imported_name
    is_side_effect: bool = False
    line: int = 1


@dataclass
class StateInfo:
    name: str
    setter: str | None
    kind: str  # "store" | "hook"
    line_start: int
    line_end: int
    persistence: str = "memory"


@dataclass
class JsxElementInfo:
    tag: str
    is_component: bool
    line: int
    events: dict[str, str] = field(default_factory=dict)
    attrs: dict[str, str] = field(default_factory=dict)
    label: str = ""


@dataclass
class ApiCallInfo:
    method: str
    path: str
    line: int
    is_mock: bool = False


@dataclass
class DomBindingInfo:
    selector: str
    kind: str  # "id" | "selector" | "created"
    event: str | None
    line: int
    label: str = ""
    callback_calls: list[str] = field(default_factory=list)


@dataclass
class FunctionInfo:
    name: str
    line_start: int
    line_end: int
    is_async: bool = False
    is_exported: bool = False
    is_react_component: bool = False
    params: list[str] = field(default_factory=list)
    calls: list[str] = field(default_factory=list)
    dom_bindings: list[DomBindingInfo] = field(default_factory=list)
    jsx_elements: list[JsxElementInfo] = field(default_factory=list)
    hooks: list[StateInfo] = field(default_factory=list)
    api_calls: list[ApiCallInfo] = field(default_factory=list)
    nav_targets: list[str] = field(default_factory=list)
    reads_state: set[str] = field(default_factory=set)
    mutates_state: set[str] = field(default_factory=set)
    uses_storage: bool = False


@dataclass
class ExpressRouteInfo:
    method: str
    path: str
    line_start: int
    line_end: int


@dataclass
class ParsedJsModule:
    file_path: str
    line_count: int
    imports: list[ImportInfo] = field(default_factory=list)
    exports: set[str] = field(default_factory=set)
    functions: list[FunctionInfo] = field(default_factory=list)
    stores: list[StateInfo] = field(default_factory=list)
    top_level_calls: list[tuple[str, list[str], str | None, int]] = field(default_factory=list)
    api_calls: list[ApiCallInfo] = field(default_factory=list)
    express_routes: list[ExpressRouteInfo] = field(default_factory=list)
    uses_storage: bool = False


def _normalize_api_path(raw: str) -> str:
    cleaned = raw.strip().split("?", 1)[0]
    cleaned = re.sub(r"\$\{[^}]+\}", ":id", cleaned)
    cleaned = re.sub(r"//+", "/", cleaned)
    return cleaned


def _extract_imports(tokens: list[Token]) -> list[ImportInfo]:
    imports: list[ImportInfo] = []
    n = len(tokens)
    i = 0
    while i < n:
        if tokens[i].kind == "IDENT" and tokens[i].value == "import":
            line = tokens[i].line
            j = i + 1
            if j < n and tokens[j].kind == "STRING":
                imports.append(ImportInfo(specifier=tokens[j].value, is_side_effect=True, line=line))
                i = j + 1
                continue
            names: dict[str, str] = {}
            while j < n and not (tokens[j].kind == "IDENT" and tokens[j].value == "from"):
                if tokens[j].kind == "PUNCT" and tokens[j].value == ";":
                    break
                if tokens[j].kind == "PUNCT" and tokens[j].value == "{":
                    end_b = find_matching_delim(tokens, j, "{", "}")
                    k = j + 1
                    while k < end_b:
                        if tokens[k].kind == "IDENT":
                            orig = tokens[k].value
                            local = orig
                            if k + 2 < end_b and tokens[k + 1].value == "as" and tokens[k + 2].kind == "IDENT":
                                local = tokens[k + 2].value
                                k += 2
                            names[local] = orig
                        k += 1
                    j = end_b + 1
                    continue
                if tokens[j].kind == "PUNCT" and tokens[j].value == "*":
                    if j + 2 < n and tokens[j + 1].value == "as" and tokens[j + 2].kind == "IDENT":
                        names[tokens[j + 2].value] = "*"
                        j += 3
                        continue
                if tokens[j].kind == "IDENT" and tokens[j].value != "type":
                    names[tokens[j].value] = "default"
                j += 1
            if j + 1 < n and tokens[j].value == "from" and tokens[j + 1].kind == "STRING":
                imports.append(ImportInfo(specifier=tokens[j + 1].value, names=names, line=line))
                i = j + 2
                continue
        i += 1
    return imports


def _extract_params(tokens: list[Token], paren_start: int, paren_end: int) -> list[str]:
    params: list[str] = []
    depth = 0
    for idx in range(paren_start + 1, paren_end):
        tok = tokens[idx]
        if tok.kind == "PUNCT" and tok.value in ("(", "[", "{"):
            depth += 1
            continue
        if tok.kind == "PUNCT" and tok.value in (")", "]", "}"):
            depth = max(0, depth - 1)
            continue
        if depth <= 1 and tok.kind == "IDENT":
            prev = tokens[idx - 1] if idx > paren_start else None
            if prev and prev.kind == "PUNCT" and prev.value in (":", "="):
                continue
            if tok.value not in JS_RESERVED:
                params.append(tok.value)
    return params


def _scan_jsx_in_slice(slice_text: str, base_line: int) -> list[JsxElementInfo]:
    found: list[JsxElementInfo] = []
    for m in JSX_TAG_RE.finditer(slice_text):
        tag = m.group("tag")
        if tag in ("script", "style", "svg", "path", "circle", "rect", "polyline", "g"):
            continue
        is_component = tag[0].isupper() and tag not in ("Link", "NavLink", "Route", "Routes")
        attrs_raw = m.group("attrs") or ""
        events = {k: v.strip() for k, v in JSX_EVENT_RE.findall(attrs_raw)}
        attrs = dict(JSX_STR_ATTR_RE.findall(attrs_raw))
        is_ui = tag in JSX_UI_TAGS or bool(events) or tag == "Route"
        if not is_component and not is_ui:
            continue

        line = base_line + slice_text.count("\n", 0, m.start())
        label = ""
        if not m.group("self"):
            close_pat = f"</{tag}>"
            close_pos = slice_text.find(close_pat, m.end(), m.end() + 220)
            if close_pos != -1:
                inner = re.sub(r"<[^>]+>|\{[^}]*\}", " ", slice_text[m.end() : close_pos])
                label = " ".join(inner.split())[:40]
        if not label:
            label = attrs.get("aria-label") or attrs.get("title") or attrs.get("placeholder") or ""
        found.append(
            JsxElementInfo(
                tag=tag,
                is_component=is_component,
                line=line,
                events=events,
                attrs=attrs,
                label=label,
            )
        )
    return found


def _analyze_body(
    fn: FunctionInfo,
    tokens: list[Token],
    body_start: int,
    body_end: int,
    raw_text: str,
    store_names: set[str],
    allow_jsx: bool,
) -> None:
    var_to_dom: dict[str, tuple[str, str]] = {}  # var -> (selector, kind)
    calls_seen: list[str] = []

    i = body_start
    while i <= body_end:
        tok = tokens[i]

        # Storage persistence detection
        if tok.kind == "IDENT" and tok.value in ("localStorage", "sessionStorage", "indexedDB"):
            fn.uses_storage = True

        # React useState / useReducer hooks: const [x, setX] = useState(...)
        if (
            tok.kind == "IDENT"
            and tok.value in ("const", "let")
            and i + 6 <= body_end
            and tokens[i + 1].value == "["
            and tokens[i + 2].kind == "IDENT"
        ):
            state_var = tokens[i + 2].value
            setter_var = None
            k = i + 3
            if k + 1 <= body_end and tokens[k].value == "," and tokens[k + 1].kind == "IDENT":
                setter_var = tokens[k + 1].value
            close_sq = find_matching_delim(tokens, i + 1, "[", "]")
            if close_sq + 2 <= body_end and tokens[close_sq + 1].value == "=":
                hook_tok = tokens[close_sq + 2]
                if hook_tok.kind == "IDENT" and hook_tok.value in ("useState", "useReducer"):
                    fn.hooks.append(
                        StateInfo(
                            name=state_var,
                            setter=setter_var,
                            kind="hook",
                            line_start=tok.line,
                            line_end=hook_tok.line,
                        )
                    )
                    store_names.add(state_var)

        # Track DOM variable bindings: const x = document.getElementById("...") / querySelector("...")
        if tok.kind == "IDENT" and tok.value in ("const", "let", "var") and i + 5 <= body_end:
            var_tok = tokens[i + 1]
            if var_tok.kind == "IDENT" and tokens[i + 2].value == "=":
                # Look ahead a few tokens for getElementById / querySelector / createElement
                for look in range(i + 3, min(i + 8, body_end + 1)):
                    lt = tokens[look]
                    if lt.kind == "IDENT" and lt.value in (
                        "getElementById",
                        "querySelector",
                        "querySelectorAll",
                        "createElement",
                    ):
                        if look + 2 <= body_end and tokens[look + 1].value == "(" and tokens[look + 2].kind in ("STRING", "TEMPLATE"):
                            arg = tokens[look + 2].value
                            bkind = (
                                "id"
                                if lt.value == "getElementById"
                                else ("created" if lt.value == "createElement" else "selector")
                            )
                            var_to_dom[var_tok.value] = (arg, bkind)
                            if bkind in ("id", "selector"):
                                fn.dom_bindings.append(
                                    DomBindingInfo(selector=arg, kind=bkind, event=None, line=lt.line)
                                )
                        break

        # Direct document.getElementById / querySelectorAll without variable capture
        if (
            tok.kind == "IDENT"
            and tok.value in ("getElementById", "querySelector", "querySelectorAll")
            and i + 2 <= body_end
            and tokens[i + 1].value == "("
            and tokens[i + 2].kind in ("STRING", "TEMPLATE")
        ):
            arg = tokens[i + 2].value
            bkind = "id" if tok.value == "getElementById" else "selector"
            if not any(b.selector == arg and b.line == tok.line for b in fn.dom_bindings):
                fn.dom_bindings.append(DomBindingInfo(selector=arg, kind=bkind, event=None, line=tok.line))

        # Event listener binding: target.addEventListener("click", cb)
        # Supports both `btn.addEventListener(...)` and chained `document.getElementById("id")?.addEventListener(...)`
        if (
            tok.kind == "IDENT"
            and tok.value == "addEventListener"
            and i >= 2
            and tokens[i - 1].value in (".", "?.")
            and i + 2 <= body_end
            and tokens[i + 1].value == "("
            and tokens[i + 2].kind == "STRING"
        ):
            ev_name = tokens[i + 2].value
            call_end = find_matching_delim(tokens, i + 1, "(", ")")

            # Extract specific callee identifiers inside the listener callback argument
            cb_calls: list[str] = []
            for k in range(i + 3, call_end):
                kt = tokens[k]
                if (
                    kt.kind == "IDENT"
                    and kt.value not in JS_RESERVED
                    and k + 1 < call_end
                    and tokens[k + 1].value == "("
                    and (k == i + 3 or tokens[k - 1].value not in (".", "?."))
                ):
                    if kt.value not in cb_calls:
                        cb_calls.append(kt.value)
                # Direct function reference as 2nd arg: addEventListener("click", handleSave)
                elif (
                    k == i + 4
                    and tokens[i + 3].value == ","
                    and kt.kind == "IDENT"
                    and kt.value not in JS_RESERVED
                    and (k + 1 >= call_end or tokens[k + 1].value in (",", ")"))
                ):
                    if kt.value not in cb_calls:
                        cb_calls.append(kt.value)

            # Check chained `document.getElementById("x")?.addEventListener(...)`
            chained_sel: tuple[str, str] | None = None
            if i >= 5 and tokens[i - 2].value == ")":
                # Walk back to matching '(' of getElementById / querySelector
                depth_p = 0
                open_p = -1
                for back in range(i - 2, max(body_start - 1, i - 10), -1):
                    if tokens[back].value == ")":
                        depth_p += 1
                    elif tokens[back].value == "(":
                        depth_p -= 1
                        if depth_p == 0:
                            open_p = back
                            break
                if open_p > body_start and tokens[open_p - 1].kind == "IDENT":
                    dom_fn = tokens[open_p - 1].value
                    if (
                        dom_fn in ("getElementById", "querySelector")
                        and open_p + 1 < i - 2
                        and tokens[open_p + 1].kind in ("STRING", "TEMPLATE")
                    ):
                        chained_sel = (
                            tokens[open_p + 1].value,
                            "id" if dom_fn == "getElementById" else "selector",
                        )

            if chained_sel is not None:
                sel, bkind = chained_sel
                fn.dom_bindings.append(
                    DomBindingInfo(
                        selector=sel,
                        kind=bkind,
                        event=ev_name,
                        line=tok.line,
                        label=sel,
                        callback_calls=cb_calls,
                    )
                )
            else:
                target_var = tokens[i - 2].value if tokens[i - 2].kind == "IDENT" else ""
                if target_var in var_to_dom:
                    sel, bkind = var_to_dom[target_var]
                    if bkind == "created" and sel.lower() != "button":
                        pass
                    else:
                        fn.dom_bindings.append(
                            DomBindingInfo(
                                selector=sel,
                                kind=bkind,
                                event=ev_name,
                                line=tok.line,
                                label=target_var,
                                callback_calls=cb_calls,
                            )
                        )

        # Function / method calls
        if tok.kind == "IDENT" and tok.value not in JS_RESERVED and i + 1 <= body_end and tokens[i + 1].value == "(":
            callee = tok.value
            is_method = i > body_start and tokens[i - 1].value == "."
            owner = tokens[i - 2].value if is_method and i - 2 >= body_start and tokens[i - 2].kind == "IDENT" else ""

            # Fetch / apiFetch / axios detection
            if callee in ("fetch", "apiFetch") or callee.endswith("Fetch") or (
                owner == "axios" and callee in ("get", "post", "put", "patch", "delete")
            ):
                p_end = find_matching_delim(tokens, i + 1, "(", ")")
                arg_tok = tokens[i + 2] if i + 2 < p_end else None
                if arg_tok and arg_tok.kind in ("STRING", "TEMPLATE"):
                    path = _normalize_api_path(arg_tok.value)
                    if path.startswith("/") or path.startswith("http"):
                        method = callee.upper() if owner == "axios" else "GET"
                        for k in range(i + 2, p_end):
                            if tokens[k].value == "method" and k + 2 < p_end and tokens[k + 1].value == ":" and tokens[k + 2].kind == "STRING":
                                method = tokens[k + 2].value.upper()
                                break
                        fn.api_calls.append(ApiCallInfo(method=method, path=path, line=tok.line))

            # Navigation calls
            if callee in ("navigate", "navigateToView", "setActiveTab", "pushState"):
                if i + 2 <= body_end and tokens[i + 2].kind == "STRING":
                    fn.nav_targets.append(tokens[i + 2].value)

            # Record call
            if not is_method:
                if callee not in calls_seen:
                    calls_seen.append(callee)
            elif owner in store_names:
                if MUTATE_METHOD_RE.match(callee):
                    fn.mutates_state.add(owner)
                else:
                    fn.reads_state.add(owner)

        # State read / mutation on store identifiers (`state.x = ...` vs `state.x`)
        if tok.kind == "IDENT" and tok.value in store_names:
            nxt = tokens[i + 1] if i + 1 <= body_end else None
            if nxt and nxt.value in ("=", "+=", "-="):
                fn.mutates_state.add(tok.value)
            elif nxt and nxt.value == "." and i + 3 <= body_end and tokens[i + 3].value in ("=", "+=", "-="):
                fn.mutates_state.add(tok.value)
            else:
                fn.reads_state.add(tok.value)

        i += 1

    fn.calls = calls_seen

    # Mock API endpoints inside function slice (`endpoint: "POST /api/tasks"`)
    start_off = tokens[body_start].offset
    end_off = tokens[body_end].offset + len(tokens[body_end].value) + 2
    slice_text = raw_text[start_off:end_off]
    base_line = tokens[body_start].line
    for m in MOCK_ENDPOINT_RE.finditer(slice_text):
        mline = base_line + slice_text.count("\n", 0, m.start())
        fn.api_calls.append(
            ApiCallInfo(
                method=m.group(1).upper(),
                path=_normalize_api_path(m.group(2)),
                line=mline,
                is_mock=True,
            )
        )

    # JSX scanning for React/TSX components
    if allow_jsx and "<" in slice_text:
        jsx_elems = _scan_jsx_in_slice(slice_text, base_line)
        if jsx_elems:
            fn.jsx_elements = jsx_elems
            if fn.name and fn.name[0].isupper():
                fn.is_react_component = True


def parse_js_module(file_path: str, text: str) -> ParsedJsModule:
    """Parse a JS/TS/JSX/TSX module into functions, stores, imports, JSX, and API calls."""
    tokens = tokenize_js(text)
    line_count = max(1, len(text.splitlines()))
    mod = ParsedJsModule(file_path=file_path, line_count=line_count)
    mod.imports = _extract_imports(tokens)
    mod.uses_storage = any(k in text for k in ("localStorage", "sessionStorage", "indexedDB"))

    allow_jsx = file_path.endswith((".jsx", ".tsx")) or ("React" in text) or any(
        imp.specifier.startswith("react") for imp in mod.imports
    )

    # First pass: collect top-level module stores & exports
    n = len(tokens)
    depth = 0
    i = 0
    store_names: set[str] = set()
    while i < n:
        tok = tokens[i]
        if tok.kind == "PUNCT" and tok.value == "{":
            depth += 1
        elif tok.kind == "PUNCT" and tok.value == "}":
            depth = max(0, depth - 1)

        if depth == 0 and tok.kind == "IDENT" and tok.value in ("let", "const", "var"):
            if i + 3 < n and tokens[i + 1].kind == "IDENT" and tokens[i + 2].value == "=":
                vname = tokens[i + 1].value
                rhs = tokens[i + 3]
                is_state_like = (
                    (tok.value == "let" and rhs.value in ("[", "{", "null", "0", "false", "true"))
                    or (
                        vname.lower() in ("state", "store", "tasks", "notes", "entries", "auditevents", "cart")
                        and rhs.value in ("[", "{")
                    )
                    or (rhs.kind == "IDENT" and rhs.value == "createContext")
                )
                if is_state_like and not vname.isupper():
                    end_idx = i + 3
                    if rhs.value == "{":
                        end_idx = find_matching_delim(tokens, i + 3, "{", "}")
                    elif rhs.value == "[":
                        end_idx = find_matching_delim(tokens, i + 3, "[", "]")
                    persistence = "localStorage" if mod.uses_storage else "memory"
                    mod.stores.append(
                        StateInfo(
                            name=vname,
                            setter=None,
                            kind="store",
                            line_start=tok.line,
                            line_end=tokens[end_idx].line,
                            persistence=persistence,
                        )
                    )
                    store_names.add(vname)
        i += 1

    # Second pass: top-level functions, arrow functions, and top-level mount calls
    depth = 0
    i = 0
    while i < n:
        tok = tokens[i]
        if tok.kind == "PUNCT" and tok.value == "{":
            depth += 1
            i += 1
            continue
        if tok.kind == "PUNCT" and tok.value == "}":
            depth = max(0, depth - 1)
            i += 1
            continue

        if depth == 0:
            is_exported = False
            start_i = i
            if tok.kind == "IDENT" and tok.value == "export":
                is_exported = True
                i += 1
                if i < n and tokens[i].kind == "IDENT" and tokens[i].value == "default":
                    i += 1
                if i >= n:
                    break
                tok = tokens[i]

            # [async] function name(...) { ... }
            is_async = False
            if tok.kind == "IDENT" and tok.value == "async" and i + 1 < n and tokens[i + 1].value == "function":
                is_async = True
                i += 1
                tok = tokens[i]

            if tok.kind == "IDENT" and tok.value == "function" and i + 2 < n and tokens[i + 1].kind == "IDENT":
                fname = tokens[i + 1].value
                p_start = i + 2
                if p_start < n and tokens[p_start].value == "(":
                    p_end = find_matching_delim(tokens, p_start, "(", ")")
                    # Skip optional TS return type until '{'
                    b_start = p_end + 1
                    while b_start < n and tokens[b_start].value != "{":
                        b_start += 1
                    if b_start < n and tokens[b_start].value == "{":
                        b_end = find_matching_delim(tokens, b_start, "{", "}")
                        fn = FunctionInfo(
                            name=fname,
                            line_start=tokens[start_i].line,
                            line_end=tokens[b_end].line,
                            is_async=is_async,
                            is_exported=is_exported,
                            params=_extract_params(tokens, p_start, p_end),
                        )
                        if is_exported:
                            mod.exports.add(fname)
                        _analyze_body(fn, tokens, b_start, b_end, text, set(store_names), allow_jsx)
                        mod.functions.append(fn)
                        i = b_end + 1
                        continue

            # const Name = [async] (...) => { ... }
            if tok.kind == "IDENT" and tok.value in ("const", "let") and i + 3 < n and tokens[i + 1].kind == "IDENT":
                vname = tokens[i + 1].value
                eq_idx = i + 2
                # Skip optional TS type annotation `: React.FC<Props>`
                while eq_idx < n and tokens[eq_idx].value not in ("=", ";"):
                    eq_idx += 1
                if eq_idx + 1 < n and tokens[eq_idx].value == "=":
                    rhs_i = eq_idx + 1
                    arr_async = False
                    if tokens[rhs_i].kind == "IDENT" and tokens[rhs_i].value == "async":
                        arr_async = True
                        rhs_i += 1
                    if rhs_i < n and tokens[rhs_i].value == "(":
                        p_end = find_matching_delim(tokens, rhs_i, "(", ")")
                        arrow_i = p_end + 1
                        while arrow_i < n and tokens[arrow_i].value not in ("=>", ";"):
                            arrow_i += 1
                        if arrow_i + 1 < n and tokens[arrow_i].value == "=>":
                            b_start = arrow_i + 1
                            if tokens[b_start].value == "{":
                                b_end = find_matching_delim(tokens, b_start, "{", "}")
                            elif tokens[b_start].value == "(":
                                b_end = find_matching_delim(tokens, b_start, "(", ")")
                            else:
                                b_end = b_start
                                while b_end + 1 < n and tokens[b_end].value != ";":
                                    b_end += 1
                            fn = FunctionInfo(
                                name=vname,
                                line_start=tokens[start_i].line,
                                line_end=tokens[b_end].line,
                                is_async=arr_async,
                                is_exported=is_exported,
                                params=_extract_params(tokens, rhs_i, p_end),
                            )
                            if is_exported:
                                mod.exports.add(vname)
                            _analyze_body(fn, tokens, b_start, b_end, text, set(store_names), allow_jsx)
                            mod.functions.append(fn)
                            i = b_end + 1
                            continue

                    # Top-level assignment from call: const renderList = mountTaskList();
                    if (
                        rhs_i + 1 < n
                        and tokens[rhs_i].kind == "IDENT"
                        and tokens[rhs_i + 1].value == "("
                    ):
                        callee = tokens[rhs_i].value
                        c_end = find_matching_delim(tokens, rhs_i + 1, "(", ")")
                        args = [
                            tokens[k].value
                            for k in range(rhs_i + 2, c_end)
                            if tokens[k].kind == "IDENT"
                        ]
                        mod.top_level_calls.append((callee, args, vname, tok.line))

            # Bare top-level call: mountTaskForm(renderList);
            if (
                tok.kind == "IDENT"
                and tok.value not in JS_RESERVED
                and i + 1 < n
                and tokens[i + 1].value == "("
            ):
                c_end = find_matching_delim(tokens, i + 1, "(", ")")
                args = [
                    tokens[k].value for k in range(i + 2, c_end) if tokens[k].kind == "IDENT"
                ]
                mod.top_level_calls.append((tok.value, args, None, tok.line))
                i = c_end + 1
                continue

        i += 1

    # Express routes (if backend JS/TS file)
    for m in EXPRESS_ROUTE_RE.finditer(text):
        line = text.count("\n", 0, m.start()) + 1
        mod.express_routes.append(
            ExpressRouteInfo(
                method=m.group(1).upper(),
                path=m.group(2),
                line_start=line,
                line_end=min(line_count, line + 8),
            )
        )

    # Aggregate module-level API calls
    for fn in mod.functions:
        mod.api_calls.extend(fn.api_calls)

    return mod
