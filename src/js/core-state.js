// ===================================================================
// B. 상태: 실행 취소, 타이핑 런, 블록/페이지 트리 도우미, 캐럿
// ===================================================================
const S = {
  doc: null, pageId: null, mode: 'view',
  rev: 0, savedRev: 0, // rev는 변경마다 증가, savedRev는 디스크(또는 다운로드)에 반영된 rev
  undo: [], redo: [], run: null, runTimer: 0,
  expanded: new Set(),
  carried: null, // 묻지 않고 이어 와서 이 HTML 파일에 없던 문서: { from, cloud } — 위쪽 [버리기]로 이 파일의 문서로 돌아간다(discardCarried)
  detached: false, // 문서 메뉴 "새 문서"로 시작한, 이 HTML 파일과 따로인 새 문서: 저장은 새 파일이나 클라우드에 한다(startNewDocument)
}
const dirty = () => S.rev !== S.savedRev
let pCommitDepth = 0
const PAGE_IDX = { rev: -1, doc: null, pages: null, len: -1, byId: null, byParent: null }
function pageIndex() {
  if (!S.doc || !Array.isArray(S.doc.pages)) return null
  const pages = S.doc.pages
  if (PAGE_IDX.rev !== S.rev || PAGE_IDX.doc !== S.doc || PAGE_IDX.pages !== pages || PAGE_IDX.len !== pages.length) {
    const byId = new Map(), byParent = new Map()
    for (const p of pages) {
      if (!byId.has(p.id)) byId.set(p.id, p)
      let list = byParent.get(p.parent)
      if (!list) byParent.set(p.parent, (list = []))
      list.push(p)
    }
    PAGE_IDX.rev = S.rev; PAGE_IDX.doc = S.doc; PAGE_IDX.pages = pages; PAGE_IDX.len = pages.length
    PAGE_IDX.byId = byId; PAGE_IDX.byParent = byParent
  }
  return PAGE_IDX
}
const pageById = (id) => {
  if (pCommitDepth > 0) return S.doc.pages.find((p) => p.id === id)
  const idx = pageIndex()
  if (!idx) return undefined
  const p = idx.byId.get(id)
  return p === undefined ? undefined : p.id === id ? p : S.doc.pages.find((q) => q.id === id)
}
const curPage = () => pageById(S.pageId) || trashedPage(S.pageId) // 휴지통의 페이지는 읽기 전용으로만 열린다
const blockIndex = (id, page = curPage()) => page.blocks.findIndex((b) => b.id === id)
const blockById = (id, page = curPage()) => page.blocks.find((b) => b.id === id)
const indentOf = (b) => (b && b.indent) || 0
function setIndent(b, n) { n = Math.max(0, Math.min(8, n)); if (n) b.indent = n; else delete b.indent }
/** blocks[i]와 그 자손(더 깊이 들여쓴 뒤따르는 블록)의 끝(배타). */
function subtreeEnd(blocks, i) {
  const ind = indentOf(blocks[i])
  let j = i + 1
  while (j < blocks.length && indentOf(blocks[j]) > ind) j++
  return j
}
const childPages = (id) => {
  if (pCommitDepth > 0) return S.doc.pages.filter((p) => p.parent === id)
  const idx = pageIndex()
  if (!idx) return []
  const list = idx.byParent.get(id)
  return list ? list.slice() : []
}
function pageDescendants(id) {
  const out = []
  const walk = (pid) => { for (const c of childPages(pid)) { out.push(c); walk(c.id) } }
  walk(id)
  return out
}
function ancestors(page) {
  const out = [], seen = new Set()
  for (let q = pageById(page.parent); q && !seen.has(q.id); q = pageById(q.parent)) { out.unshift(q); seen.add(q.id) }
  return out
}

// ---- 변경 알림과 실행 취소 ----------------------------------------------------
const changeHooks = []
const SNAP_CACHE = { rev: -1, doc: null, pages: null, len: -1, map: new Map(), list: null, dirtyAll: true, dirtyIds: new Set() }
/** p: 수정 시각을 움직일 페이지(기본은 지금 페이지. 할 일 모음처럼 다른 페이지를 고치는 곳은 그 페이지를 준다) */
function touched(p = curPage(), singlePage = false) {
  S.rev++
  const t = nowIso()
  S.doc.modified = t
  if (p && !pageLocked(p)) p.updated = t // 잠긴 페이지는 내용이 바뀌지 않는다(가져오기·하위 페이지 추가처럼 다른 곳을 바꾸는 일로 수정 시각이 움직이지 않게)
  if (singlePage && p && !SNAP_CACHE.dirtyAll && (!Array.isArray(p.blocks) || !p.blocks.some((b) => b.type === 'synced'))) {
    SNAP_CACHE.dirtyIds.add(p.id)
  } else {
    SNAP_CACHE.dirtyAll = true
  }
  for (const fn of changeHooks) fn()
}
function snapshotPages() {
  const pages = S.doc.pages
  if (SNAP_CACHE.list && !SNAP_CACHE.dirtyAll && SNAP_CACHE.dirtyIds.size === 0 && SNAP_CACHE.rev === S.rev && SNAP_CACHE.doc === S.doc && SNAP_CACHE.pages === pages && SNAP_CACHE.len === pages.length) {
    return SNAP_CACHE.list
  }
  if (SNAP_CACHE.list && !SNAP_CACHE.dirtyAll && SNAP_CACHE.doc === S.doc && SNAP_CACHE.pages === pages && SNAP_CACHE.len === pages.length) {
    const list = SNAP_CACHE.list.slice()
    const map = new Map(SNAP_CACHE.map)
    for (let i = 0; i < pages.length; i++) {
      if (!SNAP_CACHE.dirtyIds.has(pages[i].id)) continue
      const s = JSON.stringify(pages[i])
      const prev = map.get(pages[i].id)
      const shared = prev === s ? prev : s
      list[i] = shared
      map.set(pages[i].id, shared)
    }
    SNAP_CACHE.rev = S.rev; SNAP_CACHE.doc = S.doc; SNAP_CACHE.pages = pages; SNAP_CACHE.len = pages.length
    SNAP_CACHE.map = map; SNAP_CACHE.list = list; SNAP_CACHE.dirtyAll = false
    SNAP_CACHE.dirtyIds.clear()
    return list
  }
  const prevMap = SNAP_CACHE.map
  const map = new Map()
  const list = new Array(pages.length)
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i], s = JSON.stringify(p), prev = prevMap.get(p.id), shared = prev === s ? prev : s
    list[i] = shared
    map.set(p.id, shared)
  }
  SNAP_CACHE.rev = S.rev; SNAP_CACHE.doc = S.doc; SNAP_CACHE.pages = pages; SNAP_CACHE.len = pages.length
  SNAP_CACHE.map = map; SNAP_CACHE.list = list; SNAP_CACHE.dirtyAll = false
  SNAP_CACHE.dirtyIds.clear()
  return list
}
function snapshot() {
  return { pageList: snapshotPages(), title: S.doc.title, icon: S.doc.icon, home: S.doc.home, pageId: S.pageId, caret: captureCaret(), sel: BS.ids.slice(), x: extraSnap() }
}
function checkpoint() {
  S.undo.push(snapshot())
  if (S.undo.length > 200) S.undo.shift()
  S.redo.length = 0
}
function endRun() { S.run = null; clearTimeout(S.runTimer) }
/**
 * 타이핑 런: 한 편집 영역에서 구조 변경 없이 이어지는 입력. 첫 입력에서 한 번만 체크포인트를 찍고
 * 그 뒤로는 제자리에서 바꾼다. 쉬거나(1초), 다른 곳으로 가거나, 구조 변경이 오면 닫힌다.
 * 런 하나 = 실행 취소 한 번.
 */
let preInput = null // beforeinput 때의 캐럿 { key, offset }: 런의 실행 취소 지점은 첫 글자가 들어가기 전의 캐럿을 가진다
/** 런을 연다. 모델을 바꾸기 **전에** 불러야 첫 입력이 실행 취소 지점에 섞이지 않는다(이미 열린 런이면 아무 일도 없다). */
function beginRun(key) {
  const pre = preInput
  preInput = null
  if (S.run === key) return
  endRun()
  checkpoint()
  if (pre && pre.key === key) S.undo[S.undo.length - 1].caret = pre
  S.run = key
}
function noteInput(key) {
  beginRun(key)
  clearTimeout(S.runTimer)
  S.runTimer = setTimeout(endRun, 1000)
  touched(curPage(), true)
}
/** 구조 변경 하나 = 실행 취소 한 번. focus: [편집키, 오프셋|'end'], page: 바뀐 페이지(수정 시각, 기본은 지금 페이지) */
function commit(fn, { render = true, focus = null, page } = {}) {
  endRun()
  checkpoint()
  pCommitDepth++
  PAGE_IDX.rev = -1
  try {
    const depW = depWatch() // 종속성: 날짜가 바뀐 행의 후행을 같은 실행 취소 단계에서 옮긴다
    fn()
    depSettle(depW)
    for (const pg of S.doc.pages) if (Array.isArray(pg.blocks)) tidyColumns(pg.blocks) // 블록을 다른 페이지로 옮기는 변경도 있다
  } finally {
    pCommitDepth--
    PAGE_IDX.rev = -1
  }
  touched(page)
  if (render) renderAll()
  if (focus) focusEditable(focus[0], focus[1])
}
function restore(snap) {
  peekBeforeRestore(snap)
  BS.ids = []
  S.doc.pages = snap.pageList ? snap.pageList.map((s) => JSON.parse(s)) : JSON.parse(snap.pages)
  PAGE_IDX.rev = -1
  extraRestore(snap.x)
  S.doc.title = snap.title
  S.doc.icon = str(snap.icon)
  S.doc.home = snap.home
  const target = pageById(snap.pageId) ? snap.pageId : pageById(S.pageId) ? S.pageId : S.doc.home
  if (target !== S.pageId) { S.pageId = target; setHash(target, true) }
  touched()
  SNAP_CACHE.dirtyAll = true
  renderAll()
  if (snap.caret) focusEditable(snap.caret.key, snap.caret.offset)
  else if (snap.sel && snap.sel.length && S.mode === 'edit') selectBlocks(snap.sel) // 블록을 골라 놓고 한 조작: 고른 것을 되살린다
}
function undo() { endRun(); const s = S.undo.pop(); if (!s) return; S.redo.push(snapshot()); restore(s) }
function redo() { endRun(); const s = S.redo.pop(); if (!s) return; S.undo.push(snapshot()); restore(s) }

