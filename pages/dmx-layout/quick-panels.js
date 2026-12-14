'use strict'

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
      const finish = () => this.setData({ quickPanel: '', quickView: null, quickPanelClosing: false }, () => this.restoreStageCanvas())
      if (immediate === true) {
        this.cancelSheetClose('quick')
        finish()
      } else if (!this.data.quickPanelClosing) {
        this.beginSheetClose('quick', 'quickPanelClosing', finish)
      }
    },
    renderQuickBatch(targetId, groupIndex, reverse, selection) {
      const { groups, rows } = this.getQuickModel()
      const targets = rows.filter(row => row.id !== 'ground' && !row.fixtures.length)
      const targetIndex = targets.findIndex(row => row.id === targetId)
      if (targetIndex < 0) return this.closeQuickPanel(true)
      const group = groups[groupIndex]
      const pending = group.fixtures.filter(f => !f.placed)
      const picked = selection ? pending.filter(f => selection.has(f.id)) : pending
      if (reverse) picked.reverse()
      const selectedIds = picked.map(f => f.id)
      const fixtures = group.fixtures.map(({ id, address, checked, placed, location }) => ({
        id, address, checked, placed, location: location.split(' · ')[0], selected: !placed && (!selection || selection.has(id)),
      }))
      this.setData({
        quickPanel: 'batch', quickPanelClosing: false,
        quickView: {
          targetId, targetIndex, targetOptions: targets.map(({ id, name }) => ({ id, name })),
          targetName: targets[targetIndex].name, reverse, groupIndex,
          directions: ['正序', '反向'],
          allSelected: pending.length > 0 && picked.length === pending.length,
          action: picked.length ? '布置 ' + picked.length + ' 台' : pending.length ? '请先选灯' : '本组已布完',
          groupOptions: groups.map(g => g.title + ' · ' + g.ch + ' CH'),
          title: group.title, ch: group.ch, color: group.color,
          fixtures, pendingCount: pending.length, selectedIds,
          preview: picked.length > 5 ? [] : picked.map(f => f.address),
          first: picked[0]?.address || '', last: picked[picked.length - 1]?.address || '',
        },
      })
    },
    onQuickGroupChange(event) {
      const view = this.data.quickView
      this.renderQuickBatch(view.targetId, Number(event.detail.value), view.reverse)
    },
    toggleQuickBatchFixture(event) {
      const view = this.data.quickView
      const id = event.currentTarget.dataset.id
      if (!view.fixtures.some(f => f.id === id && !f.placed)) return
      const selection = new Set(view.selectedIds)
      if (selection.has(id)) selection.delete(id)
      else selection.add(id)
      this.renderQuickBatch(view.targetId, view.groupIndex, view.reverse, selection)
    },
    toggleQuickAll() {
      const view = this.data.quickView
      this.renderQuickBatch(view.targetId, view.groupIndex, view.reverse, view.allSelected ? new Set() : null)
    },
    confirmQuickBatch() {
      if (this.data.quickPanel !== 'batch' || this.data.quickPanelClosing) return
      const { targetId, selectedIds } = this.data.quickView
      if (selectedIds.length && this.applyQuickBatch(targetId, selectedIds)) this.closeQuickPanel()
    },
    onQuickTargetChange(event) {
      const view = this.data.quickView
      const targetId = view.targetOptions[Number(event.detail.value)].id
      if (this.data.quickPanel === 'batch') {
        this.renderQuickBatch(targetId, view.groupIndex, view.reverse, new Set(view.selectedIds))
      } else this.renderQuickTour(targetId, null, view.reverse)
    },
    setQuickDirection(event) {
      const view = this.data.quickView
      const reverse = Number(event.currentTarget.dataset.reverse) === 1
      if (view.reverse === reverse) return
      if (this.data.quickPanel === 'batch') {
        this.renderQuickBatch(view.targetId, view.groupIndex, reverse, new Set(view.selectedIds))
      } else this.renderQuickTour(view.targetId, null, reverse)
    },
    renderQuickTour(targetId, index, reverse, ended = false) {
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
      let status = current.checked ? '✓ 已核对' : '待核对'
      if (complete) status = '✓ 本杆全部核对完成'
      else if (ended) status = '本次走查结束，尚有 ' + (fixtures.length - checkedCount) + ' 台待核对'
      this.setData({
        quickPanel: 'tour', quickPanelClosing: false,
        quickView: {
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
