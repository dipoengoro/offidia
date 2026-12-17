// ---- 표 ----------------------------------------------------------------------
const DB_VIRT_MIN = 150, DB_VIRT_ROW_H = 36, DB_VIRT_OVER = 15
const colW = (view, p) => view.widths[p.id] || (p.type === 'title' ? 260 : 170)
let resizedAt = 0
function tableView(dbp, view, rows, edit) {
  const props = visibleProps(dbp, view)
  const colWidths = props.map((p) => colW(view, p))
  const wrapSet = new Set(view.wrapCols || [])
  const editableArr = props.map((p) => edit && editableProp(p))
  const ordered = orderedProps(dbp, view)
  const lastFrozen = ordered.findIndex((p) => p.id === view.freezeCol)
  let frozenOffsets = null
  if (lastFrozen >= 0) {
    const frozen = new Set(ordered.slice(0, lastFrozen + 1).map((p) => p.id))
    const frozenCount = props.filter((p) => frozen.has(p.id)).length
    let left = 0
    frozenOffsets = props.slice(0, frozenCount).map((_, idx) => { const o = left; left += colWidths[idx]; return o })
  }
  const wrap = h('div', { class: 'db-body db-table', dataset: { delegated: '1' } })
  if (wrapSet.size && props.some((p) => wrapSet.has(p.id))) wrap.classList.add('has-wrap')
  wrap.addEventListener('click', (e) => {
    const ck = e.target.closest('.db-tr[data-row] > .db-ck input')
    if (ck) {
      e.stopPropagation()
      const tr = ck.closest('.db-tr[data-row]')
      if (tr) { toggleRowSel(tr, tr.dataset.row, e.shiftKey); animateRowCheck(ck) }
      return
    }
    const ob = e.target.closest('.db-open')
    if (ob) {
      e.stopPropagation()
      const tr = ob.closest('.db-tr[data-row]')
      if (tr) openRow(tr.dataset.row, ob)
      return
    }
    const cell = e.target.closest('.db-td[data-row][data-prop]')
    if (!cell || e.target.closest('a,button') || cell.querySelector('.db-cell-input')) return
    const curDb = dbPageOf(dbp.id), p = curDb && propById(curDb, cell.dataset.prop)
    if (!p) return
    const rowId = cell.dataset.row
    if (S.mode !== 'edit') { if (p.type === 'title') openRow(rowId, cell); return }
    if (rowId === S.pageId && pageLocked()) return
    e.stopPropagation()
    if (cselBulkClick(cell)) return
    editCell(dbp.id, rowId, p.id, cell)
  })
  if (edit) {
    wrap.addEventListener('pointerdown', (e) => {
      const rh = e.target.closest('.db-rh')
      if (!rh) return
      const tr = rh.closest('.db-tr[data-row]')
      if (tr) onRowHandle(e, dbp.id, view.id, tr.dataset.row, tr)
    })
  }
  const head = h('div', { class: 'db-tr db-thead' }, h('div', { class: 'db-gut' }))
  for (let pi = 0; pi < props.length; pi++) {
    const p = props[pi]
    const fz = frozenOffsets && pi < frozenOffsets.length
    const th = h('div', {
      class: 'db-th' + (fz ? ' frozen' : ''),
      style: `width:${colWidths[pi]}px` + (fz ? `;--freeze-left:${frozenOffsets[pi]}px` : ''),
      dataset: { prop: p.id },
      title: edit ? tt('눌러서 속성 편집') : p.name,
      onclick: (e) => { if (edit && Date.now() - resizedAt > 300 && !e.target.classList.contains('rz')) openPropMenu(dbp.id, p.id, e.currentTarget, view.id) },
    }, h('span', { class: 'pi' }, typeIcon(p.type)), h('span', { class: 'pn' }, p.name))
    if (edit) th.append(h('div', { class: 'rz', title: tt('끌어서 너비 조절\n더블클릭해서 내용에 맞추기'), onpointerdown: (e) => startResize(e, dbp.id, view.id, p.id, th), ondblclick: (e) => fitCol(e, dbp.id, view.id, p.id, th) }))
    if (edit) bindColDrag(th, dbp.id, view.id, p.id)
    head.append(th)
  }
  if (edit) head.append(h('div', { class: 'db-th add', title: tt('속성 추가'), onclick: (e) => addProp(dbp.id, e.currentTarget, view.id) }, svgIcon('plus')))
  wrap.append(head)
  const mkRow = (r) => {
    const tr = h('div', { class: 'db-tr', dataset: { row: r.id } })
    if (edit) tr.append(h('div', { class: 'db-gut db-ck' }, h('input', { type: 'checkbox', title: tt('선택 (Shift+클릭: 범위)'), 'aria-label': tt('행 선택') })))
    tr.append(edit ? h('div', { class: 'db-gut db-rh', title: tt('끌어서 옮기기\n클릭해서 메뉴 열기') }, '⋮⋮') : h('div', { class: 'db-gut' }))
    for (let pi = 0; pi < props.length; pi++) {
      const p = props[pi]
      const fz = frozenOffsets && pi < frozenOffsets.length
      const td = h('div', {
        class: 'db-td' + (p.type === 'title' ? ' title' : '') + (editableArr[pi] ? ' ed' : '') + (wrapSet.has(p.id) ? ' wrapped' : '') + ' t-' + p.type + (fz ? ' frozen' : ''),
        style: `width:${colWidths[pi]}px` + (fz ? `;--freeze-left:${frozenOffsets[pi]}px` : ''),
        dataset: { row: r.id, prop: p.id },
      }, renderValue(r, p))
      if (p.type === 'title') td.append(h('button', { class: 'db-open', title: tt('페이지로 열기') }, tt('열기')))
      tr.append(td)
    }
    return tr
  }
  const canVirtual = rows.length > DB_VIRT_MIN && !propById(dbp, view.group) && !subCfg(dbp) && !wrapSet.size
  let grouped = false
  if (canVirtual) {
    const vbody = h('div', { class: 'db-vbody' })
    const topPad = h('div', { class: 'db-vpad' })
    const botPad = h('div', { class: 'db-vpad' })
    let curStart = -1, curEnd = -1, materialized = false, raf = 0
    const renderSlice = (start, end) => {
      start = Math.max(0, Math.min(rows.length, start))
      end = Math.max(start, Math.min(rows.length, end))
      if (start === curStart && end === curEnd) return
      curStart = start; curEnd = end
      topPad.style.height = (start * DB_VIRT_ROW_H) + 'px'
      botPad.style.height = ((rows.length - end) * DB_VIRT_ROW_H) + 'px'
      const frag = document.createDocumentFragment()
      for (let i = start; i < end; i++) frag.append(mkRow(rows[i]))
      vbody.replaceChildren(topPad, frag, botPad)
      if (wrap.isConnected) { paintRowSel(wrap, dbp.id); queueCellPaint() }
    }
    const updateWindow = () => {
      raf = 0
      if (materialized) return
      if (!wrap.isConnected) { detach(); return }
      const sc = ui.scroller
      if (!sc) return
      const vr = vbody.getBoundingClientRect()
      const sr = sc.getBoundingClientRect()
      const visTop = Math.max(0, sr.top - vr.top)
      const visBot = Math.max(visTop, sr.bottom - vr.top)
      const start = Math.max(0, Math.floor(visTop / DB_VIRT_ROW_H) - DB_VIRT_OVER)
      const end = Math.min(rows.length, Math.ceil(visBot / DB_VIRT_ROW_H) + DB_VIRT_OVER)
      renderSlice(start, end)
    }
    const onScroll = () => {
      if (materialized || !wrap.isConnected) { detach(); return }
      if (!raf) raf = requestAnimationFrame(updateWindow)
    }
    const onPrint = () => { if (wrap._vMaterialize) wrap._vMaterialize() }
    const detach = () => {
      if (raf) { cancelAnimationFrame(raf); raf = 0 }
      if (ui.scroller) ui.scroller.removeEventListener('scroll', onScroll)
      window.removeEventListener('beforeprint', onPrint)
    }
    renderSlice(0, Math.min(rows.length, 60))
    if (ui.scroller) ui.scroller.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('beforeprint', onPrint)
    wrap._vAllIds = rows.map((r) => r.id)
    wrap._vMaterialize = () => {
      if (materialized) return
      materialized = true
      detach()
      const frag = document.createDocumentFragment()
      for (const r of rows) frag.append(mkRow(r))
      vbody.replaceChildren(frag)
      paintRowSel(wrap, dbp.id)
      queueCellPaint()
    }
    wrap.append(vbody)
  } else {
    grouped = groupedBody(dbp, view, rows, edit, wrap, mkRow, { foot: (rs) => hasCalc(view) && calcRow(dbp, view, props, rs, edit, 'grp') })
  }
  if (!rows.length) wrap.append(h('div', { class: 'db-empty' }, dbRows(dbp).length ? tt('조건에 맞는 행이 없습니다') : tt('행이 없습니다')))
  if (edit && !groupHasAdd(wrap, grouped)) wrap.append(h('div', { class: 'db-add-row', onclick: () => addRow(dbp.id, view.id, { edit: true }) }, ico(tt('+ 새로 만들기')))) // 그룹화했으면 그룹마다 있다
  wrap.append(calcRow(dbp, view, props, rows, edit))
  if (frozenOffsets) {
    for (const tr of wrap.querySelectorAll('.db-tr.db-calc')) {
      const cells = Array.from(tr.children).filter((el) => el.matches('.db-tf'))
      for (const [index, offset] of frozenOffsets.entries()) {
        const cell = cells[index]
        if (!cell) break
        cell.classList.add('frozen')
        cell.style.setProperty('--freeze-left', offset + 'px')
      }
    }
  }
  if (!hasCalc(view)) wrap.append(h('div', { class: 'db-count' }, tt('개수 {n}', { n: rows.length })))
  const title = props.find((p) => p.type === 'title')
  const titleHead = title && Array.from(head.children).find((th) => th.dataset.prop === title.id)
  if (titleHead) {
    let clip = 0
    const alignOpen = () => {
      const cell = titleHead.getBoundingClientRect()
      const right = wrap.getBoundingClientRect().left + wrap.clientWidth
      const next = right - cell.left >= 60 ? Math.max(0, Math.ceil(cell.right - right)) : 0
      if (next === clip) return
      clip = next
      wrap.style.setProperty('--db-title-clip', `${clip}px`)
    }
    wrap.addEventListener('scroll', alignOpen, { passive: true })
    onSized(wrap, alignOpen)
    onSized(head, alignOpen)
  }
  return wrap
}
function startResize(e, dbId, viewId, propId, th) {
  if (e.button !== 0) return
  if (viewLocked(dbId, viewId)) return
  e.preventDefault(); e.stopPropagation()
  const x0 = e.clientX, w0 = th.offsetWidth, root = th.closest('.db-table')
  const cells = root.querySelectorAll(`:is(.db-th, .db-td, .db-tf)[data-prop="${CSS.escape(propId)}"]`)
  const orig = Array.from(cells, (c) => c.style.width)
  let w = w0
  const move = (ev) => { w = Math.max(60, Math.min(800, w0 + ev.clientX - x0)); for (const c of cells) c.style.width = w + 'px' }
  const up = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up)
    document.body.classList.remove('db-resizing')
    resizedAt = Date.now()
    // 1px 떨림은 끌기가 아니다: 다시 그리지 않아야 이어지는 더블클릭(fitCol)이 같은 손잡이에 닿는다
    if (Math.abs(w - w0) >= 2) dbCommit(() => { const v = viewOf(dbId, viewId); if (v) v.widths[propId] = Math.round(w) })
    else cells.forEach((c, i) => { c.style.width = orig[i] })
  }
  document.body.classList.add('db-resizing')
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
}
/** 열 경계 더블클릭: 그 열을 머리글 · 값 · 계산 중 가장 긴 내용에 맞춘다(엑셀처럼, 끌기와 같은 60~800px).
 *  잠시 칸들을 max-content로 풀어 잰 뒤 되돌린다. 화면 밖이라 그리기를 건너뛴 행(content-visibility)도 잰다. */
function fitCol(e, dbId, viewId, propId, th) {
  e.preventDefault(); e.stopPropagation()
  if (viewLocked(dbId, viewId)) return
  const root = th.closest('.db-table')
  if (root._vMaterialize) root._vMaterialize()
  const cells = Array.from(root.querySelectorAll(`:is(.db-th, .db-td, .db-tf)[data-prop="${CSS.escape(propId)}"]`))
    .filter((c) => !c.matches('.db-tf') || c.querySelector('b')) // 계산을 고르지 않은 칸의 '계산' 안내는 빼고
  const orig = cells.map((c) => c.style.width)
  root.classList.add('db-fitting')
  for (const c of cells) c.style.width = 'max-content'
  const need = cells.reduce((m, c) => Math.max(m, c.getBoundingClientRect().width), 0)
  cells.forEach((c, i) => { c.style.width = orig[i] })
  root.classList.remove('db-fitting')
  const w = Math.max(60, Math.min(800, Math.ceil(need)))
  const v = viewOf(dbId, viewId), from = th.offsetWidth
  if (!v || v.widths[propId] === w) return
  moStill(() => dbCommit(() => { const x = viewOf(dbId, viewId); if (x) x.widths[propId] = w }))
  // 다시 그린 표(같은 보기를 보여 주는 곳 모두)에서 그 열이 이전 너비에서 늘거나 준다. 줄바꿈 열이라 행 높이가 바뀌면 아래도 따라온다
  const sel = `:is(.db-th, .db-td, .db-tf)[data-prop="${CSS.escape(propId)}"]`
  for (const db of document.querySelectorAll(`.db[data-db="${CSS.escape(dbId)}"][data-view="${CSS.escape(viewId)}"]`)) moColWidth(db.querySelectorAll(sel), from, w, { onlyVisible: true })
}

