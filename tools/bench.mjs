#!/usr/bin/env node
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const target = path.resolve(process.env.OFFIDIA_HTML || path.join(root, 'offidia.html'))
const jsonMode = process.argv.includes('--json')

function findPlaywright() {
  const tries = []
  const env = process.env.OFFIDIA_PLAYWRIGHT
  if (env) tries.push(env, path.join(env, 'playwright-core'), path.join(env, 'node_modules', 'playwright-core'))
  tries.push('playwright-core', 'playwright')
  for (const t of tries) {
    try {
      const m = require(t)
      if (m && m.chromium) return m
    } catch {}
  }
  throw new Error('playwright-core not found. Set NODE_PATH or OFFIDIA_PLAYWRIGHT.')
}

function findChromium(pw) {
  const env = process.env.OFFIDIA_CHROMIUM || process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  if (env && fs.existsSync(env)) return env
  if (fs.existsSync('/usr/bin/google-chrome')) return '/usr/bin/google-chrome'
  const exe = pw.chromium.executablePath()
  if (exe && fs.existsSync(exe)) return exe
  throw new Error('Chromium executable not found. Set OFFIDIA_CHROMIUM.')
}

const median = (arr) => {
  const s = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

const round = (n, d = 2) => Number(n.toFixed(d))

function buildHookedHtml(srcPath, destPath) {
  const BOOT = 'boot()\n})();'
  const raw = fs.readFileSync(srcPath, 'utf8')
  const j = raw.lastIndexOf(BOOT)
  if (j < 0) throw new Error('boot() marker not found in offidia.html')
  const hooked = raw.slice(0, j) + 'window.__ev = (s) => eval(s)\n' + raw.slice(j)
  fs.writeFileSync(destPath, hooked, 'utf8')
}

function buildSyntheticDoc() {
  const now = '2026-12-17T00:00:00.000Z'
  const pages = []

  // 500 regular pages nested 3 levels deep (10 roots -> 90 level-2 -> 400 level-3)
  const keywords = ['alpha', 'project', 'roadmap', 'meeting', 'notes', 'design']
  for (let i = 0; i < 500; i++) {
    const id = `p-reg-${i}`
    let parent = null
    if (i >= 10 && i < 100) parent = `p-reg-${i % 10}`
    else if (i >= 100) parent = `p-reg-${10 + (i % 90)}`
    const blocks = []
    for (let k = 0; k < 6; k++) {
      const kw = keywords[(i + k) % keywords.length]
      blocks.push({
        id: `b-${i}-${k}`,
        type: k === 0 ? 'h2' : 'p',
        html: `Section ${k + 1} for ${kw} item ${i} with searchable content and details.`,
      })
    }
    pages.push({
      id,
      title: `Page ${i} ${i % 5 === 0 ? 'Alpha ' : ''}Note`,
      icon: '📄',
      parent,
      created: now,
      updated: now,
      blocks,
    })
  }

  // 1 database page with 6 properties
  const dbId = 'p-db-bench'
  pages.push({
    id: dbId,
    title: 'Benchmark Database',
    icon: '📊',
    parent: null,
    created: now,
    updated: now,
    blocks: [],
    db: {
      props: [
        { id: 'title', name: 'Name', type: 'title' },
        { id: 'p-txt', name: 'Summary', type: 'text' },
        { id: 'p-num', name: 'Score', type: 'number', format: 'number' },
        {
          id: 'p-sel',
          name: 'Category',
          type: 'select',
          options: [
            { id: 'opt-a', name: 'Alpha', color: 'blue' },
            { id: 'opt-b', name: 'Beta', color: 'green' },
            { id: 'opt-c', name: 'Gamma', color: 'orange' },
          ],
        },
        {
          id: 'p-sta',
          name: 'Status',
          type: 'status',
          options: [
            { id: 'st-todo', name: 'To Do', color: 'default', group: 'todo' },
            { id: 'st-doing', name: 'In Progress', color: 'blue', group: 'doing' },
            { id: 'st-done', name: 'Done', color: 'green', group: 'done' },
          ],
        },
        { id: 'p-fx', name: 'DoubleScore', type: 'formula', expr: 'prop("Score") * 2', format: 'number' },
      ],
      views: [
        { id: 'v-table', name: 'Table', type: 'table', sorts: [], filters: [], hidden: [], widths: {} },
      ],
    },
  })

  // 500 database rows
  const cats = ['opt-a', 'opt-b', 'opt-c']
  const stats = ['st-todo', 'st-doing', 'st-done']
  for (let i = 0; i < 500; i++) {
    const kw = keywords[i % keywords.length]
    pages.push({
      id: `p-row-${i}`,
      title: `Task ${i} ${i % 4 === 0 ? 'Alpha' : 'Item'}`,
      icon: '',
      parent: dbId,
      created: now,
      updated: now,
      props: {
        'p-txt': `Row ${i} ${kw} description`,
        'p-num': i + 1,
        'p-sel': cats[i % cats.length],
        'p-sta': stats[i % stats.length],
      },
      blocks: [
        { id: `rb-${i}-0`, type: 'p', html: `Row body ${i} ${kw} first paragraph.` },
        { id: `rb-${i}-1`, type: 'p', html: `Row body ${i} second paragraph for benchmark.` },
      ],
    })
  }

  return {
    format: 'offidia/notes',
    version: 1,
    docId: 'bench-doc',
    title: 'Benchmark Workspace',
    home: 'p-reg-0',
    modified: now,
    pages,
    assets: {},
  }
}

async function main() {
  if (!fs.existsSync(target)) throw new Error(`Target not found: ${target}`)
  const pw = findPlaywright()
  const exe = findChromium(pw)

  const rawBuf = fs.readFileSync(target)
  const rawBytes = rawBuf.length
  const deflateBytes = zlib.deflateSync(rawBuf, { level: 9 }).length

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'offidia-bench-'))
  const tmpHtml = path.join(tmpDir, 'offidia.html')
  buildHookedHtml(target, tmpHtml)
  const fileUrl = 'file:///' + tmpHtml.replace(/\\/g, '/')

  const browser = await pw.chromium.launch({ headless: true, executablePath: exe })
  try {
    // 1. Cold boot (median of 3)
    const bootTimes = []
    for (let i = 0; i < 3; i++) {
      const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' })
      await ctx.addInitScript(() => {
        delete window.showOpenFilePicker
        try { delete Window.prototype.showOpenFilePicker } catch {}
      })
      const page = await ctx.newPage()
      const t0 = performance.now()
      await page.goto(fileUrl)
      await page.waitForFunction(() => !!window.offidia && !!document.querySelector('#app > *'))
      bootTimes.push(performance.now() - t0)
      await ctx.close()
    }

    // Main session for synthetic large workspace benchmarks
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' })
    await ctx.addInitScript(() => {
      delete window.showOpenFilePicker
      try { delete Window.prototype.showOpenFilePicker } catch {}
    })
    const page = await ctx.newPage()
    await page.goto(fileUrl)
    await page.waitForFunction(() => !!window.offidia && !!document.querySelector('#app > *'))

    const doc = buildSyntheticDoc()
    const loaded = await page.evaluate((d) => window.offidia.loadDoc(d), doc)
    if (!loaded) throw new Error('window.offidia.loadDoc failed')

    // 2. Page/Tree lookups: 1,000 pageById + 200 childPages (median of 5)
    const lookupMs = await page.evaluate(() => {
      const fn = () => {
        const t0 = performance.now()
        for (let i = 0; i < 1000; i++) window.__ev(`pageById("p-reg-${i % 500}")`)
        for (let i = 0; i < 200; i++) window.__ev(`childPages("p-reg-${i % 100}")`)
        return performance.now() - t0
      }
      // Run without eval string overhead by evaluating a single function inside scope
      return window.__ev(`(() => {
        const times = [];
        for (let run = 0; run < 5; run++) {
          const t0 = performance.now();
          for (let i = 0; i < 1000; i++) pageById(i % 2 ? 'p-reg-' + (i % 500) : 'p-row-' + (i % 500));
          for (let i = 0; i < 200; i++) childPages(i % 2 ? 'p-reg-' + (i % 100) : 'p-db-bench');
          times.push(performance.now() - t0);
        }
        return times;
      })()`)
    })

    // 3. Undo checkpoint: 30 checkpoint() calls + unique retained chars, plus 30 single-page edit checkpoints
    const undoRes = await page.evaluate(() => {
      return window.__ev(`(() => {
        const countUniqueChars = (stack) => {
          const seen = new Set();
          let chars = 0;
          for (const s of stack) {
            if (s.pageList) {
              for (const ps of s.pageList) {
                if (!seen.has(ps)) { seen.add(ps); chars += ps.length; }
              }
            } else if (s.pages) {
              chars += s.pages.length;
            }
          }
          return chars;
        };
        S.undo.length = 0;
        const t0 = performance.now();
        for (let i = 0; i < 30; i++) checkpoint();
        const elapsed = performance.now() - t0;
        const chars = countUniqueChars(S.undo);
        S.undo.length = 0;
        S.redo.length = 0;

        const t1 = performance.now();
        for (let i = 0; i < 30; i++) {
          const pg = S.doc.pages[i];
          pg.blocks[0].html += '!';
          if (typeof SNAP_CACHE !== 'undefined') touched(pg, true); else touched(pg);
          checkpoint();
        }
        const editElapsed = performance.now() - t1;
        const editChars = countUniqueChars(S.undo);
        S.undo.length = 0;
        S.redo.length = 0;
        return { elapsed, chars, editElapsed, editChars };
      })()`)
    })

    // 4. Serialization docText(S.doc): median of 10
    const docTextTimes = await page.evaluate(() => {
      return window.__ev(`(() => {
        const times = [];
        for (let i = 0; i < 10; i++) {
          const t0 = performance.now();
          docText(S.doc);
          times.push(performance.now() - t0);
        }
        return times;
      })()`)
    })

    // 5. Search Ctrl+P: openSearch + 5 sequential input events ('a', 'al', 'alp', 'alph', 'alpha'), median of 3
    const searchTimes = await page.evaluate(() => {
      return window.__ev(`(() => {
        const times = [];
        const queries = ['a', 'al', 'alp', 'alph', 'alpha'];
        for (let run = 0; run < 3; run++) {
          const t0 = performance.now();
          openSearch('');
          const inp = document.querySelector('.modal.search input');
          for (const q of queries) {
            inp.value = q;
            inp.dispatchEvent(new Event('input', { bubbles: true }));
          }
          const back = document.querySelector('.modal-back');
          if (back) back.remove();
          closePop();
          times.push(performance.now() - t0);
        }
        return times;
      })()`)
    })

    // 6. DB 500-row table render: navigate to dbId, then median of 5 refreshDb(dbId)
    const dbTimes = await page.evaluate(() => {
      return window.__ev(`(() => {
        go('p-db-bench');
        const times = [];
        for (let i = 0; i < 5; i++) {
          const t0 = performance.now();
          refreshDb('p-db-bench');
          times.push(performance.now() - t0);
        }
        return times;
      })()`)
    })

    const result = {
      target: path.relative(root, target) || 'offidia.html',
      bundleRawBytes: rawBytes,
      bundleDeflate9Bytes: deflateBytes,
      coldBootMs: round(median(bootTimes)),
      lookups1200Ms: round(median(lookupMs)),
      undo30CheckpointsMs: round(undoRes.elapsed),
      undo30UniqueChars: undoRes.chars,
      undo30EditCheckpointsMs: round(undoRes.editElapsed),
      undo30EditUniqueChars: undoRes.editChars,
      docTextMs: round(median(docTextTimes)),
      search5InputsMs: round(median(searchTimes)),
      db500RenderMs: round(median(dbTimes)),
    }

    if (jsonMode) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      console.log('Offidia Benchmark Results (1,001 pages: 500 regular + 1 DB + 500 rows)')
      console.log('---------------------------------------------------------------------')
      console.log(`Bundle raw size       : ${result.bundleRawBytes.toLocaleString()} bytes (${(result.bundleRawBytes / 1e6).toFixed(2)} MB)`)
      console.log(`Bundle deflate-9 size : ${result.bundleDeflate9Bytes.toLocaleString()} bytes (${(result.bundleDeflate9Bytes / 1e6).toFixed(2)} MB)`)
      console.log(`Cold boot (med/3)     : ${result.coldBootMs} ms`)
      console.log(`Lookups 1000+200 (m/5): ${result.lookups1200Ms} ms`)
      console.log(`Undo 30 checkpoints   : ${result.undo30CheckpointsMs} ms (${result.undo30UniqueChars.toLocaleString()} unique chars)`)
      console.log(`Undo 30 edit ckpts    : ${result.undo30EditCheckpointsMs} ms (${result.undo30EditUniqueChars.toLocaleString()} unique chars)`)
      console.log(`docText() (med/10)    : ${result.docTextMs} ms`)
      console.log(`Search 5 keys (med/3) : ${result.search5InputsMs} ms`)
      console.log(`DB 500-row render(m/5): ${result.db500RenderMs} ms`)
    }
  } finally {
    await browser.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
