function askExistingProject(project, open, rename) {
  wx.showModal({
    title: '已有同名项目',
    content: '是否打开已有项目“' + project.name + '”？',
    confirmText: '打开已有',
    cancelText: '返回改名',
    success: ({ confirm }) => confirm ? open() : rename?.(),
  })
}

module.exports = { askExistingProject }
