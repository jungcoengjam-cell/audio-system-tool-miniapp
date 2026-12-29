'use strict'

const { getFixtureVisual } = require('../common/fixture-visual')

function createQuickPanelMethods() {
  return {
    openQuickPanel(targetId, fixtureId) {
      if (!this._alive || !this._visible) return
      const { groups, rows } = this.getQuickModel()
      const row = rows.find(item => item.id === targetId)
      if (!row || !groups.length || (!row.fixtures.length && row.id === 'ground')) return
      this.cancelSheetClose('quick')
      this.suspendStageCanvas()
      if (row.fixtures.length) {
        const index = Math.max(0, row.fixtures.findIndex(item => item.id === fixtureId))
        this.renderQuickTour(targetId, index, false)
      } else {
        let groupIndex = groups.findIndex(group => group.id === this.data.quickGroupId && group.fixtures.some(f => !f.placed))
        if (groupIndex < 0) groupIndex = Math.max(0, groups.findIndex(group => group.fixtures.some(f => !f.placed)))
        this.renderQuickBatch(targetId, groupIndex, false)
      }
    },
    closeQuickPanel(immediate) {
      if (!this.data.quickPanel) return
      const finish = () => {
        if (this._quickPanelPlacement && this._quickSession?.panelPlacement === this._quickPanelPlacement) this._quickSession.active = false
        this._quickPanelPlacement = null
        this.setData({ quickPanel: '', quickView: null, quickPanelClosing: false }, () => this.restoreStageCanvas())
      }
      if (immediate === true) {
        this.cancelSheetClose('quick')
        finish()
      } else if (!this.data.quickPanelClosing) {
        this.beginSheetClose('quick', 'quickPanelClosing', finish)
      }
    },
    renderQuickBatch(targetId, groupIndex, reverse, selectedFixtureId = '', incremental = false) {
      const { groups, rows } = this.getQuickModel()
      const targets = rows.filter(row => row.id !== 'ground')
      const targetIndex = targets.findIndex(row => row.id === targetId)
      if (targetIndex < 0) return this.closeQuickPanel(true)
      const row = targets[targetIndex]
      const group = groups[groupIndex]
      const pending = group.fixtures.filter(f => !f.placed)
      if (this._quickPanelPlacement?.targetId !== targetId || this._quickPanelPlacement?.groupId !== group.id) {
        if (this._quickPanelPlacement && this._quickSession?.panelPlacement === this._quickPanelPlacement) this._quickSession.active = false
        const ordered = pending.concat(group.fixtures.filter(f => f.placed))
        for (const other of groups) {
          if (other.id !== group.id) ordered.push(...other.fixtures.filter(f => f.placed && f.targetId === targetId))
        }
        this._quickPanelPlacement = {
          targetId, groupId: group.id,
          fixtureIds: ordered.map(f => f.id),
        }
      }
      const previewItems = row.fixtures.map(f => this.quickPreviewItem(f, f.t))
      const previous = this.data.quickView
      if (!selectedFixtureId && previous?.targetId === targetId) selectedFixtureId = previous.selectedFixtureId || ''
      if (!previewItems.some(item => item.id === selectedFixtureId)) selectedFixtureId = ''
      const overview = this.buildQuickPreviewState(row, previewItems, selectedFixtureId,
        previous?.targetId === targetId ? previous : null)
      const fixturesById = new Map()
      groups.forEach(item => item.fixtures.forEach(fixture => fixturesById.set(fixture.id, { fixture, group: item })))
      const fixtures = this._quickPanelPlacement.fixtureIds.map(id => {
        const { fixture, group: owner } = fixturesById.get(id)
        return {
          id, address: fixture.address, checked: fixture.checked, placed: fixture.placed,
          location: fixture.location.split(' · ')[0], groupId: owner.id, groupTitle: owner.title,
          onCurrentRod: fixture.placed && fixture.targetId === targetId,
          withdrawn: !fixture.placed && owner.id !== group.id,
        }
      })
      const canIncrement = incremental && previous?.targetId === targetId && previous.groupId === group.id
        && previous.fixtures.length === fixtures.length
      if (canIncrement) {
        const patch = {}
        fixtures.forEach((fixture, index) => {
          const oldFixture = previous.fixtures[index]
          for (const key of ['placed', 'location', 'onCurrentRod', 'withdrawn']) {
            if (oldFixture[key] !== fixture[key]) patch['quickView.fixtures[' + index + '].' + key] = fixture[key]
          }
        })
        if (previous.pendingCount !== pending.length) patch['quickView.pendingCount'] = pending.length
        if (previewItems.length < previous.previewItems.length) {
          patch['quickView.previewItems'] = previewItems
        } else {
          previewItems.forEach((item, index) => {
            const oldItem = previous.previewItems[index]
            if (!oldItem || oldItem.id !== item.id) patch['quickView.previewItems[' + index + ']'] = item
            else if (oldItem.t !== item.t) patch['quickView.previewItems[' + index + '].t'] = item.t
          })
        }
        const overviewFields = [
          'selectedRodCount', 'currentRodSelectedAddress', 'previewViewportLeft', 'previewViewportWidth',
          'previewScrollLeft', 'previewScrollIntoView', 'selectedFixtureId', 'placementPreviewEmptyText',
        ]
        overviewFields.forEach(key => {
          if (previous[key] !== overview[key]) patch['quickView.' + key] = overview[key]
        })
        if (previous.addressScrollIntoView) patch['quickView.addressScrollIntoView'] = ''
        const canUndoPlacement = this._quickUndo?.[this._quickUndo.length - 1]?.panelPlacement === this._quickPanelPlacement
        if (previous.canUndoPlacement !== canUndoPlacement) patch['quickView.canUndoPlacement'] = canUndoPlacement
        if (Object.keys(patch).length) this.setData(patch)
        return
      }
      this.setData({
        quickPanel: 'batch', quickPanelClosing: false,
        quickView: {
          ...overview,
          targetId, targetIndex, targetOptions: targets.map(({ id, name }) => ({ id, name })),
          targetName: targets[targetIndex].name, reverse, groupIndex, groupId: group.id,
          directions: ['正序', '反向'],
          canUndoPlacement: this._quickUndo?.[this._quickUndo.length - 1]?.panelPlacement === this._quickPanelPlacement,
          addressScrollIntoView: '',
          groupOptions: groups.map(g => g.title + ' · ' + g.ch + ' CH'),
          title: group.title, ch: group.ch, color: group.color,
          fixtures, pendingCount: pending.length,
        },
      })
    },
    quickPreviewItem(fixture, t, pending = false) {
      const id = String(fixture.id)
      return {
        id, t: Number(t), addressText: fixture.address, color: fixture.color,
        ...getFixtureVisual({ fixtureModel: fixture.model }),
        checked: Boolean(fixture.checked), pending, scrollId: 'quick-preview-' + id,
        y: fixture.y,
      }
    },
    buildQuickPreviewState(row, previewItems, selectedFixtureId, previous) {
      const step = Math.max(1, Number(this._previewColumnStep) || 56)
      const trackPadding = Number(this._previewTrackPadding) || 28
      const trackWidth = Math.max(1, previewItems.length * step + trackPadding)
      const windowWidth = Number(this.data.windowWidth) || Number(this._canvasRect?.width) || 390
      const viewportPixels = Math.max(1, Number(previous?.previewViewportPixels)
        || Number(this._previewViewportWidth) || Math.max(180, windowWidth - 56))
      const viewportWidth = previewItems.length ? Math.min(100, viewportPixels / trackWidth * 100) : 100
      const maxScroll = Math.max(0, trackWidth - viewportPixels)
      const previewScrollLeft = previous ? Math.min(maxScroll, Number(previous.previewScrollLeft) || 0) : 0
      const previewViewportLeft = maxScroll
        ? previewScrollLeft / maxScroll * Math.max(0, 100 - viewportWidth) : 0
      const selected = previewItems.find(item => item.id === selectedFixtureId)
      const groundPreviewItems = row.id === 'ground' ? previewItems.map(item => ({
        ...item, xPercent: Math.max(0, Math.min(100, item.t * 100)),
        yPercent: Math.max(0, Math.min(100, Number(item.y) * 100)),
      })) : []
      return {
        selectedRodId: row.id === 'ground' ? '' : row.id,
        selectedRodName: row.name,
        selectedRodCount: previewItems.length,
        currentRodSelectedAddress: selected?.addressText || '',
        previewItems,
        previewViewportLeft,
        previewViewportWidth: viewportWidth,
        previewViewportPixels: viewportPixels,
        previewScrollLeft,
        previewScrollIntoView: selected?.scrollId || '',
        selectedFixtureId,
        placementPreviewEmptyText: previewItems.length ? ''
          : row.id === 'ground' ? '舞台地面暂无灯具' : '当前灯杆暂无灯具',
        groundPreviewItems,
        addressScrollIntoView: selected ? 'quick-' + selected.id : '',
      }
    },
    onQuickGroupChange(event) {
      const view = this.data.quickView
      this.renderQuickBatch(view.targetId, Number(event.detail.value), view.reverse)
    },
    onQuickFixtureTap(event) {
      if (this.data.quickPanel !== 'batch' || this.data.quickPanelClosing) return
      const view = this.data.quickView
      const id = String(event.currentTarget.dataset.id || '')
      const fixture = view.fixtures.find(item => item.id === id)
      if (!fixture || fixture.withdrawn) return
      if (fixture.placed) {
        if (!fixture.onCurrentRod) return wx.showToast({ title: '已在' + fixture.location, icon: 'none' })
        if (!this.commitQuick({ [id]: null }, false, true)) return wx.showToast({ title: '撤出未保存', icon: 'none' })
        const change = this._quickUndo[this._quickUndo.length - 1]
        change.panelPlacement = this._quickPanelPlacement
        if (this._quickSession?.panelPlacement === this._quickPanelPlacement && this._quickSession.ids.delete(id)) {
          change.removedSessionIds = [id]
        }
        this.setData({ quickUndoHint: '已撤出 1 台 · 可恢复' })
        return this.renderQuickBatch(view.targetId, view.groupIndex, view.reverse, '', true)
      }
      if (this.applyQuickBatch(view.targetId, [id], view.reverse, this._quickPanelPlacement)) {
        this.renderQuickBatch(view.targetId, view.groupIndex, view.reverse, id, true)
      } else wx.showToast({ title: '布灯未保存', icon: 'none' })
    },
    placeAllQuickFixtures() {
      if (this.data.quickPanel !== 'batch' || this.data.quickPanelClosing) return
      const view = this.data.quickView
      const ids = view.fixtures.filter(f => !f.placed && f.groupId === this._quickPanelPlacement.groupId).map(f => f.id)
      if (!ids.length) return
      if (this.applyQuickBatch(view.targetId, ids, view.reverse, this._quickPanelPlacement)) {
        this.renderQuickBatch(view.targetId, view.groupIndex, view.reverse, ids[0], true)
      } else wx.showToast({ title: '布灯未保存', icon: 'none' })
    },
    undoQuickPanelPlacement() {
      const view = this.data.quickView
      if (this.data.quickPanel !== 'batch' || this.data.quickPanelClosing || !this.data.quickUndoVisible
        || !this._quickPanelPlacement || this._quickUndo?.[this._quickUndo.length - 1]?.panelPlacement !== this._quickPanelPlacement) return
      if (this.undoQuick()) this.renderQuickBatch(view.targetId, view.groupIndex, view.reverse, '', true)
      else wx.showToast({ title: '撤销未保存', icon: 'none' })
    },
    onQuickTargetChange(event) {
      const view = this.data.quickView
      const targetId = view.targetOptions[Number(event.detail.value)].id
      if (this.data.quickPanel === 'batch') {
        this.renderQuickBatch(targetId, view.groupIndex, view.reverse)
      } else this.renderQuickTour(targetId, null, view.reverse)
    },
    setQuickDirection(event) {
      const view = this.data.quickView
      const reverse = Number(event.currentTarget.dataset.reverse) === 1
      if (view.reverse === reverse) return
      if (this.data.quickPanel === 'batch') {
        this.renderQuickBatch(view.targetId, view.groupIndex, reverse)
      } else this.renderQuickTour(view.targetId, null, reverse)
    },
    onQuickModeChange(event) {
      const view = this.data.quickView
      const mode = event.currentTarget.dataset.mode
      if (!view || this.data.quickPanelClosing || (mode !== 'batch' && mode !== 'tour') || mode === this.data.quickPanel) return
      const { groups, rows } = this.getQuickModel()
      const row = rows.find(item => item.id === view.targetId)
      if (!row) return
      if (mode === 'batch') {
        if (row.id === 'ground') return
        let groupIndex = Number(view.groupIndex)
        if (this.data.quickPanel === 'tour') {
          const currentGroup = groups.find(group => group.fixtures.some(f => f.id === view.current.id))
          groupIndex = groups.indexOf(currentGroup)
        }
        if (groupIndex < 0 || !groups[groupIndex]?.fixtures.some(f => !f.placed)) {
          groupIndex = groups.findIndex(group => group.fixtures.some(f => !f.placed))
        }
        if (groupIndex < 0) groupIndex = 0
        this.renderQuickBatch(view.targetId, groupIndex, view.reverse)
        return
      }
      if (!row.fixtures.length) return
      const index = row.fixtures.findIndex(item => item.id === view.selectedFixtureId)
      this.renderQuickTour(view.targetId, index < 0 ? (view.reverse ? row.fixtures.length - 1 : 0) : index, view.reverse)
    },
    renderQuickTour(targetId, index, reverse, ended = false) {
      if (this._quickPanelPlacement && this._quickSession?.panelPlacement === this._quickPanelPlacement) this._quickSession.active = false
      this._quickPanelPlacement = null
      const { groups, rows } = this.getQuickModel()
      const targets = rows.filter(row => row.fixtures.length)
      const targetIndex = targets.findIndex(row => row.id === targetId)
      const row = targets[targetIndex]
      if (!row) return this.closeQuickPanel(true)
      const fixtures = row.fixtures.map(({ id, address, color, checked }) => ({ id, address, color, checked }))
      if (index === null) index = reverse ? fixtures.length - 1 : 0
      const current = fixtures[index]
      if (!current) return
      const group = groups.find(g => g.id === row.fixtures[index].groupId)
      const checkedCount = fixtures.filter(f => f.checked).length
      const next = fixtures[index + (reverse ? -1 : 1)]
      const directions = row.vertical ? ['上起', '下起'] : ['左起', '右起']
      const complete = checkedCount === fixtures.length
      const previewItems = row.fixtures.map(f => this.quickPreviewItem(f, f.t))
      const overview = this.buildQuickPreviewState(row, previewItems, current.id,
        this.data.quickView?.targetId === targetId ? this.data.quickView : null)
      let status = current.checked ? '✓ 已核对' : '待核对'
      if (complete) status = '✓ 本杆全部核对完成'
      else if (ended) status = '本次走查结束，尚有 ' + (fixtures.length - checkedCount) + ' 台待核对'
      this.setData({
        quickPanel: 'tour', quickPanelClosing: false,
        quickView: {
          ...overview,
          targetId, targetIndex, targetOptions: targets.map(({ id, name }) => ({ id, name })),
          targetName: row.name, vertical: row.vertical, index, reverse, fixtures, current,
          title: group.title, ch: group.ch, directions, status, complete, checkedCount,
          action: current.checked ? '取消核对' : next ? '核对并下一台' : '核对并结束',
          number: reverse ? fixtures.length - index : index + 1,
          windowStart: Math.max(0, Math.min(index - 2, fixtures.length - 5)),
          nextAddress: next?.address || '',
        },
      })
    },
    onQuickOverviewTap(event) {
      const view = this.data.quickView
      if (!view || this.data.quickPanelClosing || !view.previewItems.length) return
      const fixtureId = event.currentTarget?.dataset?.fixtureId || event.target?.dataset?.fixtureId
      if (fixtureId) return this.onQuickPreviewTap({ currentTarget: { dataset: { fixtureId } } })
      const x = Number(event.detail?.x ?? event.changedTouches?.[0]?.pageX)
      if (!Number.isFinite(x)) return
      const targetId = view.targetId
      const query = wx.createSelectorQuery?.().in(this)
      if (!query?.select) return
      query.select('.quick-overview-track').boundingClientRect(rect => {
        const current = this.data.quickView
        if (!rect || !current || current.targetId !== targetId || this.data.quickPanelClosing) return
        const t = Math.max(0, Math.min(1, (x - rect.left) / Math.max(1, rect.width)))
        const item = current.previewItems.reduce((closest, candidate) =>
          Math.abs(candidate.t - t) < Math.abs(closest.t - t) ? candidate : closest)
        this.onQuickPreviewTap({ currentTarget: { dataset: { fixtureId: item.id } } })
      }).exec()
    },
    onQuickPreviewTap(event) {
      const view = this.data.quickView
      const id = String(event.currentTarget.dataset.fixtureId || '')
      if (!view || !id || this.data.quickPanelClosing) return
      const item = view.previewItems.find(previewItem => previewItem.id === id)
      if (!item) return
      if (this.data.quickPanel === 'tour') {
        const index = view.fixtures.findIndex(fixture => fixture.id === id)
        if (index >= 0) this.renderQuickTour(view.targetId, index, view.reverse)
        return
      }
      this.setData({
        'quickView.selectedFixtureId': id,
        'quickView.currentRodSelectedAddress': item.addressText,
        'quickView.previewScrollIntoView': item.scrollId,
        'quickView.addressScrollIntoView': 'quick-' + id,
      })
    },
    onQuickPreviewScroll(event) {
      const view = this.data.quickView
      if (!view || this.data.quickPanelClosing || !view.previewItems.length) return
      const detail = event.detail || {}
      const scrollLeft = Math.max(0, Number(detail.scrollLeft) || 0)
      const viewportPixels = Math.max(1, Number(detail.width || detail.viewWidth)
        || Number(view.previewViewportPixels) || Number(this._previewViewportWidth) || 390)
      const step = Math.max(1, Number(this._previewColumnStep) || 56)
      const scrollWidth = Math.max(viewportPixels, Number(detail.scrollWidth)
        || view.previewItems.length * step + (Number(this._previewTrackPadding) || 28))
      const viewportWidth = Math.min(100, viewportPixels / scrollWidth * 100)
      const maxScroll = Math.max(1, scrollWidth - viewportPixels)
      const left = Math.max(0, Math.min(100 - viewportWidth,
        scrollLeft / maxScroll * (100 - viewportWidth)))
      this.setData({
        'quickView.previewScrollLeft': scrollLeft,
        'quickView.previewViewportPixels': viewportPixels,
        'quickView.previewViewportLeft': left,
        'quickView.previewViewportWidth': viewportWidth,
      })
    },
    onQuickWindowChange(event) {
      if (event.detail.source === 'touch') this.setData({ 'quickView.windowStart': event.detail.current })
    },
    selectQuickStop(event) {
      const view = this.data.quickView
      this.renderQuickTour(view.targetId, Number(event.currentTarget.dataset.index), view.reverse)
    },
    stepQuickTour(event) {
      const view = this.data.quickView
      const step = Number(event.currentTarget.dataset.step) * (view.reverse ? -1 : 1)
      this.renderQuickTour(view.targetId, view.index + step, view.reverse)
    },
    toggleQuickCheck() {
      if (this.data.quickPanel !== 'tour' || this.data.quickPanelClosing) return
      const { targetId, index, reverse, current, nextAddress } = this.data.quickView
      if (this.toggleSelectedFixtureMark(current.id) !== true) return
      const advance = !current.checked && nextAddress
      this.renderQuickTour(targetId, advance ? index + (reverse ? -1 : 1) : index, reverse, !current.checked && !nextAddress)
    },
  }
}

module.exports = { createQuickPanelMethods }
