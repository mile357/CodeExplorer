/**
 * Zero-dependency, XSS-safe token-based syntax highlighter.
 * Strictly constructs DOM text nodes and <span> elements — never uses innerHTML.
 */

const JS_KEYWORDS = new Set([
  "import", "export", "from", "default", "function", "async", "await", "return",
  "const", "let", "var", "if", "else", "for", "of", "in", "while", "new",
  "try", "catch", "finally", "throw", "true", "false", "null", "undefined", "class",
]);

const TOKEN_RE = /(\/\/.*$|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|<\/?[a-zA-Z][\w:-]*|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_$][\w$-]*\b)/gm;

export function tokenizeLine(line, isMarkup) {
  const tokens = [];
  let lastIndex = 0;
  TOKEN_RE.lastIndex = 0;

  let match;
  while ((match = TOKEN_RE.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "plain", text: line.slice(lastIndex, match.index) });
    }
    const text = match[0];
    let type = "plain";
    if (text.startsWith("//") || text.startsWith("/*") || text.startsWith("<!--")) {
      type = "comment";
    } else if (text.startsWith('"') || text.startsWith("'") || text.startsWith("`")) {
      type = "string";
    } else if (text.startsWith("<")) {
      type = "tag";
    } else if (/^\d/.test(text)) {
      type = "number";
    } else if (JS_KEYWORDS.has(text)) {
      type = "keyword";
    } else if (isMarkup && line[match.index + text.length] === "=") {
      type = "attr";
    }
    tokens.push({ type, text });
    lastIndex = match.index + text.length;
  }

  if (lastIndex < line.length) {
    tokens.push({ type: "plain", text: line.slice(lastIndex) });
  }
  return tokens;
}

export function createHighlightedCodeElement(codeSnippet, lineStart = 1, filePath = "") {
  const fragment = document.createDocumentFragment();
  const isMarkup = /\.(html|htm|svg|jsx|tsx)$/i.test(filePath);
  const lines = String(codeSnippet ?? "").split(/\r?\n/);

  lines.forEach((lineText, idx) => {
    const row = document.createElement("div");
    row.className = "code-line";

    const lineno = document.createElement("span");
    lineno.className = "code-lineno";
    lineno.textContent = String(lineStart + idx);

    const content = document.createElement("span");
    content.className = "code-content";

    const tokens = tokenizeLine(lineText, isMarkup);
    for (const tok of tokens) {
      if (tok.type === "plain") {
        content.appendChild(document.createTextNode(tok.text));
      } else {
        const span = document.createElement("span");
        span.className = `tok-${tok.type}`;
        span.textContent = tok.text;
        content.appendChild(span);
      }
    }

    row.append(lineno, content);
    fragment.appendChild(row);
  });

  return fragment;
}
