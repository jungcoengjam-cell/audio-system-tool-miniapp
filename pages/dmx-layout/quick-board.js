'use strict'

function createQuickBoardMethods({ makeGroups, rodName, wx }) {
  return {
    getQuickModel() {
      const layout = this._layout
      const rods = this.getGeometry().rods
      const names = new Map(rods.map(r => [String(r.id), rodName(layout, r.id)]))
      const rows = rods.map(r => ({
        id: String(r.id), name: names.get(String(r.id)), vertical: r.x1 === r.x2,
        front: r.type === 'front', fixtures: [], distance: r.distance,
        start: r.startT ?? 0, span: r.type === 'legacy-side' ? r.endT - r.startT : 1,
      }))
      const ground = { id: 'ground', name: '舞台地面', vertical: false, fixtures: [] }
      const front = rows.findIndex(row => row.front)
      rows.splice(front < 0 ? rows.length : front, 0, ground)
      const targets = new Map(rows.map(row => [row.id, row]))
      const groups = makeGroups(this._groups, this._fixtures, this._scheme, layout, new Set(rods.map(r => r.id)), names)
        .map(g => ({
          id: g.id, title: g.fixtureDisplayTitle, name: g.name, model: g.fixtureModel, ch: g.channelCount, color: g.color,
          fixtures: g.fixtures.map(f => {
            const targetId = f.groundPlaced ? 'ground' : String(f.rodId)
            const p = layout.positionsById[f.id]
            const item = {
              id: f.id, address: f.addressText, checked: f.checked, placed: f.placed, targetId,
              color: g.color, fixtureType: f.fixtureType, location: f.rodName,
              groupId: g.id, model: g.fixtureModel || g.name, ch: g.channelCount,
            }
            if (f.placed) {
              const row = targets.get(targetId)
              item.t = f.groundPlaced ? p.x : p.t
              if (f.groundPlaced) item.y = p.y
              const length = row.vertical ? layout.stageDepthText : layout.stageWidthText
              const distance = (length * item.t).toFixed(1)
              item.location = f.groundPlaced
                ? '地面 · 左 ' + distance + ' m · 深 ' + (layout.stageDepthText * p.y).toFixed(1) + ' m'
                : row.name + ' · 距' + (row.vertical ? '上' : '左') + ' ' + distance + ' m'
              row.fixtures.push(item)
            }
            return item
          }),
        }))
      rows.forEach(row => row.fixtures.sort((a, b) => a.t - b.t))
      return { groups, rows }
    },

    refreshQuickBoard(extra = {}) {
      const { groups, rows } = this.getQuickModel()
      const group = groups.find(g => g.id === this.data.quickGroupId)
        || groups.find(g => g.fixtures.some(f => !f.placed)) || groups[0]
      if (!group) {
        this.clearQuickHistory()
        this.setData({ ...extra, hasPlan: false, errorText: '请先完成灯具编址。', quickSelected: null,
          placementMode: '', quickCanUndo: false, quickCanRestore: false, quickHasPlaced: false, quickUndoHint: '', quickPending: [], quickGroupId: '' })
        return
      }
      const pending = group.fixtures.filter(f => !f.placed)
      if (!pending.length && this.data.placementMode && this._quickSession) this._quickSession.active = false
      const choice = pending.findIndex(f => f.id === this._quickChoice)
      if (choice > 0) pending.push(...pending.splice(0, choice))
      const placed = rows.reduce((n, row) => n + row.fixtures.length, 0)
      const activeId = this.data.quickSelected?.id || this._quickMark
      const active = activeId && rows.flatMap(row => row.fixtures).find(f => f.id === activeId)
      this.setData({
        ...extra, layout: this._layout, placementMode: pending.length ? this.data.placementMode : '',
        quickMark: !this.data.quickSelected && active || null,
        quickSelected: this.data.quickSelected && active || null,
        quickGroupId: group.id, quickGroupIndex: groups.indexOf(group),
        quickGroups: groups.map(g => g.title + ' · ' + g.ch + ' CH'),
        quickColor: group.color, quickPending: pending.map(({ id, address }) => ({ id, address })),
        quickCanUndo: Boolean(this._quickUndo?.length),
        quickCanRestore: Boolean(this._quickUndo?.[this._quickUndo.length - 1]?.restore),
        quickHasPlaced: placed > 0,
        placedFixtureCount: placed, unplacedFixtureCount: this._fixtures.length - placed,
        quickChecked: groups.reduce((n, g) => n + g.fixtures.filter(f => f.checked).length, 0),
      })
    },

    onQuickGroup(event) {
      this._quickChoice = ''
      this._quickMark = ''
      this.setData({ quickGroupId: this.getQuickModel().groups[event.detail.value].id })
      this.refreshQuickBoard()
      this.drawLayout()
    },

    onQuickAddress(event) {
      this._quickMark = ''
      this._quickChoice = this.data.quickPending[event.detail.value].id
      this.refreshQuickBoard()
      this.drawLayout()
    },

    startPlacement() {
      if (!this.data.quickPending.length) {
        const { groups } = this.getQuickModel()
        const next = groups.slice(this.data.quickGroupIndex + 1).concat(groups.slice(0, this.data.quickGroupIndex))
          .find(g => g.fixtures.some(f => !f.placed))
        if (!next) return wx.showToast({ title: '灯具已全部布完', icon: 'none' })
        this._quickChoice = ''
        this.setData({ quickGroupId: next.id })
      }
      if (!this._quickSession?.active) this._quickSession = { active: true, ids: new Set() }
      this._quickMark = ''
      this.setData({ placementMode: 'rod', quickSelected: null, selectedFixtureId: '', highlightFixtureId: '', quickUndoHint: '' })
      this.refreshQuickBoard()
      this.drawLayout()
    },

    onPlacementModeTap(event) {
      const mode = event.currentTarget.dataset.mode
      if (mode === 'ground' && this._fineRodId) this.showFullLayout()
      this.setData({ placementMode: mode })
      this.drawLayout()
    },

    finishPlacement() {
      this.selectQuick('')
    },

    selectQuick(id) {
      if (this._quickSession) this._quickSession.active = false
      this._quickMark = ''
      this.setData({ placementMode: '', quickSelected: id ? { id } : null, selectedFixtureId: '', highlightFixtureId: '' })
      this.refreshQuickBoard()
      this.drawLayout()
    },

    onQuickPanelTap() {
      const selected = this.data.quickSelected
      this.openQuickPanel(selected.targetId, selected.id)
    },

    openCanvasLocate() {
      this.openLocatePanel()
    },

    placeQuickAt(targetId, t, y = .5) {
      if (this.data.placementMode !== (targetId === 'ground' ? 'ground' : 'rod')) {
        this.finishPlacement()
        return false
      }
      const fixture = this.data.quickPending[0]
      this._quickChoice = this.data.quickPending[1]?.id || ''
      const position = targetId === 'ground' ? { kind: 'ground', x: t, y } : { rodId: targetId, t }
      const saved = this.commitQuick({ [fixture.id]: position })
      if (saved) {
        this._quickSession?.ids.add(fixture.id)
        this._quickRodId = targetId === 'ground' ? '' : targetId
      }
      return saved
    },

    applyQuickBatch(targetId, ids, reverse = false, panelPlacement = null) {
      const { groups, rows } = this.getQuickModel()
      const row = rows.find(r => r.id === targetId)
      const group = groups.find(g => g.fixtures.some(f => f.id === ids[0]))
      if (!group || !row || targetId === 'ground' || new Set(ids).size !== ids.length) return false
      const waiting = new Set(group.fixtures.filter(f => !f.placed).map(f => f.id))
      if (!ids.every(id => waiting.has(id))) return false
      if (this._fineRodId && this._fineRodId !== targetId) this.showFullLayout()
      const edits = this.getAutomaticRodEdits(targetId, ids, reverse)
      if (!ids.every(id => edits[id])) return false
      const session = panelPlacement && this._quickSession?.active && this._quickSession.panelPlacement === panelPlacement
        ? this._quickSession : { active: Boolean(panelPlacement), ids: new Set(), panelPlacement }
      this.setData({ quickGroupId: group.id })
      this._quickChoice = ''
      const saved = this.commitQuick(edits)
      if (saved) {
        this._quickSession = session
        ids.forEach(id => session.ids.add(id))
        const change = this._quickUndo[this._quickUndo.length - 1]
        change.panelPlacement = panelPlacement
        change.placedIds = ids.slice()
        this._quickMark = ids[0]
        this._quickRodId = targetId
      }
      return saved
    },

    removeQuick() {
      const selected = this.data.quickSelected
      if (!selected) return false
      this.setData({ quickGroupId: selected.groupId })
      this._quickChoice = selected.id
      return this.commitQuick({ [selected.id]: null })
    },

    clearQuickHistory() {
      this._quickUndo = []
      this._quickSession = null
      this._quickSavedLayout = null
      this._quickRodId = ''
      this._quickChoice = ''
      this._quickMark = ''
      this.setQuickUndoVisibility(false, true)
    },

    setQuickUndoVisibility(visible, clearHint = false) {
      if (this._quickUndoTimer) clearTimeout(this._quickUndoTimer)
      this._quickUndoTimer = null
      if (!this._alive || !this._visible) {
        if (this._alive && this.data) this.setData({ quickUndoVisible: false, quickUndoHint: '' })
        return
      }
      this.setData({ quickUndoVisible: Boolean(visible), ...(clearHint ? { quickUndoHint: '' } : {}) })
      if (!visible && (clearHint || !this.data.quickUndoHint)) return
      const visibilityToken = this._visibilityToken
      const timer = setTimeout(() => {
        if (this._quickUndoTimer !== timer) return
        this._quickUndoTimer = null
        if (!this._alive || !this._visible || this._visibilityToken !== visibilityToken) return
        this.setData({ quickUndoVisible: false, quickUndoHint: '' })
      }, 7000)
      this._quickUndoTimer = timer
    },

    showQuickUndoMenu() {
      const { groups, rows } = this.getQuickModel()
      const contextId = this._contextId
      const fingerprint = this._persistedLayoutFingerprint
      const positions = this._layout.positionsById
      const group = groups.find(g => g.id === this.data.quickGroupId)
      const rodId = this._fineRodId || this._quickRodId
      const rod = rows.find(row => row.id === String(rodId) && row.id !== 'ground')
      const scopes = [
        { title: '撤销本次布灯', ids: [...(this._quickSession?.ids || [])].filter(id => positions[id]) },
        { title: '撤出当前组' + (group ? ' · 第 ' + (groups.indexOf(group) + 1) + ' 组 ' + group.title : ''), ids: (group?.fixtures || []).filter(f => f.placed).map(f => f.id) },
        { title: '撤出当前杆' + (rod ? ' · ' + rod.name : ''), ids: Object.keys(positions).filter(id => rod && String(positions[id].rodId) === String(rodId)) },
        { title: '清空全图', ids: Object.keys(positions) },
      ].filter(scope => scope.ids.length)
      if (!scopes.length) return wx.showToast({ title: '没有可撤出的灯具', icon: 'none' })
      const stillCurrent = () => this._contextId === contextId && this._persistedLayoutFingerprint === fingerprint
      wx.showActionSheet({
        itemList: scopes.map(scope => scope.title + ' · ' + scope.ids.length + ' 台'),
        success: ({ tapIndex }) => {
          const { title, ids } = scopes[tapIndex]
          const apply = () => {
            if (!stillCurrent()) return wx.showToast({ title: '灯位方案已变化，请重新选择', icon: 'none' })
            const edits = Object.fromEntries(ids.map(id => [id, null]))
            this.setData({ placementMode: '', quickSelected: null })
            if (this._quickSession) this._quickSession.active = false
            if (this.commitQuick(edits, false, true)) this.setData({ quickUndoHint: '已撤出 ' + ids.length + ' 台 · 可恢复' })
          }
          if (title === '清空全图') {
            wx.showModal({ title, content: '撤出全图 ' + ids.length + ' 台灯具？灯杆和编址将保留，撤出后可恢复。',
              confirmText: '清空', confirmColor: '#d93025', success: result => { if (result.confirm) apply() } })
          } else apply()
        },
      })
    },

    undoQuick() {
      if (this._quickSavedLayout !== this._persistedLayoutFingerprint) {
        this.clearQuickHistory()
        this.setData({ quickUndoHint: '' })
        this.refreshQuickBoard()
        return false
      }
      const change = this._quickUndo?.pop()
      if (!change) return false
      this.setData({ quickGroupId: change.groupId })
      this._quickChoice = Object.keys(change.edits)[0]
      const saved = this.commitQuick(change.edits, true)
      if (saved && change.placedIds && this._quickSession?.panelPlacement === change.panelPlacement) {
        change.placedIds.forEach(id => this._quickSession.ids.delete(id))
      }
      if (saved && change.removedSessionIds && this._quickSession?.panelPlacement === change.panelPlacement) {
        change.removedSessionIds.forEach(id => this._quickSession.ids.add(id))
      }
      if (saved && change.restore) {
        this.setData({ quickUndoHint: '已恢复 ' + Object.keys(change.edits).length + ' 台' })
        this.setQuickUndoVisibility(Boolean(this._quickUndo?.length))
      }
      return saved
    },

    commitQuick(edits, undo = false, restore = false) {
      const positionsById = { ...this._layout.positionsById }
      const previous = {}
      for (const id of Object.keys(edits)) {
        previous[id] = positionsById[id] || null
        if (edits[id]) positionsById[id] = edits[id]
        else delete positionsById[id]
      }
      if (this._quickSavedLayout !== this._persistedLayoutFingerprint) this._quickUndo = []
      if (!undo) this._quickUndo.push({ edits: previous, groupId: this.data.quickGroupId, restore })
      this._quickMark = Object.keys(edits)[0]
      this.setData({ quickSelected: null, selectedFixtureId: '', highlightFixtureId: '', quickUndoHint: '' })
      const saved = this.saveLayoutOnly({ ...this._layout, positionsById }, true)
      this._quickSavedLayout = this._persistedLayoutFingerprint
      if (!saved) {
        this.clearQuickHistory()
        this.refreshQuickBoard()
      } else this.setQuickUndoVisibility(Boolean(this._quickUndo?.length), true)
      return saved
    },
  }
}

module.exports = { createQuickBoardMethods }
