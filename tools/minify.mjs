// Zero-dependency safe JS, CSS, and HTML-shell minifier for tools/build.mjs.
// Uses O(N) chunked output, preserves ASI-safe newlines in JS, template literal contents,
// APP_VERSION line, and `boot()\n})();` marker.

const ID_RE = /[\w$]/
const EXPR_KW = new Set(['return', 'case', 'throw', 'delete', 'void', 'typeof', 'in', 'instanceof', 'of', 'new', 'else', 'do', 'yield', 'await'])
const COND_KW = new Set(['if', 'while', 'for', 'with'])

export function minifyJs(code) {
  const n = code.length
  const chunks = []
  let lastChar = ''
  let i = 0
  let prevType = 'punc' // 'punc' | 'expr_kw' | 'val'
  let lastWord = ''
  const tplStack = [] // { braceDepth }
  const parenStack = [] // boolean: whether matching '(' followed if/while/for/with

  const needSpace = (a, b) => {
    if (!a || !b) return false
    if (ID_RE.test(a) && ID_RE.test(b)) return true
    if ((a === '+' && b === '+') || (a === '-' && b === '-')) return true
    if (a === '/' && (b === '/' || b === '*')) return true
    return false
  }

  const push = (s) => {
    if (!s) return
    chunks.push(s)
    lastChar = s[s.length - 1]
  }

  const emitSpaceIfNeeded = (nextCh) => {
    if (needSpace(lastChar, nextCh)) push(' ')
  }

  const scanTemplateBody = () => {
    const start = i
    let hitExpr = false
    while (i < n) {
      const ch = code[i++]
      if (ch === '\\' && i < n) {
        i++
      } else if (ch === '$' && code[i] === '{') {
        i++
        hitExpr = true
        break
      } else if (ch === '`') {
        break
      }
    }
    push(code.slice(start, i))
    if (hitExpr) {
      tplStack.push({ braceDepth: 1 })
      prevType = 'punc'
    } else {
      prevType = 'val'
    }
    lastWord = ''
  }

  while (i < n) {
    const c = code[i]
    const c2 = code[i + 1]

    // Line comment
    if (c === '/' && c2 === '/') {
      i += 2
      while (i < n && code[i] !== '\n') i++
      continue
    }

    // Block comment
    if (c === '/' && c2 === '*') {
      let hasNl = false
      i += 2
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') hasNl = true
        i++
      }
      i += 2
      if (hasNl) {
        if (lastChar && lastChar !== '\n') push('\n')
      } else {
        let j = i
        while (j < n && (code[j] === ' ' || code[j] === '\t')) j++
        if (j < n && needSpace(lastChar, code[j])) push(' ')
      }
      continue
    }

    // Whitespace
    if (c === ' ' || c === '\t' || c === '\r') {
      i++
      continue
    }
    if (c === '\n') {
      if (lastChar && lastChar !== '\n') push('\n')
      i++
      continue
    }

    // Strings ('...' or "...")
    if (c === "'" || c === '"') {
      const q = c
      const start = i
      i++
      while (i < n) {
        const ch = code[i++]
        if (ch === '\\' && i < n) i++
        else if (ch === q) break
      }
      emitSpaceIfNeeded(q)
      push(code.slice(start, i))
      prevType = 'val'
      lastWord = ''
      continue
    }

    // Template literal start
    if (c === '`') {
      emitSpaceIfNeeded('`')
      push('`')
      i++
      scanTemplateBody()
      continue
    }

    // Regex literal check
    if (c === '/' && (prevType === 'punc' || prevType === 'expr_kw')) {
      const start = i
      let inClass = false
      i++
      while (i < n) {
        const ch = code[i++]
        if (ch === '\\' && i < n) i++
        else if (ch === '[') inClass = true
        else if (ch === ']' && inClass) inClass = false
        else if (ch === '/' && !inClass) break
        else if (ch === '\n') break
      }
      while (i < n && /[dgimsuvy]/.test(code[i])) i++
      emitSpaceIfNeeded('/')
      push(code.slice(start, i))
      prevType = 'val'
      lastWord = ''
      continue
    }

    // Identifier / keyword / number
    if (ID_RE.test(c)) {
      const start = i
      i++
      while (i < n && ID_RE.test(code[i])) i++
      const w = code.slice(start, i)
      emitSpaceIfNeeded(w[0])
      push(w)
      lastWord = w
      prevType = EXPR_KW.has(w) ? 'expr_kw' : 'val'
      continue
    }

    // Template `${...}` closing brace
    if (c === '}' && tplStack.length > 0) {
      const top = tplStack[tplStack.length - 1]
      top.braceDepth--
      if (top.braceDepth === 0) {
        tplStack.pop()
        push('}')
        i++
        scanTemplateBody()
        continue
      }
    }

    if (c === '{' && tplStack.length > 0) {
      tplStack[tplStack.length - 1].braceDepth++
    }

    if (c === '(') {
      parenStack.push(COND_KW.has(lastWord))
      emitSpaceIfNeeded(c)
      push(c)
      i++
      prevType = 'punc'
      lastWord = ''
      continue
    }

    if (c === ')') {
      const isCond = parenStack.length ? parenStack.pop() : false
      emitSpaceIfNeeded(c)
      push(c)
      i++
      prevType = isCond ? 'punc' : 'val'
      lastWord = ''
      continue
    }

    // Increment / decrement operators as 2-char tokens (`i++`, `++i`, `a + ++b`)
    if ((c === '+' && c2 === '+') || (c === '-' && c2 === '-')) {
      emitSpaceIfNeeded(c)
      push(c + c2)
      i += 2
      prevType = 'val'
      lastWord = ''
      continue
    }

    emitSpaceIfNeeded(c)
    push(c)
    i++

    if (c === ']') {
      prevType = 'val'
    } else {
      prevType = 'punc'
    }
    lastWord = ''
  }

  let res = chunks.join('').replace(/\n+$/, '') + '\n'
  // Preserve VERSION_RE format expected by tools/assemble.mjs and src/js/app-update.js
  res = res.replace(/(^|\n)const APP_VERSION='([^'\n]+)'/, "$1const APP_VERSION = '$2'")
  return res
}

export function minifyCss(code) {
  const chunks = []
  let lastChar = ''
  const n = code.length
  let i = 0

  const push = (s) => {
    if (!s) return
    chunks.push(s)
    lastChar = s[s.length - 1]
  }

  while (i < n) {
    const c = code[i]
    if (c === '/' && code[i + 1] === '*') {
      i += 2
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++
      i += 2
      continue
    }
    if (c === "'" || c === '"') {
      const q = c
      const start = i
      i++
      while (i < n) {
        const ch = code[i++]
        if (ch === '\\' && i < n) i++
        else if (ch === q) break
      }
      push(code.slice(start, i))
      continue
    }
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      while (i < n && (code[i] === ' ' || code[i] === '\t' || code[i] === '\n' || code[i] === '\r')) i++
      if (lastChar && lastChar !== ' ' && lastChar !== '{' && lastChar !== '}' && lastChar !== ';' && lastChar !== ',') {
        const next = code[i]
        if (next && next !== '{' && next !== '}' && next !== ';' && next !== ',') push(' ')
      }
      continue
    }
    if (c === '}' && lastChar === ';') {
      chunks[chunks.length - 1] = chunks[chunks.length - 1].slice(0, -1)
    }
    push(c)
    i++
  }
  return chunks.join('').trim() + '\n'
}

export function minifyHtmlShell(shell) {
  // Strip all HTML comments except <!--@build:...-->, and collapse blank lines between tags
  // while preserving <script>\n, <style>\n, DOC_OPEN, and build marker newlines.
  return shell
    .replace(/<!--(?!@build:)[\s\S]*?-->\n?/g, '')
    .replace(/>\n+</g, (m, offset, str) => {
      if (str.startsWith('<!--@build:', offset + 2)) return '>\n<'
      const head = str.slice(Math.max(0, offset - 50), offset + 1)
      if (head.endsWith('-->') || head.endsWith('<script>') || head.endsWith('<style>') || head.endsWith('id="offidia-doc">')) return '>\n<'
      return '><'
    })
    .replace(/\n{2,}/g, '\n')
}
