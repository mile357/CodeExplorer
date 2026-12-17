"""Zero-dependency HTML & CSS structural parsers for CodeExplorer.

Extracts Plane 1 static UI controls, view navigation tabs, form inputs, dynamic
mount containers, stylesheet links, and CSS selector groups with exact line ranges.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from html.parser import HTMLParser

VOID_TAGS: frozenset[str] = frozenset(
    {
        "area",
        "base",
        "br",
        "col",
        "embed",
        "hr",
        "img",
        "input",
        "link",
        "meta",
        "param",
        "source",
        "track",
        "wbr",
    }
)


@dataclass
class HtmlElement:
    tag: str
    attrs: dict[str, str]
    line_start: int
    line_end: int
    text: str = ""
    children: list[HtmlElement] = field(default_factory=list)
    parent_view: str | None = None

    @property
    def elem_id(self) -> str:
        return (self.attrs.get("id") or "").strip()

    @property
    def classes(self) -> list[str]:
        return [c for c in (self.attrs.get("class") or "").split() if c]


@dataclass
class ParsedHtml:
    file_path: str
    title: str = ""
    brand: str = ""
    stylesheets: list[str] = field(default_factory=list)
    scripts: list[str] = field(default_factory=list)
    elements: list[HtmlElement] = field(default_factory=list)
    views: list[dict[str, str]] = field(default_factory=list)
    nav_element: HtmlElement | None = None


@dataclass
class CssRuleInfo:
    selector: str
    line_start: int
    line_end: int
    ids: set[str] = field(default_factory=set)
    classes: set[str] = field(default_factory=set)


@dataclass
class ParsedCss:
    file_path: str
    line_count: int
    rules: list[CssRuleInfo] = field(default_factory=list)
    all_ids: set[str] = field(default_factory=set)
    all_classes: set[str] = field(default_factory=set)


class _DOMLineParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.stack: list[HtmlElement] = []
        self.all_elements: list[HtmlElement] = []
        self.stylesheets: list[str] = []
        self.scripts: list[str] = []
        self.title_parts: list[str] = []
        self._in_title = False
        self._active_views: list[str] = []

    def _infer_view_from_attrs(self, tag: str, attrs: dict[str, str]) -> str | None:
        elem_id = (attrs.get("id") or "").strip()
        if attrs.get("data-view"):
            return attrs["data-view"].strip()
        if elem_id.startswith("view-") and len(elem_id) > 5:
            return elem_id[5:]
        if elem_id.startswith("tab-") and len(elem_id) > 4:
            return elem_id[4:]
        if tag in ("section", "div", "main") and elem_id.lower() in ("authscreen", "auth-screen"):
            return "auth"
        return None

    def handle_starttag(self, tag: str, attrs_list: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        line = self.getpos()[0]
        attrs = {k.lower(): (v if v is not None else "") for k, v in attrs_list}

        if tag_l == "title":
            self._in_title = True
        elif tag_l == "link":
            rel = attrs.get("rel", "").lower()
            href = attrs.get("href", "").strip()
            if "stylesheet" in rel and href:
                self.stylesheets.append(href)
        elif tag_l == "script":
            src = attrs.get("src", "").strip()
            if src:
                self.scripts.append(src)

        view_here = self._infer_view_from_attrs(tag_l, attrs)
        current_view = view_here or (self._active_views[-1] if self._active_views else None)

        elem = HtmlElement(
            tag=tag_l,
            attrs=attrs,
            line_start=line,
            line_end=line,
            parent_view=current_view,
        )
        if self.stack:
            self.stack[-1].children.append(elem)
        self.all_elements.append(elem)

        if tag_l not in VOID_TAGS:
            self.stack.append(elem)
            if view_here:
                self._active_views.append(view_here)

    def handle_startendtag(self, tag: str, attrs_list: list[tuple[str, str | None]]) -> None:
        self.handle_starttag(tag, attrs_list)
        tag_l = tag.lower()
        if tag_l not in VOID_TAGS and self.stack and self.stack[-1].tag == tag_l:
            self._pop_tag(tag_l)

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        if tag_l == "title":
            self._in_title = False
        self._pop_tag(tag_l)

    def _pop_tag(self, tag_l: str) -> None:
        line = self.getpos()[0]
        for idx in range(len(self.stack) - 1, -1, -1):
            if self.stack[idx].tag == tag_l:
                for popped in self.stack[idx:]:
                    popped.line_end = max(popped.line_start, line)
                    if self._active_views and self._infer_view_from_attrs(popped.tag, popped.attrs):
                        self._active_views.pop()
                del self.stack[idx:]
                break

    def handle_data(self, data: str) -> None:
        clean = " ".join(data.split())
        if not clean:
            return
        if self._in_title:
            self.title_parts.append(clean)
        if self.stack:
            top = self.stack[-1]
            top.text = f"{top.text} {clean}".strip() if top.text else clean


def _collect_text(elem: HtmlElement) -> str:
    parts = [elem.text] if elem.text else []
    for child in elem.children:
        ct = _collect_text(child)
        if ct:
            parts.append(ct)
    return " ".join(parts).strip()


def parse_html(file_path: str, text: str) -> ParsedHtml:
    """Parse an HTML document into structured elements, views, and asset links."""
    parser = _DOMLineParser()
    parser.feed(text)
    parser.close()

    parsed = ParsedHtml(
        file_path=file_path,
        title=" ".join(parser.title_parts).strip(),
        stylesheets=parser.stylesheets,
        scripts=parser.scripts,
        elements=parser.all_elements,
    )

    # Infer brand text from .brand, h1, or title prefix
    for elem in parser.all_elements:
        if "brand" in elem.classes or any("title" in c for c in elem.classes) or elem.tag == "h1":
            txt = _collect_text(elem)
            if txt and len(txt) <= 40:
                parsed.brand = txt
                break
    if not parsed.brand and parsed.title:
        parsed.brand = re.split(r"\s*[—–|-]\s*", parsed.title, maxsplit=1)[0].strip()[:32]

    # Discover view tabs inside <nav>
    seen_views: set[str] = set()
    for elem in parser.all_elements:
        if elem.tag != "nav":
            continue
        tabs: list[dict[str, str]] = []
        for child in elem.children:
            if child.tag not in ("button", "a"):
                continue
            vid = (
                child.attrs.get("data-route")
                or child.attrs.get("data-tab")
                or child.attrs.get("data-view")
                or (child.attrs.get("href", "").lstrip("#/") if child.attrs.get("href", "").startswith("#") else "")
            ).strip()
            label = _collect_text(child) or vid.title()
            if vid and vid not in seen_views:
                seen_views.add(vid)
                tabs.append({"id": vid, "label": label.title() if label.islower() else label})
        if tabs:
            parsed.nav_element = elem
            parsed.views = tabs
            break

    return parsed


CSS_COMMENT_RE = re.compile(r"/\*.*?\*/", re.S)
CSS_ID_RE = re.compile(r"#([A-Za-z_-][A-Za-z0-9_-]*)")
CSS_CLASS_RE = re.compile(r"\.([A-Za-z_-][A-Za-z0-9_-]*)")


def parse_css(file_path: str, text: str) -> ParsedCss:
    """Extract top-level CSS selectors and exact line spans without external deps."""
    # Replace comments with same number of newlines so line numbers stay exact
    def _blank_comment(match: re.Match[str]) -> str:
        return "\n" * match.group(0).count("\n")

    cleaned = CSS_COMMENT_RE.sub(_blank_comment, text)
    parsed = ParsedCss(file_path=file_path, line_count=max(1, len(text.splitlines())))

    depth = 0
    buf: list[str] = []
    sel_start_line = 1
    current_selector = ""
    rule_start_line = 1
    line = 1

    for ch in cleaned:
        if ch == "\n":
            line += 1
        if ch == "{":
            if depth == 0:
                current_selector = " ".join("".join(buf).split())
                rule_start_line = sel_start_line
                buf.clear()
            depth += 1
        elif ch == "}":
            if depth > 0:
                depth -= 1
                if depth == 0 and current_selector and not current_selector.startswith("@"):
                    ids = set(CSS_ID_RE.findall(current_selector))
                    classes = set(CSS_CLASS_RE.findall(current_selector))
                    parsed.rules.append(
                        CssRuleInfo(
                            selector=current_selector,
                            line_start=rule_start_line,
                            line_end=line,
                            ids=ids,
                            classes=classes,
                        )
                    )
                    parsed.all_ids.update(ids)
                    parsed.all_classes.update(classes)
                    current_selector = ""
                    buf.clear()
                    sel_start_line = line
        elif depth == 0:
            if not buf and ch.strip():
                sel_start_line = line
            if ch == ";":
                buf.clear()
            else:
                buf.append(ch)

    return parsed
