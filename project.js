import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import jsonc from 'jsonc-parser'

const pattern = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/
const options = { allowTrailingComma: true }
const header = '{\n  // Created by skill-switch\n  "$schema": "https://opencode.ai/config.json",\n  "permissions": []\n}\n'

function read(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return ''
  if (!stat.isFile()) throw Error('opencode.jsonc 必须是普通文件')
  return fs.readFileSync(file, 'utf8')
}

// Mark individual native rules, so an unrelated rule added between them survives.
function inspect(text) {
  const errors = []
  const tree = jsonc.parseTree(text, errors, options)
  const array = tree && jsonc.findNodeAtLocation(tree, ['permissions'])
  if (errors.length || tree?.type !== 'object' || (array && array.type !== 'array') ||
      tree.children.filter(p => p.children[0].value === 'permissions').length > 1) {
    throw Error('请检查 opencode.jsonc 的 permissions 数组')
  }
  const rules = []
  let start = array?.offset + 1
  for (const node of array?.children ?? []) {
    const prefix = text.slice(start, node.offset)
    const match = /\/\* skill-switch: ([\w.-]+\/[\w.-]+) \*\/\s*$/.exec(prefix)
    const end = node.offset + node.length
    if (match) {
      const { action, resource, effect } = jsonc.getNodeValue(node)
      if (action !== 'skill' || typeof resource !== 'string' || !['allow', 'deny'].includes(effect)) {
        throw Error('无效的 skill-switch 权限规则')
      }
      const comma = /^\s*,/.exec(text.slice(end, array.offset + array.length))
      rules.push({ source: match[1], enabled: effect === 'allow',
        start: start + match.index, end: end + (comma?.[0].length ?? 0) })
    }
    start = end
  }
  return { tree, array, rules }
}

export function projectOverrides(file) {
  const text = read(file)
  if (!text) return new Map()
  return new Map(inspect(text).rules.map(r => [r.source, r.enabled]))
}

export function writeProject(file, changes, groups) {
  const original = read(file)
  let text = original || header
  const { rules } = inspect(text)
  // null changes reset the entire managed set. A null value restores one source.
  for (const rule of rules.reverse()) {
    if (changes && !changes.has(rule.source)) continue
    const line = text.lastIndexOf('\n', rule.start) + 1
    const start = text.slice(line, rule.start).trim() ? rule.start : line
    text = text.slice(0, start) + text.slice(rule.end).replace(/^\r?\n/, '')
  }
  const added = []
  for (const [source, enabled] of changes ?? []) {
    if (enabled === null) continue
    if (!pattern.test(source)) throw Error('无效仓库名')
    for (const id of groups.get(source)) {
      if (!/^[\w.-]+$/.test(id)) throw Error('无效技能名')
      const rule = { action: 'skill', resource: id, effect: enabled ? 'allow' : 'deny' }
      added.push('    /* skill-switch: ' + source + ' */ ' + JSON.stringify(rule))
    }
  }
  if (added.length) {
    const { tree, array } = inspect(text)
    const pos = (array ?? tree).offset + 1
    const prefix = array ? '' : '\n  "permissions": ['
    const suffix = array ? '' : ']' + (tree.children.length ? ',' : '')
    // User-authored rules later in the same array retain priority.
    const rest = text.slice(pos)
    const indent = array?.children.length ? '    ' : '  '
    const gap = array && /^\s*\n/.test(rest) ? '' : '\n' + indent
    const block = prefix + '\n' + added.join(',\n') + (array?.children.length ? ',' : '') + gap + suffix
    text = text.slice(0, pos) + block + rest
  }
  inspect(text)
  if (text === original || (!original && !added.length)) return
  if (read(file) !== original) throw Error('opencode.jsonc 已变化，请重试')
  if (!added.length && text.replace(/\[\s*\]/, '[]') === header && rules.length) {
    fs.unlinkSync(file)
    return
  }
  const tmp = file + '.' + randomUUID()
  try {
    fs.writeFileSync(tmp, text, { flag: 'wx', mode: fs.statSync(file, { throwIfNoEntry: false })?.mode ?? 0o600 })
    fs.renameSync(tmp, file)
  } finally {
    fs.rmSync(tmp, { force: true })
  }
}
