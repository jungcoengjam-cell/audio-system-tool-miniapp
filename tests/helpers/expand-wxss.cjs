'use strict'

const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../..')

function expandWxss(entryPath, importStack = []) {
  const file = path.resolve(entryPath)
  const normalizedPath = path.relative(root, file).split(path.sep).join('/')
  if (normalizedPath === '..' || normalizedPath.startsWith('../') || path.isAbsolute(normalizedPath)) {
    throw new Error(`WXSS import leaves the source tree: ${entryPath}`)
  }
  if (importStack.includes(normalizedPath)) {
    throw new Error(`WXSS import cycle: ${normalizedPath}`)
  }
  const source = fs.readFileSync(file, 'utf8')
  return source.replace(/@import\s+["']([^"']+)["']\s*;/g, (_, importedPath) => {
    const importedFile = path.resolve(path.dirname(file), importedPath)
    return expandWxss(importedFile, [...importStack, normalizedPath])
  })
}

module.exports = expandWxss
