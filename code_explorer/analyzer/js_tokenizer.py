"""Zero-dependency JS/TS/JSX/TSX tokenizer and structural span helpers.

Handles comments, single/double quoted strings, nested template literals (`...${...}...`),
regex literals vs division operators, and balanced delimiter matching.
"""

from __future__ import annotations

from dataclasses import dataclass

REGEX_PREV_KEYWORDS: frozenset[str] = frozenset(
    {
        "return",
        "throw",
        "case",
        "in",
        "of",
        "typeof",
        "void",
        "delete",
        "await",
        "yield",
        "new",
        "else",
        "do",
    }
)

REGEX_PREV_PUNCT: frozenset[str] = frozenset(
    {
        "(",
        "[",
        "{",
        ",",
        ";",
        ":",
        "=",
        "!",
        "?",
        "&",
        "|",
        "^",
        "~",
        "+",
        "-",
        "*",
        "%",
        "<",
        ">",
        "=>",
        "&&",
        "||",
        "??",
        "==",
        "!=",
        "===",
        "!==",
        "+=",
        "-=",
        "*=",
        "/=",
        "...",
    }
)

MULTI_CHAR_PUNCT: tuple[str, ...] = (
    "===",
    "!==",
    "...",
    "=>",
    "==",
    "!=",
    "<=",
    ">=",
    "&&",
    "||",
    "??",
    "?.",
    "+=",
    "-=",
    "*=",
    "/=",
    "++",
    "--",
    "</",
    "/>",
)


@dataclass(frozen=True)
class Token:
    kind: str  # "IDENT", "STRING", "TEMPLATE", "NUMBER", "REGEX", "PUNCT"
    value: str
    line: int
    offset: int


def _scan_template(text: str, i: int, line: int) -> tuple[str, int, int]:
    """Scan a JS template literal starting at the opening backtick `text[i]`."""
    n = len(text)
    i += 1  # consume opening `
    buf: list[str] = []
    while i < n:
        c = text[i]
        if c == "\\" and i + 1 < n:
            if text[i + 1] == "\n":
                line += 1
            buf.append(c)
            buf.append(text[i + 1])
            i += 2
            continue
        if c == "`":
            i += 1
            break
        if c == "$" and i + 1 < n and text[i + 1] == "{":
            buf.append("${")
            i += 2
            expr_depth = 1
            while i < n and expr_depth > 0:
                ec = text[i]
                if ec == "\\" and i + 1 < n:
                    if text[i + 1] == "\n":
                        line += 1
                    buf.append(text[i : i + 2])
                    i += 2
                    continue
                if ec == "`":
                    inner, i, line = _scan_template(text, i, line)
                    buf.append("`" + inner + "`")
                    continue
                if ec in ("'", '"'):
                    q = ec
                    buf.append(ec)
                    i += 1
                    while i < n and text[i] != q:
                        if text[i] == "\\" and i + 1 < n:
                            if text[i + 1] == "\n":
                                line += 1
                            buf.append(text[i : i + 2])
                            i += 2
                            continue
                        if text[i] == "\n":
                            line += 1
                            break
                        buf.append(text[i])
                        i += 1
                    if i < n:
                        buf.append(text[i])
                        i += 1
                    continue
                if ec == "/" and i + 1 < n and text[i + 1] == "/":
                    while i < n and text[i] != "\n":
                        i += 1
                    continue
                if ec == "/" and i + 1 < n and text[i + 1] == "*":
                    i += 2
                    while i < n:
                        if text[i] == "\n":
                            line += 1
                        if text[i] == "*" and i + 1 < n and text[i + 1] == "/":
                            i += 2
                            break
                        i += 1
                    continue
                if ec == "\n":
                    line += 1
                if ec == "{":
                    expr_depth += 1
                elif ec == "}":
                    expr_depth -= 1
                buf.append(ec)
                i += 1
            continue
        if c == "\n":
            line += 1
        buf.append(c)
        i += 1
    return "".join(buf), i, line


def tokenize_js(text: str) -> list[Token]:
    """Tokenize JS/TS/JSX/TSX source while preserving exact 1-based line numbers."""
    tokens: list[Token] = []
    n = len(text)
    i = 0
    line = 1

    while i < n:
        ch = text[i]

        # Whitespace
        if ch in " \t\r\n":
            if ch == "\n":
                line += 1
            i += 1
            continue

        # Single-line comment
        if ch == "/" and i + 1 < n and text[i + 1] == "/":
            i += 2
            while i < n and text[i] != "\n":
                i += 1
            continue

        # Block comment
        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            i += 2
            while i < n:
                if text[i] == "\n":
                    line += 1
                if text[i] == "*" and i + 1 < n and text[i + 1] == "/":
                    i += 2
                    break
                i += 1
            continue

        # Single or double quoted string
        if ch in ("'", '"'):
            quote = ch
            start_line = line
            start_off = i
            i += 1
            chars: list[str] = []
            while i < n:
                c = text[i]
                if c == "\\" and i + 1 < n:
                    nxt = text[i + 1]
                    if nxt == "\n":
                        line += 1
                    chars.append(nxt)
                    i += 2
                    continue
                if c == quote:
                    i += 1
                    break
                if c == "\n":
                    line += 1
                    break
                chars.append(c)
                i += 1
            tokens.append(Token("STRING", "".join(chars), start_line, start_off))
            continue

        # Template literal with recursive nested `${...}` support
        if ch == "`":
            start_line = line
            start_off = i
            tpl_value, i, line = _scan_template(text, i, line)
            tokens.append(Token("TEMPLATE", tpl_value, start_line, start_off))
            continue

        # Regex literal heuristic
        if ch == "/":
            prev = tokens[-1] if tokens else None
            is_regex = prev is None or (
                (prev.kind == "PUNCT" and prev.value in REGEX_PREV_PUNCT)
                or (prev.kind == "IDENT" and prev.value in REGEX_PREV_KEYWORDS)
            )
            if is_regex:
                start_line = line
                start_off = i
                i += 1
                in_class = False
                while i < n:
                    c = text[i]
                    if c == "\n":
                        break
                    if c == "\\" and i + 1 < n:
                        i += 2
                        continue
                    if c == "[":
                        in_class = True
                    elif c == "]":
                        in_class = False
                    elif c == "/" and not in_class:
                        i += 1
                        while i < n and text[i].isalpha():
                            i += 1
                        break
                    i += 1
                tokens.append(Token("REGEX", text[start_off:i], start_line, start_off))
                continue

        # Identifier / keyword
        if ch.isalpha() or ch in ("_", "$"):
            start_off = i
            i += 1
            while i < n and (text[i].isalnum() or text[i] in ("_", "$")):
                i += 1
            tokens.append(Token("IDENT", text[start_off:i], line, start_off))
            continue

        # Number
        if ch.isdigit():
            start_off = i
            i += 1
            while i < n and (text[i].isalnum() or text[i] in (".", "_")):
                i += 1
            tokens.append(Token("NUMBER", text[start_off:i], line, start_off))
            continue

        # Multi-character punctuation
        matched = False
        for op in MULTI_CHAR_PUNCT:
            if text.startswith(op, i):
                tokens.append(Token("PUNCT", op, line, i))
                i += len(op)
                matched = True
                break
        if matched:
            continue

        # Single-character punctuation
        tokens.append(Token("PUNCT", ch, line, i))
        i += 1

    return tokens


def find_matching_delim(tokens: list[Token], start_idx: int, open_ch: str, close_ch: str) -> int:
    """Return index of matching closing delimiter token, or len(tokens) - 1 if unbalanced."""
    depth = 0
    for idx in range(start_idx, len(tokens)):
        tok = tokens[idx]
        if tok.kind == "PUNCT":
            if tok.value == open_ch:
                depth += 1
            elif tok.value == close_ch:
                depth -= 1
                if depth == 0:
                    return idx
    return max(start_idx, len(tokens) - 1)
