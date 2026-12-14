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
        this._quickUndo = []
        this._quickChoice = ''
        this.setData({ ...extra, hasPlan: false, errorText: '请先完成灯具编址。', quickSelected: null,
          placementMode: '', quickCanUndo: false, quickPending: [], quickGroupId: '' })
        return
      }
      const pending = group.fixtures.filter(f => !f.placed)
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
      this._quickMark = ''
      this.setData({ placementMode: 'rod', quickSelected: null, selectedFixtureId: '', highlightFixtureId: '' })
      this.refreshQuickBoard()
      this.drawLayout()
    },

    onPlacementModeTap(event) {
      this.setData({ placementMode: event.currentTarget.dataset.mode })
      this.drawLayout()
    },

    finishPlacement() {
      this.selectQuick('')
    },

    selectQuick(id) {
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
      return this.commitQuick({ [fixture.id]: position })
    },

    applyQuickBatch(targetId, ids) {
      const { groups, rows } = this.getQuickModel()
      const row = rows.find(r => r.id === targetId)
      const group = groups.find(g => g.fixtures.some(f => f.id === ids[0]))
      if (!group || !row || row.fixtures.length || targetId === 'ground' || new Set(ids).size !== ids.length) return false
      const waiting = new Set(group.fixtures.filter(f => !f.placed).map(f => f.id))
      if (!ids.every(id => waiting.has(id))) return false
      const edits = {}
      ids.forEach((id, i) => { edits[id] = { rodId: targetId, t: row.start + (i + .5) / ids.length * row.span } })
      this.setData({ quickGroupId: group.id })
      this._quickChoice = ''
      return this.commitQuick(edits)
    },

    removeQuick() {
      const selected = this.data.quickSelected
      if (!selected) return false
      this.setData({ quickGroupId: selected.groupId })
      this._quickChoice = selected.id
      return this.commitQuick({ [selected.id]: null })
    },

    undoQuick() {
      if (this._quickSavedLayout !== this._persistedLayoutFingerprint) {
        this._quickUndo = []
        this.refreshQuickBoard()
        return false
      }
      const change = this._quickUndo?.pop()
      if (!change) return false
      this.setData({ quickGroupId: change.groupId })
      this._quickChoice = Object.keys(change.edits)[0]
      return this.commitQuick(change.edits, true)
    },

    commitQuick(edits, undo = false) {
      const positionsById = { ...this._layout.positionsById }
      const previous = {}
      for (const id of Object.keys(edits)) {
        previous[id] = positionsById[id] || null
        if (edits[id]) positionsById[id] = edits[id]
        else delete positionsById[id]
      }
      if (this._quickSavedLayout !== this._persistedLayoutFingerprint) this._quickUndo = []
      if (!undo) this._quickUndo.push({ edits: previous, groupId: this.data.quickGroupId })
      this._quickMark = Object.keys(edits)[0]
      this.setData({ quickSelected: null, selectedFixtureId: '', highlightFixtureId: '' })
      const saved = this.saveLayoutOnly({ ...this._layout, positionsById }, true)
      this._quickSavedLayout = this._persistedLayoutFingerprint
      if (!saved) {
        this._quickUndo = []
        this.refreshQuickBoard()
      }
      return saved
    },
  }
}

module.exports = { createQuickBoardMethods }
