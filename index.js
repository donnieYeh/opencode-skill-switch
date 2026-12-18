import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const help = '/skill-switch list | off <owner/repo> | on <owner/repo>'
const sourcePattern = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/

// Separate markers let concurrently active OpenCode projects toggle different
// sources without overwriting a shared read-modify-write JSON document.
export function switches(home) {
  const agents = path.join(home, '.agents')
  const lock = path.join(agents, '.skill-lock.json')
  const state = path.join(home, '.local/state/opencode/skill-switch')
  const marker = source => path.join(state, encodeURIComponent(source) + '.off')

  function catalog() {
    const { skills } = JSON.parse(fs.readFileSync(lock, 'utf8'))
    if (!skills || typeof skills !== 'object' || Array.isArray(skills)) throw Error('无效的 skills 锁文件')
    const groups = new Map()
    for (const [id, entry] of Object.entries(skills)) {
      const source = entry?.source
      if (typeof source !== 'string' || !sourcePattern.test(source)) continue
      if (!groups.has(source)) groups.set(source, [])
      groups.get(source).push(id)
    }
    return groups
  }

  function denied() {
    const rules = []
    for (const [source, ids] of catalog()) {
      if (!fs.existsSync(marker(source))) continue
      for (const id of ids) {
        if (!/^[a-zA-Z0-9_.-]+$/.test(id) || ['.', '..'].includes(id)) continue
        if (fs.existsSync(path.join(agents, 'skills', id, 'SKILL.md'))) {
          rules.push({ action: 'skill', resource: id, effect: 'deny' })
        }
      }
    }
    return rules
  }

  function filter(editor) {
    const rules = denied()
    if (rules.length) {
      for (const { id } of editor.list()) {
        editor.update(id, agent => { agent.permissions.push(...rules) })
      }
    }
  }

  function setEnabled(source, enabled) {
    if (!enabled) {
      fs.mkdirSync(state, { recursive: true, mode: 0o700 })
      fs.closeSync(fs.openSync(marker(source), 'a', 0o600))
    } else {
      fs.rmSync(marker(source), { force: true })
    }
  }

  function menu() {
    const options = [...catalog()].sort((a, b) =>
      b[1].length - a[1].length || a[0].localeCompare(b[0])
    ).map(([value, ids]) => ({ value, label: value + ' · ' + ids.length + ' 项' }))
    return {
      type: 'multiselect', key: 'enabled', title: '启用的技能仓库',
      description: '勾选开启，取消勾选关闭。提交后对所有 OpenCode 项目生效，保留单项权限。',
      options, custom: false, required: false,
      default: options.map(o => o.value).filter(name => !fs.existsSync(marker(name))),
    }
  }

  async function apply(field, selected, reload) {
    const names = field.options.map(o => o.value)
    if (!Array.isArray(selected) || selected.some(name => !names.includes(name))) {
      throw Error('无效的仓库选择')
    }
    // Only apply explicit edits, preserving changes from other sessions.
    const current = catalog()
    const edits = names.filter(name => current.has(name) &&
      field.default.includes(name) !== selected.includes(name))
    if (!edits.length) return '仓库开关未变化'
    for (const name of edits) setEnabled(name, selected.includes(name))
    await reload()
    return edits.map(name => (selected.includes(name) ? '已开启 ' : '已关闭 ') + name).join('，')
  }

  async function run(text, reload) {
    const [action = 'list', source, ...rest] = text.trim().split(/\s+/).filter(Boolean)
    const groups = catalog()
    if (action === 'list' && !source) {
      const lines = [...groups].sort().map(([name, ids]) =>
        [fs.existsSync(marker(name)) ? 'OFF' : 'ON', name, '(' + ids.length + ')'].join(' '))
      return ['仓库开关 · 全局登记数', ...lines, help].join('\n')
    }
    if (!['on', 'off'].includes(action) || !source || rest.length) return help
    if (!groups.has(source)) return '未找到仓库，请用 /skill-switch list 查看完整名称'
    setEnabled(source, action === 'on')
    const result = action.toUpperCase() + ' ' + source + ' · ' + groups.get(source).length + ' 项登记'
    if (!reload) return result + ' · 已保存，运行中的插件会自动刷新'
    try {
      await reload()
      return result + ' · 已刷新 OpenCode，保留单项权限'
    } catch {
      return result + ' · 已保存，刷新失败，请重新加载 OpenCode'
    }
  }
  return { filter, denied, run, menu, apply, state, lock }
}

export default {
  id: 'skill-switch',
  async setup(ctx) {
    const service = switches(os.homedir())
    const reload = () => ctx.agent.reload()
    await ctx.agent.transform(editor => {
      try { service.filter(editor) }
      catch (error) {
        if (error.code !== 'ENOENT') console.warn('[skill-switch]', error.message)
      }
    })
    // User-defined agents can be registered after the agent transform.
    await ctx.permission.hook('evaluate', event => {
      if (event.action !== 'skill' || event.effect === 'deny') return
      try {
        if (service.denied().some(rule => event.resources.includes(rule.resource))) {
          event.effect = 'deny'
          event.message = '此技能的来源仓库已被 skill-switch 关闭'
        }
      } catch (error) {
        if (error.code !== 'ENOENT') console.warn('[skill-switch]', error.message)
      }
    })
    const pending = new Map()
    const controller = new AbortController()
    async function listen() {
      const events = ctx.event.subscribe({
        types: ['form.replied', 'form.cancelled'], signal: controller.signal,
      })
      for await (const { type, data } of events) {
        const entry = pending.get(data?.id)
        if (!entry || entry.sessionID !== data.sessionID) continue
        pending.delete(data.id)
        if (type !== 'form.replied') continue
        let result
        try {
          // OpenChamber omits optional multiselect fields when cleared.
          result = await service.apply(entry.field, data.answer.enabled ?? [], reload)
        } catch (error) {
          console.warn('[skill-switch]', error.message)
          result = '未能完成切换，请重新打开 /skill-switch 核对状态'
        }
        await ctx.session.synthetic({ sessionID: data.sessionID, text: result,
          description: result, resume: false }).catch(error => console.warn('[skill-switch]', error.message))
      }
    }
    listen().catch(error => {
      if (!controller.signal.aborted) console.warn('[skill-switch]', error.message)
    })

    await ctx.command.transform(editor => editor.add({
      name: 'skill-switch',
      description: '打开技能仓库开关菜单 · 可多选',
      async execute({ sessionID, prompt, delivery }) {
        let result
        try {
          if (!prompt.text.trim()) {
            const field = service.menu()
            if (!field.options.length) result = '没有可管理的技能仓库'
            else {
              const form = await ctx.session.form.create({
                sessionID, title: 'Skill Switch · 仓库开关', fields: [field],
              })
              pending.set(form.id, { sessionID, field })
              return
            }
          } else result = await service.run(prompt.text, reload)
        }
        catch (error) { result = '请检查 ~/.agents/.skill-lock.json 和开关目录权限 · ' + (error.code || '格式错误') }
        await ctx.session.synthetic({ sessionID, text: result, description: result, delivery, resume: false })
      },
    }))
    // Other active locations have independent agent registries.
    const refresh = () => reload().catch(error => console.warn('[skill-switch]', error.message))
    const files = [service.state, service.lock]
    for (const file of files) fs.watchFile(file, { persistent: false, interval: 2000 }, refresh)
    return () => {
      controller.abort()
      for (const file of files) fs.unwatchFile(file, refresh)
    }
  },
}
