const { roundedRect, strokeRoundedRect } = require('../../utils/report-drawing')

// 与 app.wxss 的页面、结果卡和正文主题色保持一致。
function plotColors(theme) {
  return theme === 'dark' ? {
    background: '#000000', surface: '#1c1c1e', text: '#ffffff', secondary: '#c7c7cc',
    tertiary: '#98989d', divider: '#38383a', accent: '#8ac8ff', soft: '#193b60', shadow: 'rgba(0,0,0,.32)',
  } : {
    background: '#f2f2f7', surface: '#ffffff', text: '#1d1d1f', secondary: '#5f5f64',
    tertiary: '#6e6e73', divider: '#e5e5ea', accent: '#005eb8', soft: '#eaf3ff', shadow: 'rgba(28,45,73,.1)',
  }
}

function resultCard(context, y, height, colors) {
  context.save()
  context.setShadow(0, 10, 36, colors.shadow)
  roundedRect(context, 32, y, 686, height, 44, colors.surface)
  context.restore()
  strokeRoundedRect(context, 32, y, 686, height, 44, colors.divider)
}

function strokePlot(context, points, color, width) {
  context.beginPath()
  context.moveTo(...points[0])
  for (let i = 1; i < points.length; i++) context.lineTo(...points[i])
  context.setStrokeStyle(color)
  context.setLineWidth(width)
  context.stroke()
}

function circle(context, x, y, radius, color) {
  context.beginPath()
  context.arc(x, y, radius, 0, 2 * Math.PI)
  context.setFillStyle(color)
  context.fill()
}

module.exports = { plotColors, resultCard, strokePlot, circle }
