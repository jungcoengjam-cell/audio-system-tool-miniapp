const fs = require('fs')
const path = require('path')

function runCloseout8Contracts({ log = true, failFast = false } = {}) {
const root = path.resolve(__dirname, '..')
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8')
const failures = []
const passes = []

function check(id, operation) {
  try {
    operation()
    passes.push(id)
    if (log) console.log('PASS closeout8 contract: ' + id)
  } catch (error) {
    failures.push({ id, message: error.message })
    if (log) console.error('FAIL closeout8 contract: ' + id + ': ' + error.message)
    if (failFast) throw error
  }
}

function expect(condition, message) {
  if (!condition) throw new Error(message)
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function allRules(source) {
  const rules = []
  const pattern = /([^{}]+)\{([^{}]*)\}/g
  let match
  while ((match = pattern.exec(source))) {
    const selectorText = match[1].trim()
    if (!selectorText || selectorText.startsWith('@')) continue
    rules.push({
      selectors: selectorText.split(',').map(item => item.trim()),
      declarations: match[2],
    })
  }
  return rules
}

function ruleFor(source, selector) {
  const found = allRules(source).filter(rule => rule.selectors.includes(selector))
  expect(found.length > 0, 'missing current selector ' + selector)
  return found[found.length - 1].declarations
}

function firstRuleFor(source, selector) {
  const found = allRules(source).filter(rule => rule.selectors.includes(selector))
  expect(found.length > 0, 'missing current selector ' + selector)
  return found[0].declarations
}

function declaration(source, selector, property) {
  const body = ruleFor(source, selector)
  const match = new RegExp('(?:^|;)\\s*' + escapeRegExp(property) + '\\s*:\\s*([^;]+)').exec(body)
  expect(match, selector + ' has no ' + property + ' declaration')
  return match[1].trim()
}

function declarationsOf(body) {
  const values = {}
  body.split(';').forEach(part => {
    const index = part.indexOf(':')
    if (index < 0) return
    values[part.slice(0, index).trim()] = part.slice(index + 1).trim()
  })
  return values
}

function finalPropertiesFor(source, selector, propertyNames) {
  const values = {}
  allRules(source).filter(rule => rule.selectors.includes(selector)).forEach(rule => {
    const declared = declarationsOf(rule.declarations)
    propertyNames.forEach(name => {
      if (Object.prototype.hasOwnProperty.call(declared, name)) values[name] = declared[name]
    })
  })
  return values
}

function sourceOrderedPropertiesFor(source, selectors, propertyNames) {
  const values = {}
  const selectorSet = new Set(selectors)
  const rules = selectors.length === 1 && selectors[0] === '.page-root'
    ? Array.from(source.matchAll(/\.page-root\s*\{([^{}]*)\}/g), match => ({
      selectors: ['.page-root'],
      declarations: match[1],
    }))
    : allRules(source)
  rules.filter(rule => rule.selectors.some(selector => selectorSet.has(selector))).forEach(rule => {
    const declared = declarationsOf(rule.declarations)
    propertyNames.forEach(name => {
      if (Object.prototype.hasOwnProperty.call(declared, name)) values[name] = declared[name]
    })
  })
  return values
}

function parseHex(value) {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)
  expect(match, 'expected a resolved three- or six-digit color, got ' + value)
  const hex = match[1].length === 3 ? match[1].split('').map(value => value + value).join('') : match[1]
  return [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16))
}

function linear(channel) {
  const value = channel / 255
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
}

function luminance(rgb) {
  return 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
}

function contrast(foreground, background) {
  const left = luminance(foreground)
  const right = luminance(background)
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05)
}

function composite(foreground, background, opacity) {
  return foreground.map((channel, index) => channel * opacity + background[index] * (1 - opacity))
}

function cssBlock(source, marker) {
  const start = source.indexOf(marker)
  expect(start >= 0, 'missing CSS block ' + marker)
  const open = source.indexOf('{', start)
  expect(open >= 0, 'missing CSS block body ' + marker)
  let depth = 0
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    if (source[index] === '}') depth -= 1
    if (depth === 0) return { start, end: index + 1, body: source.slice(open + 1, index) }
  }
  throw new Error('unclosed CSS block ' + marker)
}

function withoutCssBlock(source, marker) {
  const block = cssBlock(source, marker)
  return source.slice(0, block.start) + source.slice(block.end)
}

function cssForTheme(theme) {
  return theme === 'light'
    ? withoutCssBlock(dmxWxss, '@media (prefers-color-scheme:dark)')
    : dmxWxss
}

function opacityFor(source, selector) {
  const value = finalPropertiesFor(source, selector, ['opacity']).opacity
  if (value === undefined) return 1
  const opacity = Number(value)
  expect(Number.isFinite(opacity) && opacity >= 0 && opacity <= 1,
    selector + ' opacity must resolve between 0 and 1')
  return opacity
}

function endKeyframeOpacity(source, animationName) {
  const block = cssBlock(source, '@keyframes ' + animationName)
  const end = /\bto\s*\{([^{}]*)\}/.exec(block.body)
  expect(end, animationName + ' must define its final keyframe')
  const opacity = declarationsOf(end[1]).opacity
  expect(opacity !== undefined && Number.isFinite(Number(opacity)),
    animationName + ' final keyframe opacity must be explicit')
  return Number(opacity)
}

function modalOpacity(themeSource, selector, reducedMotion) {
  const animation = finalPropertiesFor(themeSource, selector, ['animation']).animation
  if (reducedMotion) {
    expect(animation === 'none!important', selector + ' must honor reduced-motion animation suppression')
    return opacityFor(themeSource, selector)
  }
  expect(animation, selector + ' must have its normal modal animation')
  const animationName = animation.trim().split(/\s+/)[0]
  return endKeyframeOpacity(themeSource, animationName)
}

function backdropFor(themeSource, overlaySelector, theme) {
  const pageRules = Array.from(themeSource.matchAll(/\.page-root\s*\{([^{}]*)\}/g))
  const page = pageRules.length
    ? declarationsOf(pageRules[pageRules.length - 1][1]).background
    : undefined
  const overlay = finalPropertiesFor(themeSource, overlaySelector, ['background']).background
  expect(page && overlay, 'page and bound overlay backgrounds must resolve')
  const rgba = /^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)$/i.exec(overlay)
  expect(rgba, overlaySelector + ' backdrop must retain a measurable overlay')
  const rgb = rgba.slice(1, 4).map(Number)
  if (overlaySelector !== '.floating-backdrop') expect(rgb.every(value => value === 0), 'picker backdrop must stay black')
  return composite(rgb, resolvedThemeColor(theme, page), Number(rgba[4]))
}

function opacityForCurrentElement(themeSource, selectors) {
  const value = sourceOrderedPropertiesFor(themeSource, selectors, ['opacity']).opacity
  if (value === undefined) return 1
  // The measured flight sets --content-opacity only during the transition.
  const opacity = Number(value.replace(/^var\(--content-opacity,\s*([\d.]+)\)$/, '$1'))
  expect(Number.isFinite(opacity) && opacity >= 0 && opacity <= 1,
    'current DMX element opacity must resolve between 0 and 1')
  return opacity
}

function ancestorOpacity(themeSource, elementSelectorGroups, animatedSelectors, reducedMotion) {
  const staticOpacity = elementSelectorGroups.reduce((opacity, selectors) =>
    opacity * opacityForCurrentElement(themeSource, selectors), 1)
  const animationOpacity = animatedSelectors.reduce((opacity, selector) =>
    opacity * modalOpacity(themeSource, selector, reducedMotion), 1)
  return staticOpacity * animationOpacity
}

function renderedContrast(foreground, background, textOpacity, parentOpacity, backdrop) {
  const textOnSelection = composite(foreground, background, textOpacity)
  return contrast(
    composite(textOnSelection, backdrop, parentOpacity),
    composite(background, backdrop, parentOpacity),
  )
}

function selectedRole(theme, selectors, ancestors, animatedSelectors, overlaySelector, textSelectors, reducedMotion) {
  const source = reducedMotion ? cssForTheme(theme) : withoutCssBlock(cssForTheme(theme), '@media (prefers-reduced-motion: reduce)')
  const selected = sourceOrderedPropertiesFor(source, selectors, ['background', 'color'])
  const selectedName = selectors[selectors.length - 1]
  expect(selected.background && selected.color, selectedName + ' must bind its selected colors')
  const textStyle = sourceOrderedPropertiesFor(source, textSelectors, ['color', 'opacity'])
  const effectiveColor = textStyle.color && textStyle.color !== 'inherit' ? textStyle.color : selected.color
  const textOpacity = textStyle.opacity === undefined ? 1 : Number(textStyle.opacity)
  expect(Number.isFinite(textOpacity) && textOpacity >= 0 && textOpacity <= 1,
    selectedName + ' effective text opacity must resolve between 0 and 1')
  const parentOpacity = ancestorOpacity(source, ancestors, animatedSelectors, reducedMotion)
  expect(parentOpacity === 1,
    selectedName + ' current ancestor chain must remain fully opaque in its stable state')
  return {
    background: resolvedThemeColor(theme, selected.background),
    foreground: resolvedThemeColor(theme, effectiveColor),
    effectiveColor,
    textOpacity,
    parentOpacity,
    backdrop: backdropFor(source, overlaySelector, theme),
    ratio: renderedContrast(resolvedThemeColor(theme, effectiveColor), resolvedThemeColor(theme, selected.background),
      textOpacity, parentOpacity, backdropFor(source, overlaySelector, theme)),
  }
}

function currentThemeTokens(css, selector, propertyNames) {
  const values = declarationsOf(firstRuleFor(css.replace(/@import\s+["'][^"']+["'];?/g, ''), selector))
  const result = {}
  propertyNames.forEach(name => {
    expect(values[name], selector + ' is missing ' + name)
    result[name] = values[name]
  })
  return result
}

function appTokensForTheme(theme) {
  if (theme === 'light') return declarationsOf(firstRuleFor(appWxss.replace(/@import\s+["'][^"']+["'];?/g, ''), 'page'))
  const darkRule = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*page\s*\{([^{}]*)\}/.exec(appWxss)
  expect(darkRule, 'app.wxss must define dark theme tokens')
  return declarationsOf(darkRule[1])
}

function resolvedThemeColor(theme, value) {
  const localTokens = currentThemeTokens(dmxWxss, '.page-root', ['--page-bg', '--surface', '--control', '--text', '--muted', '--subtle', '--accent'])
  const appTokens = appTokensForTheme(theme)
  const seen = new Set()
  let resolved = value
  while (true) {
    const reference = /^var\((--[\w-]+)\)$/.exec(resolved)
    if (!reference) break
    const name = reference[1]
    expect(!seen.has(name), 'cyclic DMX theme token ' + name)
    seen.add(name)
    resolved = Object.prototype.hasOwnProperty.call(localTokens, name) ? localTokens[name] : appTokens[name]
    expect(resolved, theme + ' theme is missing ' + name)
  }
  return parseHex(resolved)
}

const dmxWxml = read('pages/dmx-address/dmx-address.wxml')
const dmxWxss = read('pages/dmx-address/dmx-address.wxss')
const devicePickerSharedWxss = read('styles/device-picker-shared.wxss')
const projectWxml = read('pages/records/project.wxml')
const projectWxss = read('pages/records/project.wxss')
const libraryWxml = read('pages/products/library.wxml')
const comparisonWxml = read('pages/products/comparison.wxml')
const productDetailWxml = read('pages/products/detail.wxml')
const ledWxml = read('pages/led-screen/led-screen.wxml')
const ledWxss = read('pages/led-screen/led-screen.wxss')
const appWxss = read('app.wxss')
const layoutWxml = read('pages/dmx-layout/dmx-layout.wxml')
const layoutWxss = read('pages/dmx-layout/dmx-layout.wxss')
const layoutFactory = read('pages/dmx-layout/page-factory.js')
const layoutInteractions = read('pages/dmx-layout/layout-interactions.js')
const layoutRenderer = read('pages/common/layout-renderer.js')
const archivedLayoutRenderer = read('tests/homepage-refactor-2026-10-18/native-after/pages/dmx-layout/layout-renderer.js')

function devicePickerSelectedCategoryRole(theme) {
  const selector = '.device-picker-scope.device-picker-scope .device-picker-category.device-picker-category-active'
  const selected = finalPropertiesFor(devicePickerSharedWxss, selector, ['background', 'color'])
  expect(selected.background === 'var(--theme-accent-soft)'
    && selected.color === 'var(--theme-accent-text)',
  'shared selected category must use the approved soft-accent surface and accent text tokens')
  expect((selector.match(/\.[\w-]+/g) || []).length > 1,
    'shared selected category selector must retain scoped cascade priority')

  const themeTokens = appTokensForTheme(theme)
  const resolveAppToken = value => {
    const reference = /^var\((--[\w-]+)\)$/.exec(value)
    expect(reference, 'shared selected color must resolve through an app theme token: ' + value)
    const resolved = themeTokens[reference[1]]
    expect(resolved, theme + ' app theme is missing ' + reference[1])
    return parseHex(resolved)
  }
  const background = resolveAppToken(selected.background)
  const foreground = resolveAppToken(selected.color)
  return { background, foreground, ratio: contrast(foreground, background) }
}

check('dmx-current-picker-and-group-controls', () => {
  expect(dmxWxml.includes('class="context-picker"')
    && dmxWxml.includes('range="{{contextRows}}"')
    && dmxWxml.includes('value="{{contextIndex}}"')
    && dmxWxml.includes('bindchange="onLightingContextChange"')
    && dmxWxml.includes('{{contextName}}'),
  'current project/context selection must remain bound to the approved context picker')
  expect(dmxWxml.includes('bindtap="openAllocationSettings"')
    && /<picker[^>]*range="\{\{allocationModeOptions\}\}"[^>]*value="\{\{pendingChange.allocationModeIndex\}\}"[^>]*bindchange="onPendingAllocationModeChange"/.test(dmxWxml)
    && dmxWxml.includes('bindinput="onPendingStartAddressInput"'),
    'allocation settings must offer mode and start address together')
  expect(/wx:for="\{\{groupCards\}\}"[^>]*wx:key="_lightingGroupId"/.test(dmxWxml),
    'current group cards must retain stable identity')
  expect(dmxWxml.includes('group.primaryName') && dmxWxml.includes('group.rangeLines'),
    'current group summary must show fixture identity and address range')
  expect(dmxWxml.includes('bindtap="openFloatingCard"')
    && dmxWxml.includes('bindtap="toggleGroupSelectionMode"')
    && dmxWxml.includes('bindtap="toggleAllGroups"')
    && dmxWxml.includes('bindtap="deletePickedGroups"')
    && dmxWxml.includes('bindtap="deleteGroupFromEdit"')
    && dmxWxml.includes('class="group-card-wrap ')
    && !/onGroupTouch|onGroupLongPress|requestDeleteGroup|group-swipe-wrap|swipe-delete/.test(dmxWxml),
    'group cards must retain edit and selection deletion without swipe or long press')
  expect(dmxWxml.includes('bindchange="onPendingModeChange"')
    && dmxWxml.includes('bindinput="onPendingQuantityInput"')
    && dmxWxml.includes('bindblur="onPendingQuantityBlur"'),
  'library fixture mode and quantity edits must remain bound in the current group card')
  expect(dmxWxml.includes('class="fixture-control-label"') && dmxWxml.includes('class="select-chevron"'),
    'current control labels and picker affordance replace retired editor labels and arrow classes')
  expect(dmxWxml.includes('bindtap="openFixtureLayout"') && dmxWxml.includes('bindtap="openFixtureLayout">灯位图'),
    'the layout entry must remain a labeled current action')
  expect(dmxWxml.includes('bindtap="reselectPendingFixture"') && dmxWxml.includes('bindtap="editFloatingGroup"')
    && dmxWxml.includes('floatingGroup.channelCount}} CH')
    && dmxWxml.includes('group.fixtureCountValue}}')
    && dmxWxml.includes('selectedUniverseLabel}}域')
    && dmxWxml.includes('startAddressDisplay'),
  'current group and address controls must keep their mode, quantity, domain and address units explicit')
})

check('dmx-current-search-and-guide-bindings', () => {
  expect(dmxWxml.includes('fixtureSearchCategories')
    && dmxWxml.includes('fixture-category-active')
    && dmxWxml.includes('bindtap="selectFixtureCategory"')
    && dmxWxml.includes('{{item.count}}'),
  'category selection and result counts must stay bound to current search data')
  expect(dmxWxml.includes('fixture.primaryName') && dmxWxml.includes('fixture.model')
    && dmxWxml.includes('fixture.modeText') && dmxWxml.includes('bindtap="selectFixture"'),
  'search results must preserve name, model, mode and selection behavior')
  expect(dmxWxml.includes("fixture.model == fixtureSearchSelectedModel ? 'fixture-search-row-selected device-picker-row-selected' : ''")
    && dmxWxml.includes('class="fixture-search-check">✓'),
  'selected model remains visible through row treatment and a marker')
  expect(dmxWxml.includes('fixtureChannelGuide.channels')
    && dmxWxml.includes('item.channelText') && !dmxWxml.includes('actualAddress')
    && dmxWxml.includes('item.name')
    && dmxWxml.includes('range.description') && dmxWxml.includes('range.range')
    && dmxWxml.includes('fixtureChannelGuideDetail.ranges'),
  'channel guide retains channel number, function and range details')
  expect(!dmxWxml.includes('{{fixtureChannelGuide.source}}')
    && !dmxWxml.includes('{{fixtureChannelGuide.sourcePageText}}')
    && dmxWxml.includes('wx:if="{{fixtureChannelGuide.verificationStatus}}"')
    && dmxWxml.includes('{{fixtureChannelGuide.verificationStatus}}'),
  'channel guide hides source and page references and renders non-empty verification state')
  expect(/guide-detail-head[\s\S]{0,200}bindtap="closeFixtureChannelGuideDetail"/.test(dmxWxml),
    'channel detail must retain its own close action')
})

check('dmx-result-summary-and-theme-aliases', () => {
  expect(dmxWxml.includes('selectedOccupancyUniverse.segments')
    && dmxWxml.includes('selectedOccupancyUniverse.occupiedText')
    && dmxWxml.includes('nextAvailableAddress'),
  'current occupancy summary must show used space and the next address')
  expect(dmxWxml.includes('floatingGroup.fixtureChips')
    && dmxWxml.includes("chip.checked ? 'address-chip-checked' : ''")
    && dmxWxml.includes('bindtap="toggleFixtureCheck"')
    && dmxWxml.includes('catchlongpress="stopPropagation"')
    && dmxWxml.includes('bindtap="openFixtureChannelGuide"'),
  'address checking must stay separate from the group guide')
  expect(/class="fixture-card [^>]*--group-color:\{\{group.color\}\}/.test(dmxWxml)
    && /\.group-dot\{[^}]*background:var\(--group-color\)/.test(dmxWxss)
    && /\.floating-chips \.address-chip\{[^}]*background:var\(--page-bg\)/.test(dmxWxss),
  'group identity and address background must follow the current theme')
  expect(/\.layout-entry[^{]*\{[^}]*color:var\(--theme-accent-text\)[^}]*background:var\(--theme-accent-soft\)/.test(dmxWxss),
    'layout navigation must use theme accent label and background')
})

check('dmx-current-theme-token-bindings', () => {
  const tokens = currentThemeTokens(dmxWxss, '.page-root', ['--page-bg', '--surface', '--control', '--text', '--muted'])
  const expectedBindings = {
    '--page-bg': 'var(--theme-page-bg)',
    '--surface': 'var(--theme-surface)',
    '--control': 'var(--theme-control)',
    '--text': 'var(--theme-text)',
    '--muted': 'var(--theme-text-secondary)',
  }
  Object.entries(expectedBindings).forEach(([name, value]) => {
    expect(tokens[name] === value, 'DMX base theme alias ' + name + ' must map to ' + value)
  })
  const darkRule = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*\.page-root\s*\{([^{}]*)\}/.exec(dmxWxss)
  expect(darkRule, 'DMX dark page-root theme override must exist')
  const darkValues = declarationsOf(darkRule[1])
  expect(darkValues.background === 'var(--theme-page-bg)' && darkValues.color === 'var(--theme-text)',
    'DMX dark root must inherit the app page-background and primary-text tokens')
  ;['light', 'dark'].forEach(theme => {
    ;['--page-bg', '--surface', '--control', '--text', '--muted'].forEach(name => resolvedThemeColor(theme, tokens[name]))
  })
})

check('dmx-selected-category-label-contrast', () => {
  expect(dmxWxml.includes("fixtureSearchCategory == item.label ? 'fixture-category-active device-picker-category-active' : ''"),
    'selected category class is not bound to the active category')
  ;['light', 'dark'].forEach(theme => {
    ;[false, true].forEach(reducedMotion => {
      const role = selectedRole(theme, ['.fixture-category', '.fixture-category-active'],
        [['.page-root'], ['.fixture-search-sheet'], ['.fixture-category-scroll'],
          ['.fixture-category-list'], ['.fixture-category', '.fixture-category-active']],
        ['.main-modal-bottom-sheet'], '.fixture-search-overlay', [], reducedMotion)
      expect(role.background[2] > role.background[1] && role.background[1] > role.background[0],
        theme + ' selected category must retain its blue visual identity')
      expect(role.ratio >= 4.5,
        theme + ' selected category after modal/backdrop compositing is ' + role.ratio.toFixed(8) + ':1')
    })
    const sharedRole = devicePickerSelectedCategoryRole(theme)
    expect(sharedRole.ratio >= 4.5,
      theme + ' actual shared selected category contrast is ' + sharedRole.ratio.toFixed(8) + ':1')
  })
  expect(contrast(parseHex('#fff'), parseHex('#007aff')) < 4.5,
    'the prior selected blue must remain a failing negative control')
})

check('dmx-selected-category-count-contrast', () => {
  expect(dmxWxml.includes("fixtureSearchCategory == item.label ? 'fixture-category-active device-picker-category-active' : ''")
    && /<text>\{\{item\.count\}\}<\/text>/.test(dmxWxml),
  'active category count must be inside the bound selected category')
  const genericOpacity = Number(finalPropertiesFor(dmxWxss, '.fixture-category text', ['opacity']).opacity)
  expect(genericOpacity === 0.75,
    'the generic category count opacity remains the existing .75 negative-control input')
  const activeCountStyle = finalPropertiesFor(dmxWxss, '.fixture-category-active text', ['opacity', 'color'])
  expect(activeCountStyle.opacity === '1' && activeCountStyle.color === undefined,
    'selected category count must retain full opacity and inherit the shared selected text color')
  ;['light', 'dark'].forEach(theme => {
    ;[false, true].forEach(reducedMotion => {
      const role = selectedRole(theme, ['.fixture-category', '.fixture-category-active'],
        [['.page-root'], ['.fixture-search-sheet'], ['.fixture-category-scroll'],
          ['.fixture-category-list'], ['.fixture-category', '.fixture-category-active']],
        ['.main-modal-bottom-sheet'], '.fixture-search-overlay',
        ['.fixture-category text', '.fixture-category-active text'], reducedMotion)
      expect(role.background[2] > role.background[1] && role.background[1] > role.background[0],
        theme + ' selected category count must retain the active category blue background')
      expect(role.ratio >= 4.5,
        theme + ' selected category count after opacity compositing is ' + role.ratio.toFixed(8) + ':1')
      expect(renderedContrast(parseHex('#fff'), parseHex('#005eb8'), 0.75, 1, role.backdrop) < 4.5,
        theme + ' fixed white-on-blue .75-opacity count example must remain a failing negative control')
      expect(renderedContrast(role.foreground, role.background, role.textOpacity, 0.25, role.backdrop) < 4.5,
        theme + ' reduced parent opacity must be detected after backdrop compositing')
    })
    const sharedRole = devicePickerSelectedCategoryRole(theme)
    const actualCountForeground = composite(sharedRole.foreground, sharedRole.background,
      Number(activeCountStyle.opacity))
    const actualCountRatio = contrast(actualCountForeground, sharedRole.background)
    expect(actualCountRatio >= 4.5,
      theme + ' actual shared selected count contrast is ' + actualCountRatio.toFixed(8) + ':1')
  })
})

check('dmx-selected-channel-guide-contrast', () => {
  expect(dmxWxml.includes("fixtureChannelGuideDetailExpanded && fixtureChannelGuideDetail.channel == item.channel ? 'guide-selected' : ''"),
    'selected guide state is not bound to the current channel detail')
  ;['light', 'dark'].forEach(theme => {
    ;[false, true].forEach(reducedMotion => {
      const role = selectedRole(theme, ['.fixture-channel-guide-row', '.guide-selected'],
        [['.page-root'], ['.floating-card', '.floating-guide', '.floating-guide:not(.guide-closing)'],
          ['.floating-content', '.floating-guide .floating-content'], ['.floating-body'],
          ['.floating-guide-pane', '.floating-guide:not(.guide-closing) .floating-guide-pane'],
          ['.guide-viewport'], ['.fixture-channel-guide-scroll'], ['.fixture-channel-guide-list'],
          ['.fixture-channel-guide-row', '.guide-selected']],
        [], '.floating-backdrop', ['.fixture-channel-guide-number'], reducedMotion)
      expect(role.background[2] > role.background[1] && role.background[1] > role.background[0],
        theme + ' selected guide must retain its blue visual identity')
      expect(role.ratio >= 4.5,
        theme + ' selected channel-guide label after modal/backdrop compositing is ' + role.ratio.toFixed(8) + ':1')
    })
  })
  expect(contrast(parseHex('#fff'), parseHex('#007aff')) < 4.5,
    'the prior selected blue must remain a failing negative control')
})

check('records-current-summary-theme-and-report-action', () => {
  expect(projectWxml.includes('class="interior-report-button"')
    && projectWxml.includes('bindtap="openProjectReport"'),
  'project report action must remain present and operable')
  expect(projectWxml.includes('recordGroups') && projectWxml.includes('group.label')
    && projectWxml.includes('record.moduleLabel') && projectWxml.includes('record.summary')
    && projectWxml.includes('record.projectNote'),
  'project records must retain module grouping, module label and saved summary/note content')
  expect(projectWxml.includes('class="interior-module-chip"')
    && projectWxml.includes('class="interior-item-subtitle"'),
  'current module and record summary roles must remain visible in the current row structure')
  expect(/\.interior-report-button\{[^}]*background:transparent[^}]*color:var\(--theme-accent-text\)/.test(projectWxss)
    && /\.interior-primary-button\{[^}]*background:var\(--theme-primary-fill\)[^}]*color:#fff/.test(projectWxss),
  'project report must be a transparent accent action and primary actions must use theme tokens')
  const darkStart = projectWxss.indexOf('@media (prefers-color-scheme: dark)')
  const lightProjectWxss = darkStart < 0 ? projectWxss : projectWxss.slice(0, darkStart)
  const darkProjectWxss = darkStart < 0 ? '' : projectWxss.slice(darkStart)
  ;['.interior-group-title', '.interior-module-chip', '.interior-item-subtitle', '.interior-item-time'].forEach(selector => {
    const lightColor = finalPropertiesFor(lightProjectWxss, selector, ['color']).color
    expect(/^var\(--theme-(?:text|text-secondary|text-tertiary|accent-text)\)$/.test(lightColor || ''),
      'current project record role must retain its final light theme text token: ' + selector)
    const darkColor = finalPropertiesFor(darkProjectWxss, selector, ['color']).color
    if (darkColor) {
      expect(/^var\(--theme-(?:text|text-secondary|text-tertiary|accent-text)\)$/.test(darkColor),
        'current project record role must retain its final dark theme text token: ' + selector)
    }
  })
  const reportBase = finalPropertiesFor(lightProjectWxss, '.interior-report-button', ['background', 'color'])
  const reportDark = { ...reportBase, ...finalPropertiesFor(darkProjectWxss, '.interior-report-button', ['background', 'color']) }
  expect(reportBase.background === 'transparent' && reportBase.color === 'var(--theme-accent-text)',
    'project report action must keep its ghost surface and accent label')
  expect(reportDark.background === 'transparent' && reportDark.color === 'var(--theme-accent-text)',
    'dark project report action must retain the theme accent on its ghost surface')
})

check('dmx-current-selection-and-theme-state-semantics', () => {
  expect(dmxWxml.includes("fixture.model == fixtureSearchSelectedModel ? 'fixture-search-row-selected device-picker-row-selected' : ''")
    && /\.fixture-search-row-selected\{[^}]*background:var\(--control\)/.test(dmxWxss),
  'selected search model must use the neutral current-theme surface')
  expect(dmxWxml.includes("chip.checked ? 'address-chip-checked' : ''")
    && /class="chip-index"[^>]*>[^<]*<text wx:if="\{\{chip\.checked\}\}">✓<\/text>/.test(dmxWxml)
    && dmxWxml.includes('{{chip.addressText}}')
    && /\.floating-chips \.address-chip-checked\{[^}]*color:var\(--theme-success\)/.test(dmxWxss)
    && /\.address-chip-checked \.chip-index\{color:inherit\}/.test(dmxWxss),
  'checked addresses retain a visible marker and theme success color')
  expect(dmxWxml.includes('fixture.batchSelected ? \'✓\' : \'+\'')
    && dmxWxml.includes('class="fixture-result-name device-picker-item-title"')
    && /\.fixture-result-name\{[^}]*color:var\(--text\)/.test(dmxWxss)
    && /\.fixture-result-model\{[^}]*color:var\(--muted\)/.test(dmxWxss)
    && /\.fixture-name\{[^}]*color:var\(--text\)/.test(dmxWxss),
  'current search labels and batch markers must keep primary identity and metadata roles')
  expect(!dmxWxml.includes('{{fixtureChannelGuide.source}}') && !dmxWxml.includes('{{fixtureChannelGuide.sourcePageText}}')
    && dmxWxml.includes('class="fixture-channel-guide-source"')
    && /\.fixture-channel-guide-source\{[^}]*color:var\(--muted\)/.test(dmxWxss),
  'channel guide verification status must retain its current local text token without rendering source references')
})

check('project-comparison-retirement-library-comparison-retained', () => {
  expect(!projectWxml.includes('comparison-') && !projectWxss.includes('.comparison-'),
    'project-level comparison selectors must remain retired per revision-2 acceptance')
  expect(libraryWxml.includes('bindtap="openComparison"')
    && !libraryWxml.includes('product-comparison-table')
    && comparisonWxml.includes('product-comparison-table')
    && comparisonWxml.includes('product-comparison-head')
    && comparisonWxml.includes('product-comparison-different'),
  'comparison selection remains in the library and its table renders on the separate comparison page')
})

check('speaker-detail-spec-source-after-profile-removal', () => {
  expect(productDetailWxml.includes('product.maximumSplText')
    && productDetailWxml.includes('product.coverageText')
    && !productDetailWxml.includes('{{product.source}}')
    && !productDetailWxml.includes('{{product.sourcePageText}}'),
  'speaker detail must keep reliable specification fields without rendering source or page references')
  expect(!productDetailWxml.includes('product.profile.roleText') && !productDetailWxml.includes('coverage-role'),
    'removed meeting-room recommendation profiles must not reappear as product detail roles')
})

check('led-current-dimension-labels-and-theme', () => {
  expect(ledWxml.includes('class="screen-dimension">{{result.dimensionText}}')
    && ledWxml.includes('class="screen-layout">{{result.columns}}')
    && ledWxml.includes('外框（含包边）')
    && ledWxml.includes('result.installedDimensionText'),
  'LED dimensions must show net size, grid layout and installed frame size')
  expect(ledWxml.includes('wallWidthText') && ledWxml.includes('wallHeightText')
    && ledWxml.includes('class="diagram-net-label"')
    && ledWxml.includes('result.horizontalMarginMeters')
    && ledWxml.includes('result.actualTopMarginMeters')
    && ledWxml.includes('result.actualBottomMarginMeters'),
  'LED diagram must retain wall, net-screen and installation-clearance labels')
  ;['.screen-dimension', '.screen-layout', '.screen-install-dimension', '.wall-width-label', '.diagram-net-label', '.diagram-clearances'].forEach(selector => {
    expect(ruleFor(ledWxss, selector).includes('var(--theme-text')
      || ruleFor(ledWxss, selector).includes('var(--theme-accent-text'),
    'current dimension label must keep a theme text token: ' + selector)
  })
})

check('global-theme-text-token-definitions-and-project-roles', () => {
  const light = declarationsOf(firstRuleFor(appWxss, 'page'))
  const darkRule = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*page\s*\{([^{}]*)\}/.exec(appWxss)
  expect(darkRule, 'global dark theme declaration must exist')
  const dark = { ...light, ...declarationsOf(darkRule[1]) }
  ;[[light, 'light'], [dark, 'dark']].forEach(([tokens, mode]) => {
    ;[
      '--theme-text', '--theme-text-secondary', '--theme-text-tertiary', '--theme-surface',
      '--theme-control', '--theme-accent-text', '--theme-primary-fill',
    ].forEach(name => {
      expect(tokens[name], mode + ' global theme token is missing ' + name)
      if (/^--theme-(?:text|text-secondary|text-tertiary|surface|control|accent-text|primary-fill)$/.test(name)
        && /^#/.test(tokens[name])) parseHex(tokens[name])
    })
  })
})

check('layout-direct-drag-copy-and-six-state-canvas-contract', () => {
  expect(!layoutWxml.includes('DMX LAYOUT')
    && !layoutWxml.includes('用位置、分组和地址，把编址结果变成现场可核对的舞台图。')
    && !layoutWxml.includes('选择灯具组，按住地址拖到灯位'),
  'retired promotional copy and obsolete static placement wording must not replace the current interaction cue')
  const sideNote = '侧光同一位置的展开仅为地址辨识，不代表安装高度。'
  expect(layoutWxml.includes('wx:if="{{manipulationText}}"')
    && layoutWxml.includes('{{manipulationText}}')
    && layoutFactory.includes("require('./layout-interactions')")
    && layoutFactory.includes('createLayoutPlacementMethods(layoutInteractionDependencies)')
    && layoutFactory.includes('...layoutPlacementMethods')
    && layoutInteractions.includes('拖动到目标灯杆，松手吸附')
    && !layoutWxml.includes(sideNote)
    && archivedLayoutRenderer.includes(sideNote)
    && layoutRenderer.includes('buildLightingReportPages')
    && layoutRenderer.includes('layoutFixturePoint')
    && layoutRenderer.includes('rod.label'),
  'current direct-drag cue and live stage geometry must stay covered while the retired side-light clarification remains in the v1 reference')
  const canvasTags = Array.from(layoutWxml.matchAll(/<canvas\b[^>]*>/g), match => match[0])
  const mainCanvases = canvasTags.filter(tag => /\bid="dmxLayoutCanvas"/.test(tag))
  const exportCanvases = canvasTags.filter(tag => /\bid="dmxLayoutExportCanvas"/.test(tag))
  expect(mainCanvases.length === 1 && exportCanvases.length === 1,
    'one 2D stage canvas and one independent export canvas must be declared')
  expect(/\btype="2d"/.test(mainCanvases[0]) && /\btype="2d"/.test(exportCanvases[0]),
    'both declared canvases must use the supported 2D renderer')
  const mainCondition = /\bwx:if="\{\{([^}]+)\}\}"/.exec(mainCanvases[0])
  expect(mainCondition, 'stage canvas must retain its occlusion condition')
  const states = ['quickPanel', 'layoutPanelVisible', 'locateVisible', 'placementVisible', 'previewVisible', 'isGeneratingImage', 'exportCanvasActive']
  const condition = mainCondition[1]
  expect(/^[\w\s!&|()]+$/.test(condition), 'stage canvas condition must remain a boolean expression over state names')
  const identifiers = condition.match(/[A-Za-z_$][\w$]*/g) || []
  expect(identifiers.length === states.length && states.every(state => identifiers.includes(state)),
    'stage canvas condition must use each of the six approved occlusion states exactly')
  const mountsWhen = new Function(...states, 'return (' + condition + ')')
  for (let mask = 0; mask < (1 << states.length); mask += 1) {
    const values = states.map((state, index) => (mask & (1 << index)) !== 0)
    expect(Boolean(mountsWhen(...values)) === (mask === 0),
      'stage canvas condition must mount only when all six occlusion states are inactive; mask=' + mask)
  }
  expect(/wx:if="\{\{exportCanvasActive\}\}"/.test(exportCanvases[0])
    && /\.export-canvas\{[^}]*pointer-events:none/.test(layoutWxss),
  'export canvas must mount only for export and stay noninteractive')
  expect(layoutWxml.includes('bindtouchcancel="onCanvasTouchCancel"'),
    'stage canvas must keep touch-cancel handling')
})

const result = { passed: passes, failures }
if (log) {
  console.log('Closeout 8 semantic contract checks: ' + passes.length + ' passed, ' + failures.length + ' failed')
  if (failures.length) console.error(JSON.stringify({ failures }, null, 2))
}
return result
}

module.exports = { runCloseout8Contracts }

if (require.main === module) {
  const result = runCloseout8Contracts()
  if (result.failures.length) process.exitCode = 1
}
